import { prisma } from '../config/database';
import { Prisma } from '@prisma/client';
import { AppError } from '../utils/errors';

export interface SheetCloseResult {
  sheetNumber: string;
  records: Record<string, unknown>[];
  settledOrderIds: string[];
}

export interface SheetCloseError {
  sheetNumber: string;
  error: string;
  code: string;
}

export interface SettlementCloseResult {
  results: SheetCloseResult[];
  errors: SheetCloseError[];
  /** مفلطحة للتوافق: كل السجلات الناجحة */
  records: Record<string, unknown>[];
  /** مفلطحة للتوافق: كل الأوردرات المتقفلة */
  settledOrderIds: string[];
}

/** ترجمة أخطاء التقفيل لشكل موحد (تُستخدم داخل الخدمة وفي الكنترولر). */
export function closeErrorInfo(err: unknown): { status: number; code: string; message: string } {
  if (err instanceof AppError) {
    return { status: err.statusCode, code: err.code, message: err.message };
  }
  const message = err instanceof Error ? err.message : 'فشل التقفيل';
  // سباق تقفيل متزامن: قيد القاعدة الفريد يرفض الثاني — يُترجم لنفس كود التكرار
  const isUniqueViolation =
    (err as { code?: string }).code === 'P2002' || message.includes('settlements_scope_key');
  const already = message.includes('من قبل') || isUniqueViolation;
  return {
    status: already ? 409 : 400,
    code: already ? 'ALREADY_SETTLED' : 'SETTLEMENT_ERROR',
    message:
      isUniqueViolation && !message.includes('من قبل')
        ? 'تم تقفيل هذه الشركة لهذا الشيت من قبل — لا يمكن التقفيل مرتين'
        : message,
  };
}
import {
  computeOrderFinance,
  aggregateCompanyFinance,
  companyKeyOf,
  round2,
  type OrderFinance,
} from './finance';

// الأوردرات المؤهلة ماليا: نتائج التسليم (OK بكل أنواعه) + CR — بشرط عدم تقفيلها مسبقا.
// CR مولدة لعمولة الشركة والمندوب حتى لو المحصل صفر (قاعدة نهائية).
// CANCELLED غير مولدة إطلاقا.
const ELIGIBLE_STATUSES = ['OK', 'CR'] as const;

type OrderRow = Prisma.OrderGetPayload<{ include: { timeline: true } }>;

export interface CourierShare {
  courierId: string | null;
  courierName: string;
  orderIds: string[];
  count: number;
  crCount: number;
  payout: number;
  needsReview: boolean;
}

export interface SettlementOrderRow {
  id: string;
  waybill: string;
  customerName: string;
  phone: string;
  codAmount: number;
  collectedAmount: number | null;
  status: string;
  subStatus: string | null;
  courierName: string | null;
  sheetNumber: string | null;
  outcome: string;
  collected: number;
  companyCommission: number;
  courierCommission: number;
  attributedCourierId: string | null;
  attributedCourierName: string | null;
  inclusionReason: string;
  isSettled: boolean;
  needsReview: boolean;
}

export interface CompanyBlock {
  companyId: string | null;
  companyName: string;
  sheetNumbers: string[];
  orderIds: string[];
  orders: SettlementOrderRow[];
  ordersCount: number;
  fullCount: number;
  shippingOnlyCount: number;
  partialCount: number;
  exchangeCount: number;
  crCount: number;
  cancelledCount: number;
  commissionableCount: number;
  collectedTotal: number;
  companyCommissionTotal: number;
  courierPayoutsTotal: number;
  companyDue: number;
  officeNet: number;
  reviewCount: number;
  couriers: CourierShare[];
  closedRecord?: Record<string, unknown> | null;
  isFullyClosed: boolean;
}

export class SettlementService {
  private async loadMaps() {
    const [companies, couriers] = await Promise.all([
      prisma.company.findMany(),
      prisma.courier.findMany(),
    ]);
    return {
      companyById: new Map(companies.map(c => [c.id, c])),
      courierById: new Map(couriers.map(c => [c.id, c])),
    };
  }

  // مالية الأوردر الواحد — عبر الخدمة المركزية فقط (ممنوع أي حساب مستقل هنا)
  private financeOfOrder(
    o: OrderRow,
    companyById: Map<string, { commission: number | null }>,
    courierById: Map<string, { commission: number }>
  ): OrderFinance {
    const companyRate = o.companyId ? companyById.get(o.companyId)?.commission : null;
    // الإسناد للمسلِّم الفعلي: المسجل لحظة التسليم أولا (deliveredBy)، ثم الحالي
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

  private buildBlock(
    companyId: string | null,
    companyName: string,
    orders: OrderRow[],
    companyById: Map<string, { commission: number | null }>,
    courierById: Map<string, { commission: number }>
  ): Omit<CompanyBlock, 'closedRecord' | 'sheetNumbers' | 'isFullyClosed'> & { orderIds: string[] } {
    const items = orders.map(o => ({ id: o.id, finance: this.financeOfOrder(o, companyById, courierById) }));
    const agg = aggregateCompanyFinance(companyId, companyName, items);
    const financeById = new Map(items.map(i => [i.id, i.finance]));

    return {
      companyId,
      companyName,
      orderIds: agg.orderIds,
      orders: orders.map(o => {
        const f = financeById.get(o.id)!;
        return {
          id: o.id,
          waybill: o.waybill,
          customerName: o.customerName,
          phone: o.phone,
          codAmount: o.codAmount,
          collectedAmount: o.collectedAmount,
          status: o.status,
          subStatus: o.subStatus,
          courierName: o.courierName,
          sheetNumber: o.sheetNumber,
          outcome: f.outcome,
          collected: f.collected,
          companyCommission: f.companyCommission,
          courierCommission: f.courierCommission,
          attributedCourierId: f.attributedCourierId,
          attributedCourierName: f.attributedCourierName,
          inclusionReason: f.inclusionReason,
          isSettled: f.isSettled,
          needsReview: f.needsReview,
        };
      }),
      ordersCount: agg.ordersCount,
      fullCount: agg.fullCount,
      shippingOnlyCount: agg.shippingOnlyCount,
      partialCount: agg.partialCount,
      exchangeCount: agg.exchangeCount,
      crCount: agg.crCount,
      cancelledCount: agg.cancelledCount,
      commissionableCount: agg.commissionableCount,
      collectedTotal: agg.collectedTotal,
      companyCommissionTotal: agg.companyCommissionTotal,
      courierPayoutsTotal: agg.courierPayoutsTotal,
      companyDue: agg.companyDue,
      officeNet: agg.officeNet,
      reviewCount: agg.reviewCount,
      couriers: agg.couriers.map(c => ({
        courierId: c.courierId,
        courierName: c.courierName,
        orderIds: c.orderIds,
        count: c.count,
        crCount: c.crCount,
        payout: c.payout,
        needsReview: c.needsReview,
      })),
    };
  }

  private companyKey(o: { companyId: string | null; companyName: string }): string {
    return companyKeyOf(o);
  }

  private async findEligibleOrders(filter: {
    sheetNumbers?: string[];
    companyId?: string;
    companyName?: string;
  }) {
    const where: Prisma.OrderWhereInput = {
      status: { in: [...ELIGIBLE_STATUSES] },
      settlementId: null,
      // المورَّد عبر توريد الشركة مستبعد من التسوية القديمة (حزام أمان:
      // المورَّد حالته COLLECTED فيُستبعد بالحالة أصلا)
      supplyId: null,
    };
    if (filter.sheetNumbers && filter.sheetNumbers.length > 0) {
      where.sheetNumber = { in: filter.sheetNumbers };
    }
    if (filter.companyId) {
      where.companyId = filter.companyId;
    } else if (filter.companyName) {
      where.companyName = filter.companyName;
    }
    return prisma.order.findMany({
      where,
      orderBy: { shippingDate: 'asc' },
      include: { timeline: { orderBy: { time: 'desc' } } },
    });
  }

  // معاينة محسوبة بدون أي تغيير — groups حسب الشركة
  async preview(filter: { sheetNumbers?: string[]; companyId?: string; companyName?: string }): Promise<{
    companies: CompanyBlock[];
    totals: {
      ordersCount: number;
      commissionableCount: number;
      crCount: number;
      cancelledCount: number;
      collectedTotal: number;
      companyCommissionTotal: number;
      courierPayoutsTotal: number;
      companyDue: number;
      officeNet: number;
      reviewCount: number;
    };
  }> {
    const orders = await this.findEligibleOrders(filter);
    const { companyById, courierById } = await this.loadMaps();

    const groups = new Map<string, { companyId: string | null; companyName: string; list: OrderRow[] }>();
    for (const o of orders) {
      const key = this.companyKey(o);
      const g = groups.get(key) || { companyId: o.companyId, companyName: o.companyName, list: [] };
      g.list.push(o);
      groups.set(key, g);
    }

    const sheetNumbers = [...new Set(orders.map(o => o.sheetNumber).filter(Boolean))] as string[];
    const companies: CompanyBlock[] = [];
    for (const g of groups.values()) {
      const block = this.buildBlock(g.companyId, g.companyName, g.list, companyById, courierById);
      const sheetsOfCompany = [...new Set(g.list.map(o => o.sheetNumber).filter(Boolean))] as string[];
      const closedRecord = await prisma.settlement.findFirst({
        where: {
          companyName: g.companyName,
          ...(g.companyId ? { companyId: g.companyId } : { companyId: null }),
          sheetNumber: { in: sheetsOfCompany.length > 0 ? sheetsOfCompany : ['__none__'] },
        },
        orderBy: { closedAt: 'desc' },
      });
      companies.push({
        ...block,
        sheetNumbers: sheetsOfCompany,
        closedRecord,
        isFullyClosed: !!closedRecord && block.ordersCount === 0,
      });
    }
    // الشركات المغلقة بالكامل (لها سجل ولا أوردرات مؤهلة) تظهر بشارة مغلقة بدل الاختفاء
    const involvedSheets = [
      ...new Set([
        ...(filter.sheetNumbers || []),
        ...orders.map(o => o.sheetNumber).filter(Boolean),
      ]),
    ] as string[];
    if (involvedSheets.length > 0) {
      const pastRecords = await prisma.settlement.findMany({
        where: {
          sheetNumber: { in: involvedSheets },
          ...(filter.companyId
            ? { companyId: filter.companyId }
            : filter.companyName
              ? { companyName: filter.companyName }
              : {}),
        },
        orderBy: { closedAt: 'desc' },
      });
      const present = new Set(
        companies.map(c => `${c.companyId || ''}|${c.companyName}|${c.sheetNumbers.join(',')}`)
      );
      for (const rec of pastRecords) {
        const key = `${rec.companyId || ''}|${rec.companyName}|${rec.sheetNumber}`;
        if (present.has(key)) continue;
        present.add(key);
        companies.push({
          companyId: rec.companyId,
          companyName: rec.companyName,
          sheetNumbers: [rec.sheetNumber],
          orderIds: [],
          orders: [],
          ordersCount: 0,
          fullCount: 0,
          shippingOnlyCount: 0,
          partialCount: 0,
          exchangeCount: 0,
          crCount: 0,
          cancelledCount: 0,
          commissionableCount: 0,
          collectedTotal: 0,
          companyCommissionTotal: 0,
          courierPayoutsTotal: 0,
          companyDue: 0,
          officeNet: 0,
          reviewCount: 0,
          couriers: [],
          closedRecord: rec as unknown as Record<string, unknown>,
          isFullyClosed: true,
        });
      }
    }

    companies.sort((a, b) => b.companyCommissionTotal - a.companyCommissionTotal);

    const totals = {
      ordersCount: orders.length,
      commissionableCount: companies.reduce((s, c) => s + c.commissionableCount, 0),
      crCount: companies.reduce((s, c) => s + c.crCount, 0),
      cancelledCount: companies.reduce((s, c) => s + c.cancelledCount, 0),
      collectedTotal: round2(companies.reduce((s, c) => s + c.collectedTotal, 0)),
      companyCommissionTotal: round2(companies.reduce((s, c) => s + c.companyCommissionTotal, 0)),
      courierPayoutsTotal: round2(companies.reduce((s, c) => s + c.courierPayoutsTotal, 0)),
      companyDue: round2(companies.reduce((s, c) => s + c.companyDue, 0)),
      officeNet: round2(companies.reduce((s, c) => s + c.officeNet, 0)),
      reviewCount: companies.reduce((s, c) => s + c.reviewCount, 0),
    };

    return { companies, totals };
  }

  // تقفيل شركة داخل شيتات محددة — كل شيت ذري مستقل: نجاح شيت لا يتأثر بفشل
  // شيت آخر في نفس الدفعة، وكل شيت يُبلَّغ بنتيجته أو خطئه على حدة.
  // نطاق الشيت الواحد يحافظ على السلوك القديم (يرمي عند الخطأ).
  async close(
    filter: { sheetNumbers: string[]; companyId?: string; companyName?: string },
    closedBy?: string
  ): Promise<SettlementCloseResult> {
    if (!filter.sheetNumbers || filter.sheetNumbers.length === 0) {
      throw new Error('حدد شيتا واحدا على الأقل للتقفيل');
    }
    if (!filter.companyId && !filter.companyName) {
      throw new Error('حدد الشركة المطلوب تقفيلها');
    }

    const orders = await this.findEligibleOrders(filter);
    if (orders.length === 0) {
      const existing = await prisma.settlement.findMany({
        where: {
          sheetNumber: { in: filter.sheetNumbers },
          ...(filter.companyId ? { companyId: filter.companyId } : {}),
        },
        take: 1,
      });
      if (existing.length > 0) {
        throw new Error('تم تقفيل هذه الشركة لهذا الشيت من قبل — لا يمكن التقفيل مرتين');
      }
      throw new Error('لا توجد أوردرات مؤهلة للتقفيل في النطاق المحدد');
    }

    const { companyById, courierById } = await this.loadMaps();
    const targetCompanyId = filter.companyId ?? orders[0].companyId;
    const targetCompanyName = filter.companyName ?? orders[0].companyName;

    // تجميع الأوردرات المؤهلة حسب الشيت — سجل مستقل لكل شيت
    const bySheet = new Map<string, typeof orders>();
    for (const o of orders) {
      const sn = o.sheetNumber || 'بدون شيت';
      const list = bySheet.get(sn) || [];
      list.push(o);
      bySheet.set(sn, list);
    }

    // لقطة الحقول المالية من القراءة الأولى — يُقارن بها داخل المعاملة.
    // (updatedAt عمدا خارج المقارنة حتى لا تُرفض العملية بسبب تعديل وصفي غير مالي)
    type Snapshot = Pick<
      OrderRow,
      | 'id'
      | 'status'
      | 'collectedAmount'
      | 'codAmount'
      | 'deliveredByCourierId'
      | 'deliveredByCourierName'
      | 'companyCommission'
      | 'courierCommission'
      | 'companyId'
      | 'companyName'
      | 'courierId'
      | 'settlementId'
    >;
    const snapOf = (o: OrderRow): Snapshot => ({
      id: o.id,
      status: o.status,
      collectedAmount: o.collectedAmount,
      codAmount: o.codAmount,
      deliveredByCourierId: o.deliveredByCourierId,
      deliveredByCourierName: o.deliveredByCourierName,
      companyCommission: o.companyCommission,
      courierCommission: o.courierCommission,
      companyId: o.companyId,
      companyName: o.companyName,
      courierId: o.courierId,
      settlementId: o.settlementId,
    });
    const snapshot = new Map<string, Snapshot>(orders.map(o => [o.id, snapOf(o)]));
    const stalePreviewError = () =>
      new AppError('تغيّرت حالة أوردرات أثناء التقفيل — أعد المعاينة', 409, 'STALE_PREVIEW');

    const closeOneSheet = async (
      sheetNumber: string,
      list: typeof orders
    ): Promise<SheetCloseResult> => {
      return prisma.$transaction(async tx => {
        const dup = await tx.settlement.findFirst({
          where: {
            sheetNumber,
            ...(targetCompanyId ? { companyId: targetCompanyId } : { companyId: null }),
            companyName: targetCompanyName,
          },
        });
        if (dup) {
          throw new Error(`تم تقفيل ${targetCompanyName} لشيت ${sheetNumber} من قبل — لا يمكن التقفيل مرتين`);
        }

        // إعادة قراءة الأوردرات داخل المعاملة ومقارنتها باللقطة: أي اختلاف
        // مالي (حالة/محصل/عمولة/مسلِّم/شركة/تسوية) بين القراءة والكتابة يُجهض
        // هذا الشيت فقط قبل إنشاء سجله.
        const ids = list.map(o => o.id);
        const fresh = await tx.order.findMany({
          where: { id: { in: ids } },
          select: {
            id: true,
            status: true,
            collectedAmount: true,
            codAmount: true,
            deliveredByCourierId: true,
            deliveredByCourierName: true,
            companyCommission: true,
            courierCommission: true,
            companyId: true,
            companyName: true,
            courierId: true,
            settlementId: true,
          },
        });
        const freshById = new Map(fresh.map(f => [f.id, f]));
        for (const o of list) {
          const s = snapshot.get(o.id);
          const f = freshById.get(o.id);
          const changed =
            !s ||
            !f ||
            (Object.keys(s) as Array<keyof Snapshot>).some(k => s[k] !== f[k]);
          if (changed) {
            throw stalePreviewError();
          }
        }

        const block = this.buildBlock(targetCompanyId, targetCompanyName, list, companyById, courierById);

        const record = await tx.settlement.create({
          data: {
            sheetNumber,
            companyId: targetCompanyId,
            companyName: targetCompanyName,
            orderIdsJson: JSON.stringify(block.orderIds),
            ordersCount: block.ordersCount,
            collectedTotal: block.collectedTotal,
            companyCommissionTotal: block.companyCommissionTotal,
            courierPayoutsTotal: block.courierPayoutsTotal,
            companyDue: block.companyDue,
            officeNet: block.officeNet,
            couriersJson: JSON.stringify(block.couriers),
            ordersJson: JSON.stringify(
              block.orders.map(o => ({
                id: o.id,
                waybill: o.waybill,
                outcome: o.outcome,
                collected: o.collected,
                companyCommission: o.companyCommission,
                courierCommission: o.courierCommission,
                attributedCourierId: o.attributedCourierId,
                attributedCourierName: o.attributedCourierName,
                status: o.status,
                subStatus: o.subStatus,
              }))
            ),
            status: 'Closed',
            closedBy: closedBy || undefined,
            // v2 = القواعد النهائية (CR مولدة للعمولات). السجلات القديمة بلا نسخة = legacy v1 وتُحفظ كما هي
            rulesVersion: 'v2',
          },
        });

        // يُحفظ أصل الحالة (OK/CR) في previousStatus حتى لا يضيع مصدر الأوردر —
        // يلزم للإرجاع الفيزيائي اللاحق (CR متقفل) وللتدقيق دون المساس باللقطة المالية.
        // شرط settlementId:null + فحص العدد: لو تغيرت حالة أوردر (أو اتقفل في عملية
        // متزامنة) بين القراءة والكتابة، لا يُحتسب في السجل ولا يُترك نصفه — تُرفض
        // عملية هذا الشيت وتتراجع معاملته دون المساس بغيره.
        const okUpdated = await tx.order.updateMany({
          where: { id: { in: ids }, status: 'OK', settlementId: null },
          data: { status: 'COLLECTED', settlementId: record.id, previousStatus: 'OK' },
        });
        const crUpdated = await tx.order.updateMany({
          where: { id: { in: ids }, status: 'CR', settlementId: null },
          data: { status: 'COLLECTED', settlementId: record.id, previousStatus: 'CR' },
        });
        if (okUpdated.count + crUpdated.count !== ids.length) {
          throw new AppError(
            'تغيّرت حالة أوردرات أثناء التقفيل — أعد المعاينة',
            409,
            'STALE_PREVIEW'
          );
        }
        await tx.timelineEvent.createMany({
          data: ids.map(orderId => ({
            orderId,
            title: 'توريد وتصفية الحساب للشركة (COLLECTED)',
            time: new Date(),
            userName: closedBy || undefined,
            notes: `تقفيل ${targetCompanyName} — شيت ${sheetNumber}`,
          })),
        });

        return {
          sheetNumber,
          records: [{ ...record }],
          settledOrderIds: [...ids],
        };
      });
    };

    const sheets = [...bySheet.keys()];
    // نطاق الشيت الواحد: السلوك القديم (يرمي عند الخطأ) حفاظا على المتعاقدين الحاليين.
    if (sheets.length <= 1) {
      const entry = [...bySheet.entries()][0];
      if (!entry) {
        throw new Error('لا توجد أوردرات مؤهلة للتقفيل في النطاق المحدد');
      }
      const r = await closeOneSheet(entry[0], entry[1]);
      return {
        results: [{ sheetNumber: r.sheetNumber, records: r.records, settledOrderIds: r.settledOrderIds }],
        errors: [],
        records: r.records,
        settledOrderIds: r.settledOrderIds,
      };
    }

    // الدفعة متعددة الشيتات: كل شيت ذري مستقل، والفشل يُبلَّغ لكل شيت على حدة.
    const results: SheetCloseResult[] = [];
    const errors: SheetCloseError[] = [];
    for (const [sheetNumber, list] of bySheet) {
      try {
        const r = await closeOneSheet(sheetNumber, list);
        results.push({ sheetNumber: r.sheetNumber, records: r.records, settledOrderIds: r.settledOrderIds });
      } catch (err) {
        const info = closeErrorInfo(err);
        errors.push({ sheetNumber, error: info.message, code: info.code });
      }
    }
    return {
      results,
      errors,
      records: results.flatMap(r => r.records),
      settledOrderIds: results.flatMap(r => r.settledOrderIds),
    };
  }

  async list(filter: { sheetNumber?: string; companyId?: string }): Promise<Record<string, unknown>[]> {
    return prisma.settlement.findMany({
      where: {
        ...(filter.sheetNumber ? { sheetNumber: filter.sheetNumber } : {}),
        ...(filter.companyId ? { companyId: filter.companyId } : {}),
      },
      orderBy: { closedAt: 'desc' },
      take: 200,
    }) as unknown as Record<string, unknown>[];
  }
}

export const settlementService = new SettlementService();
