import { apiClient } from './apiClient';

export interface AccountingOrderRow {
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
  supplyId: string | null;
  supplyStatus: 'supplied' | 'open';
  isReturned: boolean;
  needsReview: boolean;
  snapshotUsed?: boolean;
  supplySnapshotUsed?: boolean;
}

export interface MissingDeliveryDate {
  count: number;
  truncated: boolean;
  orderIds: string[];
  orders: AccountingOrderRow[];
}

export interface AccountingCompany {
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
  couriers: Array<{
    courierId: string | null;
    courierName: string;
    orderIds: string[];
    count: number;
    crCount: number;
    payout: number;
    needsReview: boolean;
  }>;
  orders: AccountingOrderRow[];
}

export interface AccountingSummary {
  kind: 'report';
  finalized: false;
  range: { from: string; to: string; timezone: string; dateBasis?: 'deliveredAt' };
  companies: AccountingCompany[];
  missingDeliveryDate?: MissingDeliveryDate;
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
  rankings: Record<
    string,
    Array<{ companyId: string | null; companyName: string; value: number; rank: number }>
  >;
}

export interface ReportFilter {
  from: string;
  to: string;
  companyId?: string;
  companyName?: string;
  sheetNumber?: string;
}

export const serverAccountingSummary = async (filter: ReportFilter): Promise<AccountingSummary> => {
  const res = await apiClient.request<{ success: boolean } & AccountingSummary>('/accounting/summary', {
    method: 'POST',
    body: filter,
  });
  return res;
};

export const serverPerformanceSummary = async (filter: ReportFilter): Promise<PerformanceSummary> => {
  const res = await apiClient.request<{ success: boolean } & PerformanceSummary>('/performance/summary', {
    method: 'POST',
    body: filter,
  });
  return res;
};

// ---------- فلاتر التاريخ بتوقيت القاهرة (تُرسل YYYY-MM-DD ويُفسَّر على السيرفر) ----------

const cairoParts = (d: Date): { y: number; m: number; day: number } => {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const map = new Map(fmt.formatToParts(d).map(p => [p.type, p.value]));
  return { y: Number(map.get('year')), m: Number(map.get('month')), day: Number(map.get('day')) };
};

const fmtDay = (y: number, m: number, d: number): string =>
  `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

const shiftDays = (base: Date, delta: number): string => {
  const t = new Date(base.getTime() + delta * 24 * 60 * 60 * 1000);
  const p = cairoParts(t);
  return fmtDay(p.y, p.m, p.day);
};

const monthBounds = (base: Date, deltaMonths: number): { from: string; to: string } => {
  const p = cairoParts(base);
  let y = p.y;
  let m = p.m + deltaMonths;
  while (m < 1) {
    m += 12;
    y -= 1;
  }
  while (m > 12) {
    m -= 12;
    y += 1;
  }
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: fmtDay(y, m, 1), to: fmtDay(y, m, lastDay) };
};

export type DatePreset =
  'today' | 'yesterday' | 'last7' | 'last30' | 'month' | 'prevMonth' | 'year' | 'custom';

export const PRESET_LABELS: Record<Exclude<DatePreset, 'custom'>, string> = {
  today: 'اليوم',
  yesterday: 'أمس',
  last7: 'آخر 7 أيام',
  last30: 'آخر 30 يوم',
  month: 'الشهر الحالي',
  prevMonth: 'الشهر السابق',
  year: 'السنة الحالية',
};

export function resolvePreset(
  preset: DatePreset,
  customFrom = '',
  customTo = ''
): { from: string; to: string } {
  const now = new Date();
  const p = cairoParts(now);
  const today = fmtDay(p.y, p.m, p.day);
  switch (preset) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday': {
      const y = shiftDays(now, -1);
      return { from: y, to: y };
    }
    case 'last7':
      return { from: shiftDays(now, -6), to: today };
    case 'last30':
      return { from: shiftDays(now, -29), to: today };
    case 'month':
      return monthBounds(now, 0);
    case 'prevMonth':
      return monthBounds(now, -1);
    case 'year':
      return { from: `${p.y}-01-01`, to: `${p.y}-12-31` };
    case 'custom':
      return { from: customFrom, to: customTo };
  }
}
