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
 * قاعدة تاريخ التقرير (موثقة): يومية الأوردر = shippingDate بتوقيت القاهرة.
 * shippingDate حقل إجباري موجود دائما، ويمثل "يوم الشغل" في مكتب الشحن.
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
  isReturned: boolean;
  needsReview: boolean;
}

export interface CompanyReport extends AggregatedCompanyFinance {
  orders: OrderReportRow[];
}

export interface AccountingSummary {
  kind: 'report';
  finalized: false;
  range: { from: string; to: string; timezone: string };
  companies: CompanyReport[];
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
  range: { from: string; to: string; timezone: string };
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
  shippingDate: Date;
}

async function loadOrdersInRange(filter: ReportFilter) {
  assertValidRange(filter.from, filter.to);
  const { start, end } = egyptRange(filter.from, filter.to);
  const where: Prisma.OrderWhereInput = {
    shippingDate: { gte: start, lt: end },
  };
  if (filter.companyId) where.companyId = filter.companyId;
  else if (filter.companyName) where.companyName = filter.companyName;
  if (filter.sheetNumber) where.sheetNumber = filter.sheetNumber;
  const [orders, companies, couriers] = await Promise.all([
    prisma.order.findMany({ where, orderBy: { shippingDate: 'asc' } }),
    prisma.company.findMany(),
    prisma.courier.findMany(),
  ]);
  return {
    orders: orders as unknown as LoadedOrder[],
    companyById: new Map(companies.map(c => [c.id, c])),
    courierById: new Map(couriers.map(c => [c.id, c])),
  };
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

    const groups = new Map<string, { companyId: string | null; companyName: string; list: LoadedOrder[] }>();
    for (const o of orders) {
      const key = companyKeyOf(o);
      const g = groups.get(key) || { companyId: o.companyId, companyName: o.companyName, list: [] };
      g.list.push(o);
      groups.set(key, g);
    }

    const companies: CompanyReport[] = [];
    for (const g of groups.values()) {
      const items = g.list.map(o => ({ id: o.id, finance: financeOfOrder(o, companyById, courierById) }));
      const agg = aggregateCompanyFinance(g.companyId, g.companyName, items);
      const financeById = new Map(items.map(i => [i.id, i.finance]));
      companies.push({
        ...agg,
        orders: g.list.map(o => {
          const f = financeById.get(o.id)!;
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
            isReturned: f.isReturned,
            needsReview: f.needsReview,
          };
        }),
      });
    }
    companies.sort((a, b) => b.companyCommissionTotal - a.companyCommissionTotal);

    const sum = (f: (c: CompanyReport) => number): number =>
      round2(companies.reduce((s, c) => s + f(c), 0));
    return {
      kind: 'report',
      finalized: false,
      range: { from: filter.from, to: filter.to, timezone: 'Africa/Cairo' },
      companies,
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
