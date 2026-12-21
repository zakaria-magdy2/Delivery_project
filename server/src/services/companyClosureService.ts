import { prisma } from '../config/database';
import { Prisma } from '@prisma/client';
import { AppError } from '../utils/errors';
import { cairoMidnightUTC, cairoToday } from './egyptTime';
import {
  computeOrderFinance,
  aggregateCompanyFinance,
  companyKeyOf,
  round2,
  type OrderFinance,
} from './finance';

/**
 * companyClosureService — إقفال الشركة: لقطة مالية ثابتة لشركة وفترة
 * وأوردراتها المؤهلة المختارة. منفصل عن التقفيل التشغيلي (الشيت) وعن
 * توريد المتحصلات (CompanySupply): الإقفال لا يغيّر أي حالة أوردر ولا
 * يورّد، بل يثبّت المستحق (companyNet) الذي تُسدَّد مقابله المدفوعات.
 *
 * اتجاه المال (من finance.ts حرفيا — لا استنتاج من التسميات):
 * - proceedsTotal: كاش العملاء بيد المكتب (لتوريد الشركة).
 * - commissionTotal: استحقاق المكتب على الشركة (مستحق FROM الشركة).
 * - companyNet = proceeds - commission: موجب = المكتب مدين للشركة
 *   (مستحق TO الشركة)، سالب = الشركة مدينة للمكتب.
 * - courierTotal: مصروف المكتب للمندوب — منفصل، لا يُخصم من العهدة ولا المتحصلات.
 * - officeNet = commission - courier: مكسب المكتب.
 *
 * الأهلية: OK (كل الأنواع) + CR — بلا supplyId/settlementId/closureId.
 * CR تدخل بصفر متحصلات وعمولات منفصلة (قاعدة معتمدة). CANCELLED وغير
 * المالية خارج الإقفال. الأوردر في إقفال مفتوح واحد فقط (CAS).
 * الأساس الزمني للفترة = deliveredAt بتوقيت القاهرة؛ المسلم بلا تاريخ
 * يدخل دائما مع flag مراجعة (لا يُخترع له تاريخ).
 */

type OrderRow = Prisma.OrderGetPayload<Record<string, never>>;

export interface ClosureOrderLine {
  id: string;
  waybill: string;
  customerName: string;
  sheetNumber: string | null;
  status: string;
  subStatus: string | null;
  codAmount: number;
  collectedAmount: number | null;
  deliveredAt: Date | null;
  outcome: string;
  proceeds: number;
  commissionEntitlement: number;
  /** مصدر العمولة وقت اللقطة — order:<rate> | company:<rate> | default:0 (لا يُعاد حسابه أبدا). */
  commissionSource: string;
  courierPayable: number;
  attributedCourierId: string | null;
  attributedCourierName: string;
  needsReview: boolean;
}

export interface ClosureSheetGroup {
  sheetNumber: string;
  ordersCount: number;
  proceedsTotal: number;
  commissionTotal: number;
  companyNet: number;
}

export interface ClosureExcluded {
  id: string;
  waybill: string;
  status: string;
  reason: string;
}

export interface StatementEvent {
  seq: number;
  date: string;
  kind: 'closure' | 'payment' | 'supply' | 'void_closure' | 'void_payment';
  refId: string;
  label: string;
  /** الأثر الموقّع على الرصيد الجاري (موجب = يزيد المستحق للشركة). */
  amount: number;
  direction: string | null;
  running: number;
  actor: string | null;
  reason: string | null;
  reference: string | null;
  detail: Record<string, unknown>;
}

/** ملخص مصادر العمولة من لقطة الإقفال المخزنة — إثبات أن السطر يحمل مصدره. */
function summarizeCommissionSource(ordersJson: string | null): string {
  if (!ordersJson) return '—';
  try {
    const lines = JSON.parse(ordersJson) as Array<{ commissionSource?: unknown; commissionEntitlement?: unknown }>;
    const groups = new Map<string, { count: number; total: number }>();
    for (const l of lines) {
      const src = typeof l.commissionSource === 'string' && l.commissionSource ? l.commissionSource : 'unknown';
      const g = groups.get(src) || { count: 0, total: 0 };
      g.count += 1;
      g.total = round2(g.total + (Number(l.commissionEntitlement) || 0));
      groups.set(src, g);
    }
    return [...groups.entries()].map(([src, g]) => `${src} ×${g.count} (= ${g.total})`).join(' + ') || '—';
  } catch {
    return '—';
  }
}

export interface ClosureTotals {
  ordersCount: number;
  proceedsTotal: number;
  commissionTotal: number;
  courierTotal: number;
  officeNet: number;
  companyNet: number;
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

function commissionSourceOf(
  o: OrderRow,
  companyById: Map<string, { commission: number | null }>
): string {
  // نفس ترتيب resolveCompanyCommission في finance.ts حرفيا — تسجيل المصدر فقط، بلا حساب جديد.
  if (o.companyCommission !== null && o.companyCommission !== undefined) {
    return `order:${Number(o.companyCommission)}`;
  }
  const companyRate = o.companyId ? companyById.get(o.companyId)?.commission : null;
  if (companyRate !== null && companyRate !== undefined) {
    return `company:${Number(companyRate)}`;
  }
  return 'default:0';
}
function toLine(
  o: OrderRow,
  companyById: Map<string, { commission: number | null }>,
  courierById: Map<string, { commission: number }>
): ClosureOrderLine {
  const f = financeOfOrder(o, companyById, courierById);
  return {
    id: o.id,
    waybill: o.waybill,
    customerName: o.customerName,
    sheetNumber: o.sheetNumber,
    status: o.status,
    subStatus: o.subStatus,
    codAmount: o.codAmount,
    collectedAmount: o.collectedAmount,
    deliveredAt: o.deliveredAt,
    outcome: f.outcome,
    proceeds: f.collected,
    commissionEntitlement: f.companyCommission,
    commissionSource: commissionSourceOf(o, companyById),
    courierPayable: f.courierCommission,
    attributedCourierId: f.attributedCourierId,
    attributedCourierName: f.attributedCourierName,
    needsReview: f.needsReview || !o.deliveredAt,
  };
}

function groupsOf(lines: ClosureOrderLine[]): ClosureSheetGroup[] {
  const map = new Map<string, ClosureOrderLine[]>();
  for (const l of lines) {
    const sn = l.sheetNumber || 'بدون شيت';
    const list = map.get(sn) || [];
    list.push(l);
    map.set(sn, list);
  }
  return [...map.entries()]
    .map(([sheetNumber, list]) => {
      const proceedsTotal = round2(list.reduce((s, l) => s + l.proceeds, 0));
      const commissionTotal = round2(list.reduce((s, l) => s + l.commissionEntitlement, 0));
      return {
        sheetNumber,
        ordersCount: list.length,
        proceedsTotal,
        commissionTotal,
        companyNet: round2(proceedsTotal - commissionTotal),
      };
    })
    .sort((a, b) => a.sheetNumber.localeCompare(b.sheetNumber, 'ar'));
}

/** سبب استبعاد أوردر من نطاق الشركة/الفترة — لا إسقاط صامت لأي أوردر. */
function exclusionReason(o: OrderRow): string | null {
  if (o.supplyId) return 'مورَّد مسبقا (له supplyId)';
  if (o.settlementId) return 'مسوَّى تاريخيا (له settlementId)';
  if (o.closureId) return 'داخل إقفال سارٍ بالفعل';
  if (o.status !== 'OK' && o.status !== 'CR') return `غير مسلَّم — الحالة [${o.status}] ليست OK/CR`;
  return null;
}

function totalsOf(lines: ClosureOrderLine[]): ClosureTotals {
  const proceedsTotal = round2(lines.reduce((s, l) => s + l.proceeds, 0));
  const commissionTotal = round2(lines.reduce((s, l) => s + l.commissionEntitlement, 0));
  const courierTotal = round2(lines.reduce((s, l) => s + l.courierPayable, 0));
  return {
    ordersCount: lines.length,
    proceedsTotal,
    commissionTotal,
    courierTotal,
    officeNet: round2(commissionTotal - courierTotal),
    companyNet: round2(proceedsTotal - commissionTotal),
    reviewCount: lines.filter(l => l.needsReview).length,
    sheetNumbers: [...new Set(lines.map(l => l.sheetNumber).filter(Boolean))] as string[],
  };
}

function parseDayRange(from?: string, to?: string): { start: Date | null; end: Date | null } {
  if (from !== undefined && !DATE_RE.test(from)) {
    throw new AppError('صيغة التاريخ يجب أن تكون YYYY-MM-DD', 400, 'VALIDATION_ERROR');
  }
  if (to !== undefined && !DATE_RE.test(to)) {
    throw new AppError('صيغة التاريخ يجب أن تكون YYYY-MM-DD', 400, 'VALIDATION_ERROR');
  }
  if (from && to && from > to) {
    throw new AppError('تاريخ البداية بعد تاريخ النهاية', 400, 'VALIDATION_ERROR');
  }
  return {
    start: from ? cairoMidnightUTC(from) : null,
    end: to ? new Date(cairoMidnightUTC(to).getTime() + 24 * 60 * 60 * 1000) : null,
  };
}

export class CompanyClosureService {
  private async loadMaps(tx?: Prisma.TransactionClient) {
    const db = tx || prisma;
    const [companies, couriers] = await Promise.all([db.company.findMany(), db.courier.findMany()]);
    return {
      companyById: new Map(companies.map(c => [c.id, c])),
      courierById: new Map(couriers.map(c => [c.id, c])),
    };
  }

  /** المؤهل للإقفال لشركة: OK/CR غير مورَّد/مسوَّى/مقفل، مع فلتر فترة اختياري على التسليم. */
  async eligible(filter: { companyId?: string; companyName?: string; from?: string; to?: string }): Promise<{
    companyId: string | null;
    companyName: string;
    orders: ClosureOrderLine[];
    totals: ClosureTotals;
    sheetGroups: ClosureSheetGroup[];
    excluded: ClosureExcluded[];
  }> {
    if (!filter.companyId && !filter.companyName) {
      throw new AppError('حدد الشركة', 400, 'VALIDATION_ERROR');
    }
    const { start, end } = parseDayRange(filter.from, filter.to);
    const companyScope: Prisma.OrderWhereInput = filter.companyId
      ? { companyId: filter.companyId }
      : { companyName: filter.companyName };
    const periodScope: Prisma.OrderWhereInput[] | undefined = start || end
      ? [
          { deliveredAt: { ...(start ? { gte: start } : {}), ...(end ? { lt: end } : {}) } },
          { deliveredAt: null },
        ]
      : undefined;
    const where: Prisma.OrderWhereInput = {
      status: { in: ['OK', 'CR'] },
      supplyId: null,
      settlementId: null,
      closureId: null,
      ...companyScope,
      ...(periodScope ? { OR: periodScope } : {}),
    };
    const orders = await prisma.order.findMany({
      where,
      orderBy: [{ sheetNumber: 'asc' }, { shippingDate: 'asc' }],
    });
    const { companyById, courierById } = await this.loadMaps();
    const lines = orders.map(o => toLine(o, companyById, courierById));
    // المستبعدون: نفس نطاق الشركة/الفترة بلا قيود الأهلية — كل ساقط موثّق بسبب.
    const scoped = await prisma.order.findMany({
      where: { ...companyScope, ...(periodScope ? { OR: periodScope } : {}) },
      select: { id: true, waybill: true, status: true, supplyId: true, settlementId: true, closureId: true },
      orderBy: [{ shippingDate: 'asc' }],
      take: 500,
    });
    const eligibleIds = new Set(orders.map(o => o.id));
    const excluded: ClosureExcluded[] = [];
    for (const o of scoped) {
      if (eligibleIds.has(o.id)) continue;
      const reason = exclusionReason(o as OrderRow);
      if (reason) excluded.push({ id: o.id, waybill: o.waybill, status: o.status, reason });
    }
    if (orders.length === 0) {
      return {
        companyId: filter.companyId || null,
        companyName: filter.companyName || '',
        orders: [],
        totals: totalsOf([]),
        sheetGroups: [],
        excluded,
      };
    }
    const first = orders[0];
    return {
      companyId: first.companyId,
      companyName: filter.companyName || first.companyName,
      orders: lines,
      totals: totalsOf(lines),
      sheetGroups: groupsOf(lines),
      excluded,
    };
  }

  /** معاينة محسوبة بدون أي تغيير — شركة واحدة ومجاميع خادمية. */
  async preview(input: { orderIds: string[]; from?: string; to?: string }): Promise<{
    companyId: string | null;
    companyName: string;
    orders: ClosureOrderLine[];
    totals: ClosureTotals;
    sheetGroups: ClosureSheetGroup[];
  }> {
    const ids = [...new Set((input.orderIds || []).map(s => String(s).trim()).filter(Boolean))].sort();
    if (ids.length === 0) throw new AppError('اختر أوردرا واحدا على الأقل', 400, 'VALIDATION_ERROR');
    if (ids.length > 500) throw new AppError('الحد الأقصى 500 أوردر في الإقفال الواحد', 400, 'VALIDATION_ERROR');
    parseDayRange(input.from, input.to);
    const orders = await prisma.order.findMany({ where: { id: { in: ids } } });
    this.assertCloseable(ids, orders);
    const { companyById, courierById } = await this.loadMaps();
    const lines = orders.map(o => toLine(o, companyById, courierById));
    const first = orders[0];
    return {
      companyId: first.companyId,
      companyName: first.companyName,
      orders: lines,
      totals: totalsOf(lines),
      sheetGroups: groupsOf(lines),
    };
  }

  private assertCloseable(ids: string[], orders: OrderRow[]): void {
    const byId = new Map(orders.map(o => [o.id, o]));
    const missing = ids.filter(id => !byId.has(id));
    if (missing.length > 0) {
      throw new AppError(`أوردرات غير موجودة: ${missing.length} — راجع التحديد`, 404, 'ORDER_NOT_FOUND');
    }
    const keys = new Set(orders.map(o => companyKeyOf(o)));
    if (keys.size > 1) {
      throw new AppError('الإقفال الواحد لشركة واحدة فقط — التحديد يشمل أكثر من شركة', 400, 'COMPANY_MISMATCH');
    }
    const bad: string[] = [];
    for (const o of orders) {
      if (o.supplyId || o.settlementId) {
        bad.push(`[${o.waybill}: مورَّد/مسوَّى مسبقا]`);
      } else if (o.closureId) {
        bad.push(`[${o.waybill}: داخل إقفال مفتوح بالفعل]`);
      } else if (o.status !== 'OK' && o.status !== 'CR') {
        bad.push(`[${o.waybill}: غير مسلَّم (${o.status}) — الإقفال للمتحصلات المسلَّمة واستحقاقاتها]`);
      }
    }
    if (bad.length > 0) {
      throw new AppError(
        `أوردرات غير مؤهلة للإقفال (${bad.length}): ${bad.slice(0, 5).join('، ')}${bad.length > 5 ? '…' : ''}`,
        400,
        'NOT_ELIGIBLE'
      );
    }
  }

  /**
   * إنشاء إقفال شركة — ذري: إما الكل أو لا شيء. لا يغيّر أي حالة أوردر.
   * منع التكرار: closureId null شرطيا + فحص العدد (compare-and-swap).
   */
  async create(
    input: { orderIds: string[]; from?: string; to?: string; notes?: string },
    createdBy?: string
  ): Promise<{ closure: Record<string, unknown>; closedOrderIds: string[] }> {
    const ids = [...new Set((input.orderIds || []).map(s => String(s).trim()).filter(Boolean))].sort();
    if (ids.length === 0) throw new AppError('اختر أوردرا واحدا على الأقل', 400, 'VALIDATION_ERROR');
    if (ids.length > 500) throw new AppError('الحد الأقصى 500 أوردر في الإقفال الواحد', 400, 'VALIDATION_ERROR');
    const fromDay = input.from && DATE_RE.test(input.from) ? input.from : cairoToday();
    const toDay = input.to && DATE_RE.test(input.to) ? input.to : fromDay;
    if (!DATE_RE.test(fromDay) || !DATE_RE.test(toDay) || fromDay > toDay) {
      throw new AppError('فترة الإقفال غير صالحة (YYYY-MM-DD)', 400, 'VALIDATION_ERROR');
    }

    return prisma.$transaction(async tx => {
      const orders = await tx.order.findMany({ where: { id: { in: ids } } });
      this.assertCloseable(ids, orders);
      const { companyById, courierById } = await this.loadMaps(tx);
      const lines = orders.map(o => toLine(o, companyById, courierById));
      const t = totalsOf(lines);
      const first = orders[0];

      // تجميع المناديب من نفس الحساب المركزي (مرة واحدة لكل أوردر)
      const agg = aggregateCompanyFinance(
        first.companyId,
        first.companyName,
        orders.map(o => ({ id: o.id, finance: financeOfOrder(o, companyById, courierById) }))
      );

      const closure = await tx.companyClosure.create({
        data: {
          companyId: first.companyId,
          companyName: first.companyName,
          periodFrom: cairoMidnightUTC(fromDay),
          periodTo: cairoMidnightUTC(toDay),
          orderIdsJson: JSON.stringify(ids),
          ordersCount: t.ordersCount,
          proceedsTotal: t.proceedsTotal,
          commissionTotal: t.commissionTotal,
          courierTotal: t.courierTotal,
          officeNet: t.officeNet,
          companyNet: t.companyNet,
          couriersJson: JSON.stringify(
            agg.couriers.map(c => ({ courierId: c.courierId, courierName: c.courierName, count: c.count, payout: c.payout }))
          ),
          ordersJson: JSON.stringify(
            lines.map(l => ({
              id: l.id, waybill: l.waybill, outcome: l.outcome, proceeds: l.proceeds,
              commissionEntitlement: l.commissionEntitlement, commissionSource: l.commissionSource,
              courierPayable: l.courierPayable,
              attributedCourierId: l.attributedCourierId, attributedCourierName: l.attributedCourierName,
              status: l.status, subStatus: l.subStatus, sheetNumber: l.sheetNumber,
            }))
          ),
          status: 'Open',
          createdBy: createdBy || undefined,
          notes: input.notes || undefined,
        },
      });

      // القفل الذري للعضوية: المؤهل لحظة الكتابة فقط — أي سباق يُجهض الكل.
      // عمدا: لا تغيير للحالة ولا supplyId ولا settlementId.
      const marked = await tx.order.updateMany({
        where: { id: { in: ids }, supplyId: null, settlementId: null, closureId: null },
        data: { closureId: closure.id },
      });
      if (marked.count !== ids.length) {
        throw new AppError('تغيّرت حالة أوردرات أثناء الإقفال (إقفال متزامن أو تعديل) — أعد التحديد', 409, 'CLOSURE_CONFLICT');
      }
      await tx.timelineEvent.createMany({
        data: ids.map(orderId => ({
          orderId,
          title: 'إقفال الشركة',
          time: new Date(),
          userName: createdBy || undefined,
          notes: `أُدرج في إقفال ${first.companyName} [${closure.id.slice(-6)}] — بلا تغيير للحالة أو التوريد`,
        })),
      });

      return { closure: closure as unknown as Record<string, unknown>, closedOrderIds: [...ids] };
    });
  }

  /**
   * إبطال صريح مدقق: يعيد الأوردرات (closureId=null) ويبقي السجل واللقطة.
   * ممنوع مع وجود مدفوعات سارية (تُبطل أولا) حتى لا يضيع أثر النقد.
   */
  async void(id: string, reason: string, actor?: string): Promise<Record<string, unknown>> {
    const why = reason.trim();
    if (why.length < 2) throw new AppError('سبب الإلغاء مطلوب', 400, 'VALIDATION_ERROR');
    return prisma.$transaction(async tx => {
      const rec = await tx.companyClosure.findUnique({ where: { id } });
      if (!rec) throw new AppError('سجل الإقفال غير موجود', 404, 'CLOSURE_NOT_FOUND');
      if (rec.status !== 'Open') {
        throw new AppError('هذا الإقفال ملغي بالفعل — لا يمكن إلغاؤه مرتين', 400, 'INVALID_STATE');
      }
      const livePayments = await tx.supplyPayment.count({ where: { closureId: id, status: 'Completed' } });
      if (livePayments > 0) {
        throw new AppError('لا يمكن إبطال إقفال عليه مدفوعات سارية — أبطل المدفوعات أولا', 400, 'PAYMENTS_EXIST');
      }
      const orderIds = JSON.parse(rec.orderIdsJson) as string[];
      const reset = await tx.order.updateMany({
        where: { id: { in: orderIds }, closureId: rec.id },
        data: { closureId: null },
      });
      if (reset.count !== orderIds.length) {
        throw new AppError('تعذّر إبطال الإقفال — بعض الأوردرات تغيّرت بعد الإقفال. راجع الدعم', 409, 'CLOSURE_CONFLICT');
      }
      await tx.timelineEvent.createMany({
        data: orderIds.map(orderId => ({
          orderId,
          title: 'إبطال إقفال الشركة',
          time: new Date(),
          userName: actor || undefined,
          notes: `أُخرج من الإقفال [${rec.id.slice(-6)}] — السبب: ${why}`,
        })),
      });
      const updated = await tx.companyClosure.update({
        where: { id },
        data: { status: 'Void', voidedBy: actor || undefined, voidedAt: new Date(), voidReason: why },
      });
      return updated as unknown as Record<string, unknown>;
    });
  }

  async get(id: string): Promise<Record<string, unknown>> {
    const rec = await prisma.companyClosure.findUnique({ where: { id } });
    if (!rec) throw new AppError('سجل الإقفال غير موجود', 404, 'CLOSURE_NOT_FOUND');
    return rec as unknown as Record<string, unknown>;
  }

  /**
   * حساب الشركة للإقفالات: كل إقفالاتها (سارية وملغاة) مع أرصدتها المشتقة
   * ومدفوعاتها وتوريداتها المرتبطة، وإجماليات مفصولة الاتجاه صراحة:
   * - owedToCompany: مجموع الموجب من الصافي (المكتب مدين).
   * - owedByCompany: مجموع السالب مقلوبا (الشركة مدينة).
   * - paidToCompany / receivedFromCompany / suppliedViaOrders: منفصلة، بلا دمج صامت.
   */
  async account(filter: { companyId?: string; companyName?: string }): Promise<{
    closures: Array<Record<string, unknown> & { balance: Record<string, unknown> }>;
    totals: {
      openCount: number;
      voidCount: number;
      owedToCompany: number;
      owedByCompany: number;
      paidToCompany: number;
      receivedFromCompany: number;
      suppliedViaOrders: number;
      remainingToCompany: number;
      remainingFromCompany: number;
      /** استحقاق المكتب على الشركة (عمولة الشركة) — منفصل عن المستحق للشركة. */
      commissionTotal: number;
      /** مستحق المناديب (مصروف المكتب) — منفصل عن التزامات الشركة. */
      courierTotal: number;
      /** صافي عمولة المكتب بعد المناديب = commissionTotal − courierTotal. */
      officeNetTotal: number;
    };
  }> {
    if (!filter.companyId && !filter.companyName) {
      throw new AppError('حدد الشركة', 400, 'VALIDATION_ERROR');
    }
    const where: Prisma.CompanyClosureWhereInput = {
      ...(filter.companyId ? { companyId: filter.companyId } : {}),
      ...(filter.companyName ? { companyName: filter.companyName } : {}),
    };
    const closures = await prisma.companyClosure.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
    const withBalances: Array<Record<string, unknown> & { balance: Record<string, unknown> }> = [];
    let openCount = 0;
    let voidCount = 0;
    let owedToCompany = 0;
    let owedByCompany = 0;
    let paidToCompany = 0;
    let receivedFromCompany = 0;
    let suppliedViaOrders = 0;
    let remainingToCompany = 0;
    let remainingFromCompany = 0;
    let commissionTotal = 0;
    let courierTotal = 0;
    let officeNetTotal = 0;
    for (const c of closures) {
      const [payments, supplies] = await Promise.all([
        prisma.supplyPayment.findMany({ where: { closureId: c.id, status: 'Completed' } }),
        prisma.companySupply.findMany({ where: { closureId: c.id, status: 'Completed' } }),
      ]);
      let pTo = 0;
      let pFrom = 0;
      for (const p of payments) {
        if (p.direction === 'TO_COMPANY') pTo = round2(pTo + p.amount);
        else if (p.direction === 'FROM_COMPANY') pFrom = round2(pFrom + p.amount);
      }
      const pSup = round2(supplies.reduce((s, r) => s + r.amountReceived, 0));
      const remaining = round2(c.companyNet - pTo + pFrom - pSup);
      withBalances.push({
        ...(c as unknown as Record<string, unknown>),
        balance: { paidToCompany: pTo, paidFromCompany: pFrom, paidViaSupplies: pSup, remaining, paymentCount: payments.length, supplyCount: supplies.length },
        payments: payments as unknown as Record<string, unknown>[],
        linkedSupplies: supplies.map(s => ({
          id: s.id, supplyDate: s.supplyDate, ordersCount: s.ordersCount, proceedsTotal: s.proceedsTotal,
          amountReceived: s.amountReceived, difference: s.difference, paymentState: s.paymentState, status: s.status,
        })),
      });
      if (c.status === 'Open') {
        openCount += 1;
        if (c.companyNet > 0) owedToCompany = round2(owedToCompany + c.companyNet);
        else if (c.companyNet < 0) owedByCompany = round2(owedByCompany + -c.companyNet);
        commissionTotal = round2(commissionTotal + c.commissionTotal);
        courierTotal = round2(courierTotal + c.courierTotal);
        officeNetTotal = round2(officeNetTotal + c.officeNet);
        paidToCompany = round2(paidToCompany + pTo);
        receivedFromCompany = round2(receivedFromCompany + pFrom);
        suppliedViaOrders = round2(suppliedViaOrders + pSup);
        if (remaining > 0) remainingToCompany = round2(remainingToCompany + remaining);
        else if (remaining < 0) remainingFromCompany = round2(remainingFromCompany + -remaining);
      } else {
        voidCount += 1;
      }
    }
    return {
      closures: withBalances,
      totals: { openCount, voidCount, owedToCompany, owedByCompany, paidToCompany, receivedFromCompany, suppliedViaOrders, remainingToCompany, remainingFromCompany, commissionTotal, courierTotal, officeNetTotal },
    };
  }

  /**
   * كشف حساب الشركة (§8): سرد زمني مدقق لكل الأحداث المالية — الإقفالات
   * (شحنة بقيمة الصافي) والمدفوعات/التوريدات (تسويات) والإبطالات (تسويات
   * عكسية بأسبابها) — مع رصيد جارٍ بعد كل حدث ورصيد ختامي.
   *
   * الدلالة: موجب = مستحق للشركة (المكتب مدين)، سالب = مستحق على الشركة.
   * الرصيد الافتتاحي صفر دائما مع توثيق صريح: لا يوجد رصيد مرحّل في النموذج —
   * كل إقفال مستقل، والكشف يسرد ما هو مسجل فقط ولا يخترع أرصدة سابقة.
   * كل إجمالي يتتبع سطوره عبر refId والتفاصيل.
   */
  async statement(filter: { companyId?: string; companyName?: string }): Promise<{
    companyId: string | null;
    companyName: string;
    opening: { balance: number; note: string };
    /** توثيق دقة الترتيب: تواريخ الأعمال بدقة يوم، واللقطات والإبطالات بطابع لحظي. */
    orderingNote: string;
    events: StatementEvent[];
    closing: { balance: number; openCount: number; voidCount: number };
    totals: {
      openCount: number;
      voidCount: number;
      owedToCompany: number;
      owedByCompany: number;
      paidToCompany: number;
      receivedFromCompany: number;
      suppliedViaOrders: number;
      remainingToCompany: number;
      remainingFromCompany: number;
      commissionTotal: number;
      courierTotal: number;
      officeNetTotal: number;
    };
  }> {
    if (!filter.companyId && !filter.companyName) {
      throw new AppError('حدد الشركة', 400, 'VALIDATION_ERROR');
    }
    const where: Prisma.CompanyClosureWhereInput = {
      ...(filter.companyId ? { companyId: filter.companyId } : {}),
      ...(filter.companyName ? { companyName: filter.companyName } : {}),
    };
    const closures = await prisma.companyClosure.findMany({
      where,
      orderBy: { createdAt: 'asc' },
      take: 1000,
    });
    if (closures.length === 0) {
      const acc = await this.account(filter);
      return {
        companyId: filter.companyId || null,
        companyName: filter.companyName || '',
        opening: { balance: 0, note: 'لا يوجد رصيد مرحّل — كل إقفال مستقل، والكشف يسرد المسجل فقط' },
        orderingNote: 'الترتيب بتاريخ الحدث الاقتصادي: المدفوعات والتوريدات بتاريخ العمل (دقة يوم)، والإقفالات والإبطالات بطابع لحظي',
        events: [],
        closing: { balance: 0, openCount: 0, voidCount: 0 },
        totals: acc.totals,
      };
    }
    interface RawEvent {
      date: Date;
      kind: StatementEvent['kind'];
      refId: string;
      label: string;
      amount: number;
      direction: string | null;
      actor: string | null;
      reason: string | null;
      reference: string | null;
      detail: Record<string, unknown>;
    }
    const raw: RawEvent[] = [];
    let openCount = 0;
    let voidCount = 0;
    for (const c of closures) {
      const [payments, supplies] = await Promise.all([
        prisma.supplyPayment.findMany({ where: { closureId: c.id }, orderBy: { createdAt: 'asc' } }),
        prisma.companySupply.findMany({ where: { closureId: c.id }, orderBy: { createdAt: 'asc' } }),
      ]);
      const net = Number(c.companyNet) || 0;
      // القاعدة المحاسبية للكشف: كل سجل — ساريا كان أو مبطلا — يُظهر حدثه
      // الأصلي أولا ثم (عند الإبطال) حدث التسوية العكسية. إسقاط الأصلي يجعل
      // الرصيد الجاري والختامي خاطئين (العكسي بلا شحنة يقابله).
      const commissionSummary = summarizeCommissionSource(c.ordersJson);
      raw.push({
        date: c.createdAt,
        kind: 'closure',
        refId: c.id,
        label: `إقفال ${String(c.periodFrom).slice(0, 10)} → ${String(c.periodTo).slice(0, 10)} — ${c.ordersCount} أوردر${c.status === 'Open' ? '' : ' (أُبطل لاحقا — انظر التسوية العكسية)'}`,
        amount: round2(net),
        direction: net > 0 ? 'TO_COMPANY' : net < 0 ? 'FROM_COMPANY' : null,
        actor: c.createdBy,
        reason: null,
        reference: null,
        detail: {
          periodFrom: c.periodFrom,
          periodTo: c.periodTo,
          ordersCount: c.ordersCount,
          proceedsTotal: Number(c.proceedsTotal),
          commissionTotal: Number(c.commissionTotal),
          commissionSource: commissionSummary,
          courierTotal: Number(c.courierTotal),
          officeNet: Number(c.officeNet),
          companyNet: net,
          status: c.status,
        },
      });
      if (c.status === 'Open') {
        openCount += 1;
      } else {
        voidCount += 1;
        raw.push({
          date: c.voidedAt || c.createdAt,
          kind: 'void_closure',
          refId: c.id,
          label: `إبطال إقفال ${String(c.periodFrom).slice(0, 10)} → ${String(c.periodTo).slice(0, 10)} — تسوية عكسية`,
          amount: round2(-net),
          direction: null,
          actor: c.voidedBy,
          reason: c.voidReason,
          reference: null,
          detail: { companyNet: net, ordersCount: c.ordersCount },
        });
      }
      for (const p of payments) {
        const amt = Number(p.amount) || 0;
        const live = p.status === 'Completed';
        const effect = p.direction === 'TO_COMPANY' ? -amt : amt;
        raw.push({
          date: p.paidAt || p.createdAt,
          kind: 'payment',
          refId: p.id,
          label: `دفعة نقدية ${p.direction === 'TO_COMPANY' ? '→ للشركة' : '→ للمكتب'}${live ? '' : ' (أُبطلت لاحقا — انظر التسوية العكسية)'}`,
          amount: round2(effect),
          direction: p.direction,
          actor: p.createdBy,
          reason: null,
          reference: p.reference,
          detail: { closureId: c.id, amount: amt, status: p.status },
        });
        if (!live) {
          raw.push({
            // حدث الإبطال يُؤرَّخ بتاريخ الإبطال نفسه (voidedAt) لا بتاريخ الدفع
            // الأصلي — وإلا ظهرت التسوية العكسية قبل الشحنة في التسلسل الزمني.
            date: p.voidedAt || p.createdAt,
            kind: 'void_payment',
            refId: p.id,
            label: `إبطال دفعة — تسوية عكسية (${p.direction === 'TO_COMPANY' ? '→ للشركة' : '→ للمكتب'})`,
            amount: round2(-effect),
            direction: p.direction,
            actor: p.voidedBy,
            reason: p.voidReason,
            reference: p.reference,
            detail: { closureId: c.id, amount: amt, status: p.status },
          });
        }
      }
      for (const s of supplies) {
        const amt = Number(s.amountReceived) || 0;
        const live = s.status === 'Completed';
        raw.push({
          date: s.supplyDate || s.createdAt,
          kind: 'supply',
          refId: s.id,
          label: live ? 'توريد متحصلات مرتبط (إعلامي — خفّض المتبقي)' : 'توريد متحصلات مرتبط (أُبطل لاحقا — انظر التسوية العكسية)',
          amount: round2(-amt),
          direction: 'TO_COMPANY',
          actor: s.createdBy,
          reason: null,
          reference: null,
          detail: { closureId: c.id, amountReceived: amt, paymentState: s.paymentState, status: s.status },
        });
        if (!live) {
          raw.push({
            date: s.voidedAt || s.createdAt,
            kind: 'void_payment',
            refId: s.id,
            label: 'إبطال توريد مرتبط — تسوية عكسية',
            amount: round2(amt),
            direction: 'TO_COMPANY',
            actor: s.createdBy,
            reason: null,
            reference: null,
            detail: { closureId: c.id, amountReceived: amt, status: s.status },
          });
        }
      }
    }
    raw.sort((a, b) => a.date.getTime() - b.date.getTime());
    let running = 0;
    const events: StatementEvent[] = raw.map((e, i) => {
      running = round2(running + e.amount);
      const { date, ...rest } = e;
      return { seq: i + 1, date: date.toISOString(), ...rest, running };
    });
    const acc = await this.account(filter);
    const first = closures[0];
    const orderingNote =
      'الترتيب بتاريخ الحدث الاقتصادي: المدفوعات والتوريدات بتاريخ العمل (دقة يوم)، والإقفالات والإبطالات بطابع لحظي — أحداث اليوم الواحد تُرتَّب بتاريخ عملها لا بلحظة إدخالها';
    return {
      companyId: first.companyId,
      companyName: filter.companyName || first.companyName,
      opening: { balance: 0, note: 'لا يوجد رصيد مرحّل — كل إقفال مستقل، والكشف يسرد المسجل فقط' },
      orderingNote,
      events,
      closing: { balance: running, openCount, voidCount },
      totals: acc.totals,
    };
  }

  async list(filter: { companyId?: string; companyName?: string; status?: string; take?: number }): Promise<Record<string, unknown>[]> {    const rows = await prisma.companyClosure.findMany({
      where: {
        ...(filter.companyId ? { companyId: filter.companyId } : {}),
        ...(filter.companyName ? { companyName: filter.companyName } : {}),
        ...(filter.status ? { status: filter.status } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: Math.min(Math.max(filter.take || 200, 1), 1000),
    });
    return rows as unknown as Record<string, unknown>[];
  }
}

export const companyClosureService = new CompanyClosureService();
