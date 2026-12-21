import { prisma } from '../config/database';
import { Prisma } from '@prisma/client';
import {
  computeOrderFinance,
  aggregateCompanyFinance,
  companyKeyOf,
  round2,
  type AggregatedCompanyFinance,
  type OrderFinance,
} from './finance';
import { egyptRange, assertValidRange } from './egyptTime';

/**
 * reportingService — تقارير المحاسبة والأداء.
 *
 * تقارير قراءة فقط (preview) — لا تنشئ أي معاملة مالية ولا تعدل أي سجل.
 * كل الأرقام مشتقة من الخدمة المالية المركزية (finance.ts) لكل أوردر على حدة،
 * ثم تُجمع — فالمجاميع تطابق مجموع صفوف التفاصيل بالضبط.
 *
 * قاعدة تاريخ التقرير (موثقة، معتمدة من المالك):
 * يومية الأوردر = تاريخ التسليم الفعلي deliveredAt بتوقيت القاهرة — لا shippingDate.
 * deliveredAt يُسجل خادميا عند كل تحول OK/CR، ويُعبَّأ للقديم من أحداث التحول
 * الصريحة فقط (بلا اختراع). الأوردرات المؤهلة ماليا بلا تاريخ تسليم لا تُدرج
 * في يوم — تظهر في سلة مراجعة صريحة (missingDeliveryDate). الملغي وما قبل
 * التسليم بلا تاريخ تسليم بطبيعتها فخارج محاسبة التسليم (تُرى في شاشات الشحن).
 *
 * تعريفات النسب (موثقة وثابتة في كل مكان):
 * - eligibleOutcomes = FULL + SHIPPING_ONLY + PARTIAL + EXCHANGE + CR
 * - successRate = النتائج الناجحة الأربعة ÷ eligibleOutcomes (CR ليست نجاحا رغم أنها مولدة للعمولة)
 * - crRate = CR ÷ eligibleOutcomes
 * - cancelRate = CANCELLED ÷ إجمالي أوردرات الفترة
 * - المقام الصفري يعطي null (يُعرض «—») — لا NaN ولا Infinity أبدا.
 */

export interface ReportFilter {
  from: string; // YYYY-MM-DD بتوقيت القاهرة
  to: string; // YYYY-MM-DD بتوقيت القاهرة
  companyId?: string;
  companyName?: string;
  sheetNumber?: string;
}

export interface OrderReportRow {
  id: string;
  waybill: string;
  sheetNumber: string | null;
  companyId: string | null;
  companyName: string;
  status: string;
  subStatus: string | null;
  outcome: string;
  collected: number;
  companyCommission: number;
  courierCommission: number;
  attributedCourierId: string | null;
  attributedCourierName: string;
  attributionSource: string;
  inclusionReason: string;
  settlementId: string | null;
  settlementStatus: 'settled' | 'open';
  // توريد الشركة الجديد — حقول إضافية، القديمة كما هي بالضبط
  supplyId: string | null;
  supplyStatus: 'supplied' | 'open';
  isReturned: boolean;
  needsReview: boolean;
  /** true عندما تكون القيم من لقطة التسوية المغلقة لا من الحساب الحي */
  snapshotUsed: boolean;
  /** true عندما تكون القيم من لقطة توريد الشركة لا من الحساب الحي */
  supplySnapshotUsed: boolean;
}

export interface MissingDeliveryDate {
  count: number;
  truncated: boolean;
  orderIds: string[];
  orders: OrderReportRow[];
}

export interface CompanyReport extends AggregatedCompanyFinance {
  orders: OrderReportRow[];
}

export interface AccountingSummary {
  kind: 'report';
  finalized: false;
  range: { from: string; to: string; timezone: string; dateBasis: 'deliveredAt' };
  companies: CompanyReport[];
  missingDeliveryDate: MissingDeliveryDate;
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
}

export interface CourierPerformance {
  courierId: string | null;
  courierName: string;
  eligibleOrders: number;
  fullCount: number;
  shippingOnlyCount: number;
  partialCount: number;
  exchangeCount: number;
  crCount: number;
  earnedTotal: number;
  paidTotal: number;
  owedTotal: number;
  sheetNumbers: string[];
  settlementIds: string[];
  supplyIds: string[];
}

export interface CompanyPerformance {
  companyId: string | null;
  companyName: string;
  totalOrders: number;
  fullCount: number;
  shippingOnlyCount: number;
  partialCount: number;
  exchangeCount: number;
  crCount: number;
  cancelledCount: number;
  collectedTotal: number;
  companyCommissionTotal: number;
  courierCommissionsTotal: number;
  officeNet: number;
  companyDue: number;
  successRate: number | null;
  crRate: number | null;
  cancelRate: number | null;
  couriers: CourierPerformance[];
  orderIds: string[];
}

export interface PerformanceSummary {
  kind: 'report';
  finalized: false;
  range: { from: string; to: string; timezone: string; dateBasis: 'deliveredAt' };
  companies: CompanyPerformance[];
  rankings: Record<string, Array<{ companyId: string | null; companyName: string; value: number; rank: number }>>;
}

interface LoadedOrder {
  id: string;
  waybill: string;
  sheetNumber: string | null;
  companyId: string | null;
  companyName: string;
  status: string;
  subStatus: string | null;
  previousStatus: string | null;
  collectedAmount: number | null;
  codAmount: number;
  companyCommission: number | null;
  courierCommission: number | null;
  courierId: string | null;
  courierName: string | null;
  deliveredByCourierId: string | null;
  deliveredByCourierName: string | null;
  settlementId: string | null;
  supplyId: string | null;
  shippingDate: Date;
}

interface SettlementSnapshotEntry {
  id: string;
  waybill?: string;
  outcome?: string;
  collected?: number;
  companyCommission?: number;
  courierCommission?: number;
  attributedCourierId?: string | null;
  attributedCourierName?: string;
  status?: string;
  subStatus?: string | null;
}

function parseSnapshotOrders(raw: unknown): Map<string, SettlementSnapshotEntry> {
  const map = new Map<string, SettlementSnapshotEntry>();
  try {
    const text = typeof raw === 'string' ? raw : '';
    if (!text) return map;
    const parsed: unknown = JSON.parse(text);
    if (!Array.isArray(parsed)) return map;
    for (const e of parsed) {
      if (e && typeof e === 'object' && typeof (e as { id?: unknown }).id === 'string') {
        map.set((e as { id: string }).id, e as SettlementSnapshotEntry);
      }
    }
    } catch {
    // لقطة تالفة → تجاهلها والرجوع للحساب الحي (لا كسر للتقرير)
  }
  return map;
}

/**
 * تطبيع لقطة توريد الشركة إلى شكل مدخل اللقطة الموحد:
 * proceeds → collected، commissionEntitlement → companyCommission،
 * courierPayable → courierCommission. الباقي كما هو.
 */
function parseSupplySnapshotOrders(raw: unknown): Map<string, SettlementSnapshotEntry> {
  const map = new Map<string, SettlementSnapshotEntry>();
  try {
    const text = typeof raw === 'string' ? raw : '';
    if (!text) return map;
    const parsed: unknown = JSON.parse(text);
    if (!Array.isArray(parsed)) return map;
    for (const e of parsed) {
      if (e && typeof e === 'object' && typeof (e as { id?: unknown }).id === 'string') {
        const r = e as Record<string, unknown>;
        map.set(r.id as string, {
          id: r.id as string,
          waybill: typeof r.waybill === 'string' ? r.waybill : undefined,
          outcome: typeof r.outcome === 'string' ? r.outcome : undefined,
          collected: typeof r.proceeds === 'number' ? r.proceeds : undefined,
          companyCommission: typeof r.commissionEntitlement === 'number' ? r.commissionEntitlement : undefined,
          courierCommission: typeof r.courierPayable === 'number' ? r.courierPayable : undefined,
          attributedCourierId:
            typeof r.attributedCourierId === 'string' || r.attributedCourierId === null
              ? (r.attributedCourierId as string | null)
              : undefined,
          attributedCourierName:
            typeof r.attributedCourierName === 'string' ? r.attributedCourierName : undefined,
          status: typeof r.status === 'string' ? r.status : undefined,
          subStatus:
            typeof r.subStatus === 'string' || r.subStatus === null
              ? (r.subStatus as string | null)
              : undefined,
        });
      }
    }
  } catch {
    // لقطة تالفة → تجاهلها والرجوع للحساب الحي (لا كسر للتقرير)
  }
  return map;
}

async function loadOrdersInRange(filter: ReportFilter) {
  assertValidRange(filter.from, filter.to);
  const { start, end } = egyptRange(filter.from, filter.to);
  // أساس التاريخ = التسليم الفعلي (deliveredAt) — قاعدة معتمدة، لا shippingDate.
  const where: Prisma.OrderWhereInput = {
    deliveredAt: { gte: start, lt: end },
  };
  if (filter.companyId) where.companyId = filter.companyId;
  else if (filter.companyName) where.companyName = filter.companyName;
  if (filter.sheetNumber) where.sheetNumber = filter.sheetNumber;
  const [orders, companies, couriers] = await Promise.all([
    prisma.order.findMany({ where, orderBy: { deliveredAt: 'asc' } }),
    prisma.company.findMany(),
    prisma.courier.findMany(),
  ]);
  return {
    orders: orders as unknown as LoadedOrder[],
    companyById: new Map(companies.map(c => [c.id, c])),
    courierById: new Map(couriers.map(c => [c.id, c])),
  };
}

/** سلة المراجعة: نتائج مؤهلة ماليا بلا تاريخ تسليم — تُعرض ولا تُدرج في يوم. */
async function loadMissingDeliveryDate(filter: ReportFilter) {
  const where: Prisma.OrderWhereInput = {
    status: { in: ['OK', 'CR', 'COLLECTED'] },
    deliveredAt: null,
  };
  if (filter.companyId) where.companyId = filter.companyId;
  else if (filter.companyName) where.companyName = filter.companyName;
  if (filter.sheetNumber) where.sheetNumber = filter.sheetNumber;
  const LIMIT = 500;
  const rows = await prisma.order.findMany({
    where,
    orderBy: { shippingDate: 'asc' },
    take: LIMIT + 1,
  });
  return { rows: rows.slice(0, LIMIT), truncated: rows.length > LIMIT };
}

function financeOfOrder(
  o: LoadedOrder,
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

export class ReportingService {
  async accountingSummary(filter: ReportFilter): Promise<AccountingSummary> {
    const { orders, companyById, courierById } = await loadOrdersInRange(filter);

    // لقطات التسويات المغلقة للأوردرات المتقفلة — قيمها مقدمة على الحساب الحي
    // حتى لا تنحرف التقارير عن اللقطات بعد تغير الأسعار. الغائب/التالف → حي.
    // لقطة توريد الشركة (supplyId) أولا عند وجودها، ثم لقطة التسوية القديمة —
    // الحقول القديمة وسلوكها محفوظان تماما، والفرع الجديد إضافي فقط.
    const settledIds = [...new Set(orders.map(o => o.settlementId).filter(Boolean))] as string[];
    const suppliedIds = [...new Set(orders.map(o => o.supplyId).filter(Boolean))] as string[];
    const snapshotByOrder = new Map<string, SettlementSnapshotEntry>();
    if (suppliedIds.length > 0) {
      const supplies = await prisma.companySupply.findMany({
        where: { id: { in: suppliedIds } },
        select: { id: true, ordersJson: true },
      });
      for (const rec of supplies) {
        const entries = parseSupplySnapshotOrders(rec.ordersJson);
        for (const [orderId, entry] of entries) {
          if (!snapshotByOrder.has(orderId)) snapshotByOrder.set(orderId, entry);
        }
      }
    }
    const supplySnapshotOrderIds = new Set(snapshotByOrder.keys());
    if (settledIds.length > 0) {
      const records = await prisma.settlement.findMany({
        where: { id: { in: settledIds } },
        select: { id: true, ordersJson: true },
      });
      for (const rec of records) {
        const entries = parseSnapshotOrders(rec.ordersJson);
        for (const [orderId, entry] of entries) {
          if (!snapshotByOrder.has(orderId)) snapshotByOrder.set(orderId, entry);
        }
      }
    }
    const KNOWN_OUTCOMES = [
      'FULL',
      'SHIPPING_ONLY',
      'PARTIAL',
      'EXCHANGE',
      'CR',
      'CANCELLED',
      'DELIVERED_UNSPECIFIED',
      'NON_FINANCIAL',
    ];
    const applySnapshot = (orderId: string, f: OrderFinance): { finance: OrderFinance; used: boolean; supplyUsed: boolean } => {
      const snap = snapshotByOrder.get(orderId);
      if (!snap) return { finance: f, used: false, supplyUsed: false };
      const supplyUsed = supplySnapshotOrderIds.has(orderId);
      const outcome =
        typeof snap.outcome === 'string' && KNOWN_OUTCOMES.includes(snap.outcome)
          ? (snap.outcome as OrderFinance['outcome'])
          : f.outcome;
      return {
        finance: {
          ...f,
          outcome,
          collected: typeof snap.collected === 'number' ? snap.collected : f.collected,
          companyCommission:
            typeof snap.companyCommission === 'number' ? snap.companyCommission : f.companyCommission,
          courierCommission:
            typeof snap.courierCommission === 'number' ? snap.courierCommission : f.courierCommission,
          attributedCourierId:
            snap.attributedCourierId !== undefined ? snap.attributedCourierId : f.attributedCourierId,
          attributedCourierName:
            typeof snap.attributedCourierName === 'string'
              ? snap.attributedCourierName
              : f.attributedCourierName,
          companyDue: round2(
            (typeof snap.collected === 'number' ? snap.collected : f.collected) -
              (typeof snap.companyCommission === 'number' ? snap.companyCommission : f.companyCommission)
          ),
        },
        used: true,
        supplyUsed,
      };
    };

    const groups = new Map<string, { companyId: string | null; companyName: string; list: LoadedOrder[] }>();
    for (const o of orders) {
      const key = companyKeyOf(o);
      const g = groups.get(key) || { companyId: o.companyId, companyName: o.companyName, list: [] };
      g.list.push(o);
      groups.set(key, g);
    }

    const companies: CompanyReport[] = [];
    for (const g of groups.values()) {
      const items = g.list.map(o => {
        const live = financeOfOrder(o, companyById, courierById);
        const { finance, used, supplyUsed } = applySnapshot(o.id, live);
        return { id: o.id, finance, snapshotUsed: used, supplySnapshotUsed: supplyUsed };
      });
      const agg = aggregateCompanyFinance(
        g.companyId,
        g.companyName,
        items.map(i => ({ id: i.id, finance: i.finance }))
      );
      const byId = new Map(items.map(i => [i.id, i]));
      companies.push({
        ...agg,
        orders: g.list.map(o => {
          const entry = byId.get(o.id)!;
          const f = entry.finance;
          return {
            id: o.id,
            waybill: o.waybill,
            sheetNumber: o.sheetNumber,
            companyId: o.companyId,
            companyName: o.companyName,
            status: o.status,
            subStatus: o.subStatus,
            outcome: f.outcome,
            collected: f.collected,
            companyCommission: f.companyCommission,
            courierCommission: f.courierCommission,
            attributedCourierId: f.attributedCourierId,
            attributedCourierName: f.attributedCourierName,
            attributionSource: f.attributionSource,
            inclusionReason: f.inclusionReason,
            settlementId: o.settlementId,
            settlementStatus: o.settlementId ? ('settled' as const) : ('open' as const),
            supplyId: o.supplyId ?? null,
            supplyStatus: o.supplyId ? ('supplied' as const) : ('open' as const),
            isReturned: f.isReturned,
            needsReview: f.needsReview,
            snapshotUsed: entry.snapshotUsed,
            supplySnapshotUsed: entry.supplySnapshotUsed,
          };
        }),
      });
    }
    companies.sort((a, b) => b.companyCommissionTotal - a.companyCommissionTotal);

    // سلة المراجعة: نتائج مؤهلة بلا تاريخ تسليم — تُعرض ولا تُدرج في أي يوم.
    const { rows: undatedRows, truncated } = await loadMissingDeliveryDate(filter);
    const missingOrders: OrderReportRow[] = undatedRows.map(o => {
      const f = financeOfOrder(o as unknown as LoadedOrder, companyById, courierById);
      const oo = o as unknown as LoadedOrder;
      return {
        id: oo.id,
        waybill: oo.waybill,
        sheetNumber: oo.sheetNumber,
        companyId: oo.companyId,
        companyName: oo.companyName,
        status: oo.status,
        subStatus: oo.subStatus,
        outcome: f.outcome,
        collected: f.collected,
        companyCommission: f.companyCommission,
        courierCommission: f.courierCommission,
        attributedCourierId: f.attributedCourierId,
        attributedCourierName: f.attributedCourierName,
        attributionSource: f.attributionSource,
        inclusionReason: f.inclusionReason,
        settlementId: oo.settlementId,
        settlementStatus: oo.settlementId ? ('settled' as const) : ('open' as const),
        supplyId: oo.supplyId ?? null,
        supplyStatus: oo.supplyId ? ('supplied' as const) : ('open' as const),
        isReturned: f.isReturned,
        needsReview: true,
        snapshotUsed: false,
        supplySnapshotUsed: false,
      };
    });

    const sum = (f: (c: CompanyReport) => number): number =>
      round2(companies.reduce((s, c) => s + f(c), 0));
    return {
      kind: 'report',
      finalized: false,
      range: { from: filter.from, to: filter.to, timezone: 'Africa/Cairo', dateBasis: 'deliveredAt' },
      companies,
      missingDeliveryDate: {
        count: missingOrders.length,
        truncated,
        orderIds: missingOrders.map(o => o.id),
        orders: missingOrders,
      },
      totals: {
        ordersCount: orders.length,
        commissionableCount: companies.reduce((s, c) => s + c.commissionableCount, 0),
        crCount: companies.reduce((s, c) => s + c.crCount, 0),
        cancelledCount: companies.reduce((s, c) => s + c.cancelledCount, 0),
        collectedTotal: sum(c => c.collectedTotal),
        companyCommissionTotal: sum(c => c.companyCommissionTotal),
        courierPayoutsTotal: sum(c => c.courierPayoutsTotal),
        companyDue: sum(c => c.companyDue),
        officeNet: sum(c => c.officeNet),
        reviewCount: companies.reduce((s, c) => s + c.reviewCount, 0),
      },
    };
  }

  async performanceSummary(filter: ReportFilter): Promise<PerformanceSummary> {
    const accounting = await this.accountingSummary(filter);

    const companies: CompanyPerformance[] = accounting.companies.map(c => {
      const eligible = c.fullCount + c.shippingOnlyCount + c.partialCount + c.exchangeCount + c.crCount;
      const success = c.fullCount + c.shippingOnlyCount + c.partialCount + c.exchangeCount;
      const courierMap = new Map<string, CourierPerformance>();
      for (const share of c.couriers) {
        const key = share.courierId || `name:${share.courierName}`;
        const ordersOfCourier = c.orders.filter(oo =>
          share.orderIds.includes(oo.id)
        );
        courierMap.set(key, {
          courierId: share.courierId,
          courierName: share.courierName,
          eligibleOrders: share.count,
          fullCount: ordersOfCourier.filter(oo => oo.outcome === 'FULL').length,
          shippingOnlyCount: ordersOfCourier.filter(oo => oo.outcome === 'SHIPPING_ONLY').length,
          partialCount: ordersOfCourier.filter(oo => oo.outcome === 'PARTIAL').length,
          exchangeCount: ordersOfCourier.filter(oo => oo.outcome === 'EXCHANGE').length,
          crCount: share.crCount,
          earnedTotal: share.payout,
          // لا يوجد دفتر مدفوعات — المدفوع صفر والمستحق = المكتسب (موثق كنقطة تمديد)
          paidTotal: 0,
          owedTotal: share.payout,
          sheetNumbers: [...new Set(ordersOfCourier.map(oo => oo.sheetNumber).filter(Boolean))] as string[],
          settlementIds: [
            ...new Set(ordersOfCourier.map(oo => oo.settlementId).filter(Boolean)),
          ] as string[],
          supplyIds: [
            ...new Set(ordersOfCourier.map(oo => oo.supplyId).filter(Boolean)),
          ] as string[],
        });
      }
      return {
        companyId: c.companyId,
        companyName: c.companyName,
        totalOrders: c.ordersCount,
        fullCount: c.fullCount,
        shippingOnlyCount: c.shippingOnlyCount,
        partialCount: c.partialCount,
        exchangeCount: c.exchangeCount,
        crCount: c.crCount,
        cancelledCount: c.cancelledCount,
        collectedTotal: c.collectedTotal,
        companyCommissionTotal: c.companyCommissionTotal,
        courierCommissionsTotal: c.courierPayoutsTotal,
        officeNet: c.officeNet,
        companyDue: c.companyDue,
        successRate: eligible > 0 ? round2(success / eligible) : null,
        crRate: eligible > 0 ? round2(c.crCount / eligible) : null,
        cancelRate: c.ordersCount > 0 ? round2(c.cancelledCount / c.ordersCount) : null,
        couriers: [...courierMap.values()].sort((a, b) => b.earnedTotal - a.earnedTotal),
        orderIds: c.orderIds,
      };
    });

    const rank = (
      pick: (c: CompanyPerformance) => number
    ): Array<{ companyId: string | null; companyName: string; value: number; rank: number }> => {
      const sorted = [...companies].sort(
        (a, b) => pick(b) - pick(a) || a.companyName.localeCompare(b.companyName, 'ar')
      );
      let rankNo = 0;
      let prev: number | null = null;
      return sorted.map((c, i) => {
        if (prev === null || pick(c) !== prev) rankNo = i + 1;
        prev = pick(c);
        return { companyId: c.companyId, companyName: c.companyName, value: pick(c), rank: rankNo };
      });
    };

    return {
      kind: 'report',
      finalized: false,
      range: accounting.range,
      companies,
      rankings: {
        successfulDeliveries: rank(c => c.fullCount + c.shippingOnlyCount + c.partialCount + c.exchangeCount),
        orderVolume: rank(c => c.totalOrders),
        collected: rank(c => c.collectedTotal),
        companyCommission: rank(c => c.companyCommissionTotal),
        officeNet: rank(c => c.officeNet),
        // معدلات سلبية الأداء — الترتيب تنازلي للمراجعة، ولا تُقرأ كإنجاز
        crRate: rank(c => c.crRate ?? -1),
        cancelRate: rank(c => c.cancelRate ?? -1),
      },
    };
  }
}

export const reportingService = new ReportingService();
