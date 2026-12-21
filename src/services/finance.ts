/**
 * finance.ts — مرآة الواجهة للقواعد المالية الموحدة.
 *
 * المصدر Authoritative هو `server/src/services/finance.ts` — هذا الملف يطبق
 * نفس القواعد حرفيا للوضع المحلي وللعرض، وأي اختلاف بينهما يعتبر خطأً
 * يكشفه اختبار التكافؤ (parity test).
 *
 * القواعد: عمولات ثابتة لكل أوردر مؤهل — FULL/SHIPPING_ONLY/PARTIAL/EXCHANGE/CR
 * مولدة للعمولات — CANCELLED صفر — المحصل فعلي فقط — لا clamp للسالب.
 */
import type { OrderItem, CompanyItem, CourierItem } from '../types';

export type OutcomeKind =
  | 'FULL'
  | 'SHIPPING_ONLY'
  | 'PARTIAL'
  | 'EXCHANGE'
  | 'CR'
  | 'CANCELLED'
  | 'DELIVERED_UNSPECIFIED'
  | 'NON_FINANCIAL';

export type AttributionSource = 'recorded' | 'current' | 'none';

export interface OrderFinance {
  outcome: OutcomeKind;
  commissionable: boolean;
  collected: number;
  companyCommission: number;
  courierCommission: number;
  attributedCourierId: string | null;
  attributedCourierName: string;
  attributionSource: AttributionSource;
  companyDue: number;
  isSettled: boolean;
  /** true إذا كان الأوردر ضمن توريد شركة مسجل (supplyId) — منفصل عن isSettled. */
  isSupplied: boolean;
  isReturned: boolean;
  needsReview: boolean;
  inclusionReason: string;
}

export interface CourierFinanceShare {
  courierId: string | null;
  courierName: string;
  orderIds: string[];
  count: number;
  crCount: number;
  payout: number;
  needsReview: boolean;
}

export interface CompanyFinanceTotals {
  companyId: string | null;
  companyName: string;
  ordersCount: number;
  fullCount: number;
  shippingOnlyCount: number;
  partialCount: number;
  exchangeCount: number;
  crCount: number;
  cancelledCount: number;
  unspecifiedCount: number;
  nonFinancialCount: number;
  commissionableCount: number;
  collectedTotal: number;
  companyCommissionTotal: number;
  courierPayoutsTotal: number;
  companyDue: number;
  officeNet: number;
  reviewCount: number;
  orderIds: string[];
  couriers: CourierFinanceShare[];
}

export function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function classifyOutcome(o: {
  status: string;
  subStatus?: string | null;
  previousStatus?: string | null;
}): OutcomeKind {
  const sub = o.subStatus ?? null;
  const fromSub = (s: string | null): OutcomeKind => {
    if (s === 'FULL') return 'FULL';
    if (s === 'SHIPPING_ONLY') return 'SHIPPING_ONLY';
    if (s === 'PARTIAL') return 'PARTIAL';
    if (s === 'EXCHANGE') return 'EXCHANGE';
    return 'DELIVERED_UNSPECIFIED';
  };
  switch (o.status) {
    case 'OK':
      return fromSub(sub);
    case 'CR':
      return 'CR';
    case 'CANCELLED':
      return 'CANCELLED';
    case 'COLLECTED':
      return fromSub(sub);
    case 'RETURNED_TO_SENDER':
      if (o.previousStatus === 'CR') return 'CR';
      if (o.previousStatus === 'CANCELLED') return 'CANCELLED';
      if (o.previousStatus === 'OK' || o.previousStatus === 'COLLECTED') return fromSub(sub);
      return 'NON_FINANCIAL';
    default:
      return 'NON_FINANCIAL';
  }
}

function resolveCompanyCommission(o: OrderItem, companies: CompanyItem[]): number {
  if (o.companyCommission !== null && o.companyCommission !== undefined) {
    return Number(o.companyCommission);
  }
  return companies.find(c => c.id === o.companyId)?.commission ?? 0;
}

function resolveCourierCommission(
  attributedId: string | null,
  o: OrderItem,
  couriers: CourierItem[]
): number {
  if (o.courierCommission !== null && o.courierCommission !== undefined) {
    return Number(o.courierCommission);
  }
  if (!attributedId) return 0;
  return couriers.find(c => c.id === attributedId)?.commission ?? 0;
}

function collectedOf(o: OrderItem, outcome: OutcomeKind): number {
  // FULL بمبلغ مفقود: يُحتسب صفرا (لا يُعَدّ مال لم يُحصَّل) — والمراجعة تُفرض أدناه.
  if (outcome === 'FULL') return o.collectedAmount ?? 0;
  if (outcome === 'DELIVERED_UNSPECIFIED') return o.collectedAmount ?? 0;
  // EXCHANGE: المبلغ البديل الصريح أولا (قد يكون صفرا أو سالبا)؛ عند غيابه
  // يُستخدم سعر الأوردر الأصلي (COD) — قاعدة معتمدة، وتُحتسب مرة واحدة.
  if (outcome === 'EXCHANGE') return o.collectedAmount ?? o.codAmount;
  return o.collectedAmount ?? 0;
}

export function computeOrderFinance(
  o: OrderItem,
  companies: CompanyItem[],
  couriers: CourierItem[]
): OrderFinance {
  const outcome = classifyOutcome(o);
  const isSettled = !!o.settlementId;
  const isSupplied = !!o.supplyId;
  const isReturned = o.status === 'RETURNED_TO_SENDER';
  const commissionable =
    outcome === 'FULL' ||
    outcome === 'SHIPPING_ONLY' ||
    outcome === 'PARTIAL' ||
    outcome === 'EXCHANGE' ||
    outcome === 'CR' ||
    outcome === 'DELIVERED_UNSPECIFIED';

  const collected = round2(commissionable ? collectedOf(o, outcome) : 0);
  const attributedCourierId = commissionable ? o.deliveredByCourierId || o.courierId || null : null;
  const attributedCourierName = commissionable
    ? o.deliveredByCourierName || o.courierName || 'بدون مندوب'
    : 'بدون مندوب';
  const attributionSource: AttributionSource = !commissionable
    ? 'none'
    : o.deliveredByCourierId || o.deliveredByCourierName
      ? 'recorded'
      : o.courierId || o.courierName
        ? 'current'
        : 'none';
  const companyCommission = round2(commissionable ? resolveCompanyCommission(o, companies) : 0);
  const courierCommission = round2(
    commissionable ? resolveCourierCommission(attributedCourierId, o, couriers) : 0
  );

  const fullMissingCollection =
    outcome === 'FULL' && (o.collectedAmount === null || o.collectedAmount === undefined);
  const needsReview =
    outcome === 'DELIVERED_UNSPECIFIED' ||
    fullMissingCollection ||
    (commissionable && attributionSource === 'none');

  let inclusionReason: string;
  if (!commissionable) {
    inclusionReason =
      outcome === 'CANCELLED'
        ? 'ملغي قبل التسليم — غير مولد للعمولات'
        : outcome === 'NON_FINANCIAL'
          ? 'حالة غير مالية — خارج الحسابات حتى التسليم'
          : 'غير مولد للعمولات';
  } else if (outcome === 'CR') {
    inclusionReason = `مرفوض (CR) — عمولة شركة ${companyCommission} ومندوب ${courierCommission} على محصل ${collected}`;
  } else if (outcome === 'DELIVERED_UNSPECIFIED') {
    inclusionReason = 'مسلم بدون نوع محدد (بيانات قديمة) — محسوب استمراريةً وبحاجة مراجعة';
  } else if (fullMissingCollection) {
    inclusionReason = `FULL بمبلغ تحصيل مفقود — يُحتسب صفرا مؤقتا ويتطلب تصحيحا (COD المرجعي ${o.codAmount})`;
  } else {
    inclusionReason = `${outcome} — عمولة شركة ${companyCommission} ومندوب ${courierCommission} على محصل ${collected}`;
  }

  return {
    outcome,
    commissionable,
    collected,
    companyCommission,
    courierCommission,
    attributedCourierId,
    attributedCourierName,
    attributionSource,
    companyDue: round2(collected - companyCommission),
    isSettled,
    isSupplied,
    isReturned,
    needsReview,
    inclusionReason,
  };
}

export function emptyCompanyTotals(companyId: string | null, companyName: string): CompanyFinanceTotals {
  return {
    companyId,
    companyName,
    ordersCount: 0,
    fullCount: 0,
    shippingOnlyCount: 0,
    partialCount: 0,
    exchangeCount: 0,
    crCount: 0,
    cancelledCount: 0,
    unspecifiedCount: 0,
    nonFinancialCount: 0,
    commissionableCount: 0,
    collectedTotal: 0,
    companyCommissionTotal: 0,
    courierPayoutsTotal: 0,
    companyDue: 0,
    officeNet: 0,
    reviewCount: 0,
    orderIds: [],
    couriers: [],
  };
}

export function aggregateCompanyFinance(
  companyId: string | null,
  companyName: string,
  items: Array<{ id: string; finance: OrderFinance }>
): CompanyFinanceTotals {
  const t = emptyCompanyTotals(companyId, companyName);
  const courierMap = new Map<string, CourierFinanceShare>();

  for (const { id, finance: f } of items) {
    t.orderIds.push(id);
    t.ordersCount += 1;
    if (f.outcome === 'FULL') t.fullCount += 1;
    else if (f.outcome === 'SHIPPING_ONLY') t.shippingOnlyCount += 1;
    else if (f.outcome === 'PARTIAL') t.partialCount += 1;
    else if (f.outcome === 'EXCHANGE') t.exchangeCount += 1;
    else if (f.outcome === 'CR') t.crCount += 1;
    else if (f.outcome === 'CANCELLED') t.cancelledCount += 1;
    else if (f.outcome === 'DELIVERED_UNSPECIFIED') t.unspecifiedCount += 1;
    else t.nonFinancialCount += 1;

    if (f.needsReview) t.reviewCount += 1;
    if (!f.commissionable) continue;

    t.commissionableCount += 1;
    t.collectedTotal = round2(t.collectedTotal + f.collected);
    t.companyCommissionTotal = round2(t.companyCommissionTotal + f.companyCommission);
    t.courierPayoutsTotal = round2(t.courierPayoutsTotal + f.courierCommission);

    const key = f.attributedCourierId || `name:${f.attributedCourierName}`;
    const entry = courierMap.get(key) || {
      courierId: f.attributedCourierId,
      courierName: f.attributedCourierName,
      orderIds: [] as string[],
      count: 0,
      crCount: 0,
      payout: 0,
      needsReview: false,
    };
    entry.orderIds.push(id);
    entry.count += 1;
    if (f.outcome === 'CR') entry.crCount += 1;
    entry.payout = round2(entry.payout + f.courierCommission);
    if (f.attributionSource === 'none') entry.needsReview = true;
    courierMap.set(key, entry);
  }

  t.companyDue = round2(t.collectedTotal - t.companyCommissionTotal);
  t.officeNet = round2(t.companyCommissionTotal - t.courierPayoutsTotal);
  t.couriers = [...courierMap.values()].sort((a, b) => b.payout - a.payout);
  return t;
}

export function companyKeyOf(o: Pick<OrderItem, 'companyId' | 'companyName'>): string {
  return o.companyId || `name:${o.companyName}`;
}

// ---------- الأداء: نفس تعريفات السيرفر حرفيا (مقامات موثقة) ----------

export interface PerfOrderInput {
  id: string;
  outcome: OutcomeKind | string;
  sheetNumber?: string | null;
  settlementId?: string | null;
}

export interface PerfCompanyInput extends CompanyFinanceTotals {
  orders: PerfOrderInput[];
}

export interface PerfCourier {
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

export interface PerfCompany {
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
  couriers: PerfCourier[];
  orderIds: string[];
}

export interface PerfRankingEntry {
  companyId: string | null;
  companyName: string;
  value: number;
  rank: number;
}

const rankBy = (companies: PerfCompany[], pick: (c: PerfCompany) => number): PerfRankingEntry[] => {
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

/**
 * مقامات موثقة (مطابقة للسيرفر):
 * eligible = FULL+SHIPPING_ONLY+PARTIAL+EXCHANGE+CR
 * successRate = الناجحة الأربعة ÷ eligible (CR ليست نجاحا)
 * crRate = CR ÷ eligible — cancelRate = CANCELLED ÷ إجمالي الأوردرات
 * المقام الصفري = null (يُعرض «—») — لا NaN أبدا.
 */
export function buildPerformance(companies: PerfCompanyInput[]): {
  companies: PerfCompany[];
  rankings: Record<string, PerfRankingEntry[]>;
} {
  const perf: PerfCompany[] = companies.map(c => {
    const eligible = c.fullCount + c.shippingOnlyCount + c.partialCount + c.exchangeCount + c.crCount;
    const success = c.fullCount + c.shippingOnlyCount + c.partialCount + c.exchangeCount;
    const orderById = new Map(c.orders.map(o => [o.id, o]));
    const couriers: PerfCourier[] = c.couriers.map(s => {
      const mine = s.orderIds.map(id => orderById.get(id)).filter((o): o is PerfOrderInput => !!o);
      return {
        courierId: s.courierId,
        courierName: s.courierName,
        eligibleOrders: s.count,
        fullCount: mine.filter(o => o.outcome === 'FULL').length,
        shippingOnlyCount: mine.filter(o => o.outcome === 'SHIPPING_ONLY').length,
        partialCount: mine.filter(o => o.outcome === 'PARTIAL').length,
        exchangeCount: mine.filter(o => o.outcome === 'EXCHANGE').length,
        crCount: s.crCount,
        earnedTotal: s.payout,
        paidTotal: 0,
        owedTotal: s.payout,
        sheetNumbers: [...new Set(mine.map(o => o.sheetNumber).filter(Boolean))] as string[],
        settlementIds: [...new Set(mine.map(o => o.settlementId).filter(Boolean))] as string[],
      };
    });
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
      couriers: couriers.sort((a, b) => b.earnedTotal - a.earnedTotal),
      orderIds: c.orderIds,
    };
  });

  return {
    companies: perf,
    rankings: {
      successfulDeliveries: rankBy(
        perf,
        c => c.fullCount + c.shippingOnlyCount + c.partialCount + c.exchangeCount
      ),
      orderVolume: rankBy(perf, c => c.totalOrders),
      collected: rankBy(perf, c => c.collectedTotal),
      companyCommission: rankBy(perf, c => c.companyCommissionTotal),
      officeNet: rankBy(perf, c => c.officeNet),
      crRate: rankBy(perf, c => c.crRate ?? -1),
      cancelRate: rankBy(perf, c => c.cancelRate ?? -1),
    },
  };
}

export function groupOrdersByCompany<T extends Pick<OrderItem, 'companyId' | 'companyName'>>(
  orders: T[]
): Map<string, { companyId: string | null; companyName: string; list: T[] }> {
  const map = new Map<string, { companyId: string | null; companyName: string; list: T[] }>();
  for (const o of orders) {
    const key = companyKeyOf(o);
    const g = map.get(key) || { companyId: o.companyId || null, companyName: o.companyName, list: [] as T[] };
    g.list.push(o);
    map.set(key, g);
  }
  return map;
}
