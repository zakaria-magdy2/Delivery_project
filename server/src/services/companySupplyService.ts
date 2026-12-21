import { prisma } from '../config/database';
import { Prisma } from '@prisma/client';
import { AppError } from '../utils/errors';
import { cairoMidnightUTC, cairoToday } from './egyptTime';
import {
  computeOrderFinance,
  companyKeyOf,
  round2,
  type OrderFinance,
} from './finance';

/**
 * companySupplyService — توريد الشركة (عملية مالية منفصلة عن تقفيل الشيت).
 *
 * - الأهلية: OK فقط (كل الأنواع الفرعية) بلا supplyId/settlementId.
 *   CR مرفوضة صراحة (ليست متحصلات — عمولتها استحقاق منفصل).
 * - proceedsTotal يُعاد حسابه خادميا دائما — أي مجموع مرسل من العميل يُتجاهل.
 * - amountReceived اختياري (افتراضيا = المتحصلات). عند الاختلاف: سبب إجباري،
 *   وحالة دفع SHORT/OVER مسجلة، والفرق لا يُخفى ولا يُصفَّر تلقائيا.
 * - منع التوريد المزدوج: updateMany مشروط (status OK + supplyId null +
 *   settlementId null) + فحص العدد داخل معاملة واحدة (compare-and-swap).
 * - settlementId التاريخي لا يُمس إطلاقا — supplyId منفصل.
 */

type OrderRow = Prisma.OrderGetPayload<Record<string, never>>;

export interface SupplyEligibility {
  eligible: boolean;
  reason: string;
  code: 'OK' | 'ALREADY_SUPPLIED' | 'ALREADY_SETTLED' | 'CR_NOT_SUPPLYABLE' | 'NOT_ELIGIBLE';
}

/**
 * أهلية التوريد لكل (status/subStatus) — دالة خالصة تُعكس في الوضع المحلي حرفيا.
 * FULL/PARTIAL/SHIPPING_ONLY/EXCHANGE/OK-بدون-نوع: مؤهلة. CR: مرفوضة (ليست متحصلات).
 */
export function classifySupplyEligibility(o: {
  status: string;
  subStatus: string | null;
  supplyId?: string | null;
  settlementId?: string | null;
}): SupplyEligibility {
  if (o.supplyId) {
    return { eligible: false, reason: 'مورَّد مسبقا ضمن توريد مسجل — لا يمكن توريده مرتين', code: 'ALREADY_SUPPLIED' };
  }
  if (o.settlementId) {
    return { eligible: false, reason: 'مسوَّى ماليا مسبقا (تسوية قديمة) — خارج التوريد الجديد', code: 'ALREADY_SETTLED' };
  }
  if (o.status === 'CR') {
    return {
      eligible: false,
      reason: 'CR ليس متحصلات عملاء (تحصيله صفر) — عمولته استحقاق منفصل ولا يدخل التوريد',
      code: 'CR_NOT_SUPPLYABLE',
    };
  }
  if (o.status === 'OK') {
    return { eligible: true, reason: 'مسلَّم ومؤهل للتوريد', code: 'OK' };
  }
  const label =
    o.status === 'CANCELLED'
      ? 'ملغي — غير مولد ولا مؤهل'
      : o.status === 'COLLECTED'
        ? 'مورَّد/مسوَّى مسبقا'
        : o.status === 'RETURNED_TO_SENDER'
          ? 'مرتجع مكتمل — ليس متحصلات جاهزة'
          : 'غير مسلَّم بعد — التوريد للمتحصلات المسلَّمة فقط';
  return { eligible: false, reason: label, code: 'NOT_ELIGIBLE' };
}

export interface SupplyOrderLine {
  id: string;
  waybill: string;
  customerName: string;
  phone: string;
  sheetNumber: string | null;
  courierName: string | null;
  status: string;
  subStatus: string | null;
  codAmount: number;
  collectedAmount: number | null;
  deliveredAt: Date | null;
  outcome: string;
  /** متحصلات العميل الفعلية — ما يُورَّد. */
  proceeds: number;
  /** استحقاق عمولة الشركة — مرجعي فقط، لا يُصفَّر ولا يُقاصّ هنا. */
  commissionEntitlement: number;
  courierPayable: number;
  attributedCourierId: string | null;
  attributedCourierName: string;
  inclusionReason: string;
  needsReview: boolean;
}

export interface SupplyTotals {
  ordersCount: number;
  proceedsTotal: number;
  commissionAccruedTotal: number;
  courierPayableTotal: number;
  reviewCount: number;
  sheetNumbers: string[];
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function financeOfOrder(
  o: OrderRow,
  companyById: Map<string, { commission: number | null }>,
  courierById: Map<string, { commission: number }>
): OrderFinance {
  const companyRate = o.companyId ? companyById.get(o.companyId)?.commission : null;
  const attributedId = o.deliveredByCourierId || o.courierId;
  const courierRate = attributedId ? courierById.get(attributedId)?.commission : null;
  return computeOrderFinance(
    {
      status: o.status,
      subStatus: o.subStatus,
      previousStatus: o.previousStatus,
      collectedAmount: o.collectedAmount,
      codAmount: o.codAmount,
      companyCommission: o.companyCommission,
      companyId: o.companyId,
      courierCommission: o.courierCommission,
      courierId: o.courierId,
      courierName: o.courierName,
      deliveredByCourierId: o.deliveredByCourierId,
      deliveredByCourierName: o.deliveredByCourierName,
      settlementId: o.settlementId,
    },
    companyRate,
    courierRate
  );
}

function toLine(
  o: OrderRow,
  companyById: Map<string, { commission: number | null }>,
  courierById: Map<string, { commission: number }>
): SupplyOrderLine {
  const f = financeOfOrder(o, companyById, courierById);
  return {
    id: o.id,
    waybill: o.waybill,
    customerName: o.customerName,
    phone: o.phone,
    sheetNumber: o.sheetNumber,
    courierName: o.courierName,
    status: o.status,
    subStatus: o.subStatus,
    codAmount: o.codAmount,
    collectedAmount: o.collectedAmount,
    deliveredAt: o.deliveredAt,
    outcome: f.outcome,
    proceeds: f.collected,
    commissionEntitlement: f.companyCommission,
    courierPayable: f.courierCommission,
    attributedCourierId: f.attributedCourierId,
    attributedCourierName: f.attributedCourierName,
    inclusionReason: f.inclusionReason,
    needsReview: f.needsReview,
  };
}

function totalsOf(lines: SupplyOrderLine[]): SupplyTotals {
  return {
    ordersCount: lines.length,
    proceedsTotal: round2(lines.reduce((s, l) => s + l.proceeds, 0)),
    commissionAccruedTotal: round2(lines.reduce((s, l) => s + l.commissionEntitlement, 0)),
    courierPayableTotal: round2(lines.reduce((s, l) => s + l.courierPayable, 0)),
    reviewCount: lines.filter(l => l.needsReview).length,
    sheetNumbers: [...new Set(lines.map(l => l.sheetNumber).filter(Boolean))] as string[],
  };
}

export class CompanySupplyService {
  private async loadMaps(tx?: Prisma.TransactionClient) {
    const db = tx || prisma;
    const [companies, couriers] = await Promise.all([db.company.findMany(), db.courier.findMany()]);
    return {
      companyById: new Map(companies.map(c => [c.id, c])),
      courierById: new Map(couriers.map(c => [c.id, c])),
    };
  }

  /** الأوردرات المؤهلة للتوريد لشركة (غير المورَّدة/المسوَّاة، OK فقط). */
  async eligible(filter: { companyId?: string; companyName?: string }): Promise<{
    companyId: string | null;
    companyName: string;
    orders: SupplyOrderLine[];
    totals: SupplyTotals;
  }> {
    if (!filter.companyId && !filter.companyName) {
      throw new AppError('حدد الشركة', 400, 'VALIDATION_ERROR');
    }
    const where: Prisma.OrderWhereInput = {
      status: 'OK',
      supplyId: null,
      settlementId: null,
    };
    if (filter.companyId) where.companyId = filter.companyId;
    else if (filter.companyName) where.companyName = filter.companyName;

    const orders = await prisma.order.findMany({
      where,
      orderBy: [{ sheetNumber: 'asc' }, { shippingDate: 'asc' }],
    });
    if (orders.length === 0) {
      return {
        companyId: filter.companyId || null,
        companyName: filter.companyName || '',
        orders: [],
        totals: totalsOf([]),
      };
    }
    const { companyById, courierById } = await this.loadMaps();
    const lines = orders
      .filter(o => classifySupplyEligibility(o).eligible)
      .map(o => toLine(o, companyById, courierById));
    const first = orders[0];
    return {
      companyId: first.companyId,
      companyName: filter.companyName || first.companyName,
      orders: lines,
      totals: totalsOf(lines),
    };
  }

  /** معاينة محسوبة بدون أي تغيير — تحقق الشركة الواحدة والأهلية والمجاميع. */
  async preview(orderIds: string[]): Promise<{
    companyId: string | null;
    companyName: string;
    orders: SupplyOrderLine[];
    totals: SupplyTotals;
  }> {
    const ids = [...new Set(orderIds.map(s => String(s).trim()).filter(Boolean))].sort();
    if (ids.length === 0) throw new AppError('اختر أوردرا واحدا على الأقل', 400, 'VALIDATION_ERROR');
    if (ids.length > 200) throw new AppError('الحد الأقصى 200 أوردر في التوريد الواحد', 400, 'VALIDATION_ERROR');

    const orders = await prisma.order.findMany({ where: { id: { in: ids } } });
    this.assertPreviewable(ids, orders);
    const { companyById, courierById } = await this.loadMaps();
    const lines = orders.map(o => toLine(o, companyById, courierById));
    const first = orders[0];
    return {
      companyId: first.companyId,
      companyName: first.companyName,
      orders: lines,
      totals: totalsOf(lines),
    };
  }

  private assertPreviewable(ids: string[], orders: OrderRow[]): void {
    const byId = new Map(orders.map(o => [o.id, o]));
    const missing = ids.filter(id => !byId.has(id));
    if (missing.length > 0) {
      throw new AppError(`أوردرات غير موجودة: ${missing.length} — راجع التحديد`, 404, 'ORDER_NOT_FOUND');
    }
    // شركة واحدة فقط في التوريد الواحد — تُقارن بالمعرف أولا ثم الاسم (نفس مفتاح منع الازدواج)
    const keys = new Set(orders.map(o => companyKeyOf(o)));
    if (keys.size > 1) {
      throw new AppError('التوريد الواحد لشركة واحدة فقط — التحديد يشمل أكثر من شركة', 400, 'COMPANY_MISMATCH');
    }
    const bad: string[] = [];
    const badCodes = new Set<SupplyEligibility['code']>();
    for (const o of orders) {
      const e = classifySupplyEligibility(o);
      if (!e.eligible) {
        bad.push(`[${o.waybill}: ${e.reason}]`);
        badCodes.add(e.code);
      }
    }
    if (bad.length > 0) {
      // كود دقيق عند تجانس السبب (مثال: توريد مكرر لأوردر واحد → ALREADY_SUPPLIED)
      const code = badCodes.size === 1 ? [...badCodes][0] : 'NOT_ELIGIBLE';
      throw new AppError(
        `أوردرات غير مؤهلة للتوريد (${bad.length}): ${bad.slice(0, 5).join('، ')}${bad.length > 5 ? '…' : ''}`,
        400,
        code === 'OK' ? 'NOT_ELIGIBLE' : code
      );
    }
  }

  /**
   * إنشاء توريد شركة — ذري بالكامل: إما ينجح الكل أو لا شيء.
   * منع التوريد المزدوج/المتزامن: updateMany مشروط على أعمدة القفل
   * (status OK + supplyId null + settlementId null) + فحص العدد — أي سباق
   * يرى الصفوف مقفلة فيُجهض بـ409 ولا يُنشأ سجل يتيم (نفس المعاملة).
   */
  async supply(
    input: {
      orderIds: string[];
      amountReceived?: number;
      discrepancyReason?: string;
      supplyDate?: string;
      notes?: string;
      // ربط اختياري صريح بإقفال: يُقبل فقط إذا كانت كل الأوردرات المختارة
      // أعضاء في نفس الإقفال المفتوح — لا يُستنتج أبدا، وغيابه توريد مستقل.
      closureId?: string;
    },
    createdBy?: string
  ): Promise<{ supply: Record<string, unknown>; suppliedOrderIds: string[] }> {
    const ids = [...new Set((input.orderIds || []).map(s => String(s).trim()).filter(Boolean))].sort();
    if (ids.length === 0) throw new AppError('اختر أوردرا واحدا على الأقل', 400, 'VALIDATION_ERROR');
    if (ids.length > 200) throw new AppError('الحد الأقصى 200 أوردر في التوريد الواحد', 400, 'VALIDATION_ERROR');

    let supplyDay: Date;
    if (input.supplyDate !== undefined) {
      if (!DATE_RE.test(input.supplyDate)) {
        throw new AppError('صيغة تاريخ التوريد يجب أن تكون YYYY-MM-DD', 400, 'VALIDATION_ERROR');
      }
      supplyDay = cairoMidnightUTC(input.supplyDate);
    } else {
      supplyDay = cairoMidnightUTC(cairoToday());
    }

    return prisma.$transaction(async tx => {
      // قراءة جديدة داخل المعاملة + تحقق كامل قبل أي كتابة
      const orders = await tx.order.findMany({ where: { id: { in: ids } } });
      this.assertPreviewable(ids, orders);
      const { companyById, courierById } = await this.loadMaps(tx);
      const lines = orders.map(o => toLine(o, companyById, courierById));
      const t = totalsOf(lines);

      let amountReceived = t.proceedsTotal;
      if (input.amountReceived !== undefined) {
        if (!Number.isFinite(input.amountReceived) || input.amountReceived < 0) {
          throw new AppError('المبلغ المستلم يجب أن يكون رقما موجبا', 400, 'INVALID_AMOUNT');
        }
        amountReceived = round2(input.amountReceived);
      }
      const difference = round2(amountReceived - t.proceedsTotal);
      const paymentState = difference === 0 ? 'FULL' : difference < 0 ? 'SHORT' : 'OVER';
      if (paymentState !== 'FULL' && !(input.discrepancyReason || '').trim()) {
        throw new AppError(
          'المبلغ المستلم يختلف عن مجموع المتحصلات — سبب الاختلاف مطلوب ولا يُخفى الفرق',
          400,
          'DISCREPANCY_REASON_REQUIRED'
        );
      }

      const first = orders[0];
      const closureId = (input.closureId || '').trim() || null;
      if (closureId) {
        const closure = await tx.companyClosure.findUnique({ where: { id: closureId } });
        if (!closure) throw new AppError('سجل الإقفال المرتبط غير موجود', 404, 'CLOSURE_NOT_FOUND');
        if (closure.status !== 'Open') {
          throw new AppError('لا يمكن الربط بإقفال ملغي — الإقفالات السارية فقط', 400, 'INVALID_STATE');
        }
        const outsiders = orders.filter(o => o.closureId !== closureId);
        if (outsiders.length > 0) {
          throw new AppError(
            `التوريد المرتبط بإقفال يتطلب أن تكون كل الأوردرات أعضاء فيه — خارج الإقفال: ${outsiders.map(o => o.waybill).join('، ')}`,
            400,
            'CLOSURE_MISMATCH'
          );
        }
      }
      const supply = await tx.companySupply.create({
        data: {
          companyId: first.companyId,
          companyName: first.companyName,
          supplyDate: supplyDay,
          sheetNumbersJson: JSON.stringify(t.sheetNumbers),
          orderIdsJson: JSON.stringify(ids),
          ordersCount: t.ordersCount,
          proceedsTotal: t.proceedsTotal,
          commissionAccruedTotal: t.commissionAccruedTotal,
          courierPayableTotal: t.courierPayableTotal,
          closureId,
          amountReceived,
          difference,
          paymentState,
          discrepancyReason:
            paymentState !== 'FULL' ? (input.discrepancyReason || '').trim() : undefined,
          ordersJson: JSON.stringify(
            lines.map(l => ({
              id: l.id,
              waybill: l.waybill,
              outcome: l.outcome,
              proceeds: l.proceeds,
              commissionEntitlement: l.commissionEntitlement,
              courierPayable: l.courierPayable,
              attributedCourierId: l.attributedCourierId,
              attributedCourierName: l.attributedCourierName,
              status: l.status,
              subStatus: l.subStatus,
              sheetNumber: l.sheetNumber,
            }))
          ),
          status: 'Completed',
          createdBy: createdBy || undefined,
          notes: input.notes || undefined,
        },
      });

      // القفل الذري: الأوردرات المؤهلة لحظة الكتابة فقط تُعلَّم — أي تغيّر
      // (توريد متزامن، تغيّر حالة، تسوية قديمة) يُجهض العملية كلها.
      // settlementId لا يُمس — يبقى NULL والمعنى التاريخي محفوظ.
      const updated = await tx.order.updateMany({
        where: { id: { in: ids }, status: 'OK', supplyId: null, settlementId: null },
        data: { status: 'COLLECTED', previousStatus: 'OK', supplyId: supply.id },
      });
      if (updated.count !== ids.length) {
        throw new AppError(
          'تغيّرت حالة أوردرات أثناء التوريد (توريد متزامن أو تعديل) — أعد التحديد',
          409,
          'SUPPLY_CONFLICT'
        );
      }
      await tx.timelineEvent.createMany({
        data: ids.map(orderId => ({
          orderId,
          title: 'توريد الشركة (COLLECTED)',
          time: new Date(),
          userName: createdBy || undefined,
          notes: `توريد ${first.companyName} — متحصلات مسجلة ضمن التوريد [${supply.id.slice(-6)}]`,
        })),
      });

      return {
        supply: supply as unknown as Record<string, unknown>,
        suppliedOrderIds: [...ids],
      };
    });
  }

  /**
   * إلغاء صريح مدقق (تصحيح): يعيد الأوردرات إلى OK ويصفّر supplyId — بحدث رحلة
   * لكل أوردر وسبب إلزامي. سجل التوريد واللقطة يبقيان (Void) كدليل ولا يُحذفان.
   */
  async void(id: string, reason: string, actor?: string): Promise<Record<string, unknown>> {
    const why = reason.trim();
    if (why.length < 2) throw new AppError('سبب الإلغاء مطلوب', 400, 'VALIDATION_ERROR');
    return prisma.$transaction(async tx => {
      const rec = await tx.companySupply.findUnique({ where: { id } });
      if (!rec) throw new AppError('سجل التوريد غير موجود', 404, 'SUPPLY_NOT_FOUND');
      if (rec.status !== 'Completed') {
        throw new AppError('هذا التوريد ملغي بالفعل — لا يمكن إلغاؤه مرتين', 400, 'INVALID_STATE');
      }
      const orderIds = JSON.parse(rec.orderIdsJson) as string[];
      const reset = await tx.order.updateMany({
        where: { id: { in: orderIds }, supplyId: rec.id },
        data: { status: 'OK', previousStatus: 'COLLECTED', supplyId: null },
      });
      if (reset.count !== orderIds.length) {
        throw new AppError(
          'تعذّر إلغاء التوريد — بعض الأوردرات تغيّرت بعد التوريد (مرتجع/تعديل). راجع الدعم',
          409,
          'SUPPLY_CONFLICT'
        );
      }
      await tx.timelineEvent.createMany({
        data: orderIds.map(orderId => ({
          orderId,
          title: 'إلغاء توريد الشركة',
          time: new Date(),
          userName: actor || undefined,
          notes: `إلغاء التوريد [${rec.id.slice(-6)}] — السبب: ${why}`,
        })),
      });
      const updated = await tx.companySupply.update({
        where: { id },
        data: { status: 'Void', voidedBy: actor || undefined, voidedAt: new Date(), voidReason: why },
      });
      return updated as unknown as Record<string, unknown>;
    });
  }

  async get(id: string): Promise<Record<string, unknown>> {
    const rec = await prisma.companySupply.findUnique({ where: { id } });
    if (!rec) throw new AppError('سجل التوريد غير موجود', 404, 'SUPPLY_NOT_FOUND');
    return rec as unknown as Record<string, unknown>;
  }

  async list(filter: {
    companyId?: string;
    companyName?: string;
    status?: string;
    from?: string;
    to?: string;
    take?: number;
  }): Promise<Record<string, unknown>[]> {
    if (filter.from !== undefined && !DATE_RE.test(filter.from)) {
      throw new AppError('صيغة التاريخ يجب أن تكون YYYY-MM-DD', 400, 'VALIDATION_ERROR');
    }
    if (filter.to !== undefined && !DATE_RE.test(filter.to)) {
      throw new AppError('صيغة التاريخ يجب أن تكون YYYY-MM-DD', 400, 'VALIDATION_ERROR');
    }
    const rows = await prisma.companySupply.findMany({
      where: {
        ...(filter.companyId ? { companyId: filter.companyId } : {}),
        ...(filter.companyName ? { companyName: filter.companyName } : {}),
        ...(filter.status ? { status: filter.status } : {}),
        ...(filter.from ? { supplyDate: { gte: cairoMidnightUTC(filter.from) } } : {}),
        ...(filter.to
          ? {
              supplyDate: {
                ...(filter.from ? { gte: cairoMidnightUTC(filter.from) } : {}),
                lt: new Date(cairoMidnightUTC(filter.to).getTime() + 24 * 60 * 60 * 1000),
              },
            }
          : {}),
      },
      orderBy: { supplyDate: 'desc' },
      take: Math.min(Math.max(filter.take || 200, 1), 1000),
    });
    return rows as unknown as Record<string, unknown>[];
  }
}

export const companySupplyService = new CompanySupplyService();
