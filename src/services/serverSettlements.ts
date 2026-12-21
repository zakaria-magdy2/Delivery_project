import type { OrderItem, CompanyItem, CourierItem } from '../types';
import { apiClient } from './apiClient';
import {
  computeOrderFinance as centralComputeOrderFinance,
  aggregateCompanyFinance as centralAggregate,
  groupOrdersByCompany as centralGroup,
  companyKeyOf as centralCompanyKey,
} from './finance';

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
  attributedCourierName: string;
  inclusionReason: string;
  isSettled: boolean;
  needsReview: boolean;
}

export interface CompanySettlementBlock {
  companyId: string | null;
  companyName: string;
  sheetNumbers: string[];
  orderIds: string[];
  orders?: SettlementOrderRow[];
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

export interface SettlementTotals {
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
}

export interface SettlementPreview {
  companies: CompanySettlementBlock[];
  totals: SettlementTotals;
}

export interface SettlementRecord {
  id: string;
  sheetNumber: string;
  companyId: string | null;
  companyName: string;
  orderIds: string[];
  ordersCount: number;
  collectedTotal: number;
  companyCommissionTotal: number;
  courierPayoutsTotal: number;
  companyDue: number;
  officeNet: number;
  couriers: CourierShare[];
  closedBy?: string;
  closedAt: string;
  /** نسخة القواعد: 'v2' نهائية — غيابها يعني سجل legacy (v1) محفوظ كما هو */
  rulesVersion?: string | null;
  /** لقطة مالية كل أوردر وقت التقفيل (للسجلات الجديدة فقط) */
  ordersSnapshot?: SettlementOrderRow[];
}

export interface SheetCloseResult {
  sheetNumber: string;
  records: SettlementRecord[];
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
  records: SettlementRecord[];
  settledOrderIds: string[];
}

export interface SettlementScope {
  sheetNumber?: string;
  sheetNumbers?: string[];
  companyId?: string;
  companyName?: string;
}

function parseRecord(raw: Record<string, unknown>): SettlementRecord {
  const asStringArray = (v: unknown): string[] => {
    if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string');
    if (typeof v === 'string') {
      try {
        const parsed: unknown = JSON.parse(v);
        if (Array.isArray(parsed)) return parsed.filter((x): x is string => typeof x === 'string');
      } catch {
        return [];
      }
    }
    return [];
  };
  const asNumber = (v: unknown): number => (typeof v === 'number' ? v : Number(v) || 0);
  let couriers: CourierShare[] = [];
  if (Array.isArray(raw.couriers)) {
    couriers = (raw.couriers as unknown[]).filter((c): c is CourierShare => !!c && typeof c === 'object');
  } else if (typeof raw.couriersJson === 'string') {
    try {
      const parsed: unknown = JSON.parse(raw.couriersJson);
      if (Array.isArray(parsed)) {
        couriers = (parsed as unknown[]).filter((c): c is CourierShare => !!c && typeof c === 'object');
      }
    } catch {
      couriers = [];
    }
  }
  let ordersSnapshot: SettlementOrderRow[] | undefined;
  const rawSnapshot = raw.ordersSnapshot ?? raw.ordersJson;
  if (Array.isArray(rawSnapshot)) {
    ordersSnapshot = (rawSnapshot as unknown[]).filter(
      (r): r is SettlementOrderRow =>
        !!r && typeof r === 'object' && typeof (r as { id?: unknown }).id === 'string'
    );
  } else if (typeof rawSnapshot === 'string') {
    try {
      const parsed: unknown = JSON.parse(rawSnapshot);
      if (Array.isArray(parsed)) {
        ordersSnapshot = (parsed as unknown[]).filter(
          (r): r is SettlementOrderRow =>
            !!r && typeof r === 'object' && typeof (r as { id?: unknown }).id === 'string'
        );
      }
    } catch {
      ordersSnapshot = undefined;
    }
  }
  return {
    id: String(raw.id || ''),
    sheetNumber: String(raw.sheetNumber || ''),
    companyId: typeof raw.companyId === 'string' ? raw.companyId : null,
    companyName: String(raw.companyName || ''),
    orderIds: asStringArray(raw.orderIdsJson ?? raw.orderIds),
    ordersSnapshot,
    ordersCount: asNumber(raw.ordersCount),
    collectedTotal: asNumber(raw.collectedTotal),
    companyCommissionTotal: asNumber(raw.companyCommissionTotal),
    courierPayoutsTotal: asNumber(raw.courierPayoutsTotal),
    companyDue: asNumber(raw.companyDue),
    officeNet: asNumber(raw.officeNet),
    couriers,
    closedBy: typeof raw.closedBy === 'string' ? raw.closedBy : undefined,
    closedAt: String(raw.closedAt || ''),
    rulesVersion: typeof raw.rulesVersion === 'string' ? raw.rulesVersion : null,
  };
}

export const serverPreviewSettlement = async (scope: SettlementScope): Promise<SettlementPreview> => {
  const res = await apiClient.request<{
    success: boolean;
    companies: CompanySettlementBlock[];
    totals: SettlementTotals;
  }>('/settlements/preview', { method: 'POST', body: scope });
  return { companies: res.companies || [], totals: res.totals };
};

export const serverCloseSettlement = async (
  scope: Required<Pick<SettlementScope, 'sheetNumbers'>> & Pick<SettlementScope, 'companyId' | 'companyName'>
): Promise<SettlementCloseResult> => {
  const res = await apiClient.request<{
    success: boolean;
    records: Record<string, unknown>[];
    settledOrderIds: string[];
    results?: Array<{ sheetNumber: string; records: Record<string, unknown>[]; settledOrderIds: string[] }>;
    errors?: Array<{ sheetNumber: string; error: string; code: string }>;
  }>('/settlements/close', { method: 'POST', body: scope });
  return {
    results: (res.results || []).map(r => ({
      sheetNumber: String(r.sheetNumber || ''),
      records: (r.records || []).map(parseRecord),
      settledOrderIds: Array.isArray(r.settledOrderIds)
        ? r.settledOrderIds.filter((x): x is string => typeof x === 'string')
        : [],
    })),
    errors: Array.isArray(res.errors) ? res.errors : [],
    records: (res.records || []).map(parseRecord),
    settledOrderIds: res.settledOrderIds || [],
  };
};

export const serverListSettlements = async (filter?: {
  sheetNumber?: string;
  companyId?: string;
}): Promise<SettlementRecord[]> => {
  const params = new URLSearchParams();
  if (filter?.sheetNumber) params.set('sheetNumber', filter.sheetNumber);
  if (filter?.companyId) params.set('companyId', filter.companyId);
  const qs = params.toString();
  const res = await apiClient.request<{ success: boolean; data: Record<string, unknown>[] }>(
    `/settlements${qs ? '?' + qs : ''}`
  );
  return (res.data || []).map(parseRecord);
};

export function companyKeyOf(o: Pick<OrderItem, 'companyId' | 'companyName'>): string {
  return centralCompanyKey(o);
}

export function groupOrdersByCompany<T extends Pick<OrderItem, 'companyId' | 'companyName'>>(
  orders: T[]
): Map<string, { companyId: string | null; companyName: string; list: T[] }> {
  return centralGroup(orders);
}

/** مؤهل للتسوية: نتيجة مالية (OK بكل أنواعه + CR) ولم يُقفل من قبل. */
export function isSettlementEligible(o: Pick<OrderItem, 'status' | 'settlementId' | 'supplyId'>): boolean {
  return (o.status === 'OK' || o.status === 'CR') && !o.settlementId && !o.supplyId;
}

export function collectedOfOrder(o: Pick<OrderItem, 'subStatus' | 'collectedAmount' | 'codAmount'>): number {
  if (o.subStatus === 'FULL') return o.collectedAmount ?? o.codAmount;
  return o.collectedAmount ?? 0;
}

export function companyCommissionOfOrder(
  o: Pick<OrderItem, 'companyCommission' | 'companyId'>,
  companies: CompanyItem[]
): number {
  // nullish فقط — override صريح بصفر يبقى صفرا (مطابق للمركزية والسيرفر)
  if (o.companyCommission !== null && o.companyCommission !== undefined) {
    return Number(o.companyCommission);
  }
  return companies.find(c => c.id === o.companyId)?.commission ?? 0;
}

export function courierPayoutOfOrder(
  o: Pick<OrderItem, 'courierCommission' | 'courierId'>,
  couriers: CourierItem[]
): number {
  return o.courierCommission ?? couriers.find(c => c.id === o.courierId)?.commission ?? 0;
}

/** مالية الأوردر عبر المركزية — الواجهة الوحيدة المعتمدة للحساب محليا. */
export function computeOrderFinance(o: OrderItem, companies: CompanyItem[], couriers: CourierItem[]) {
  return centralComputeOrderFinance(o, companies, couriers);
}

export function aggregateCompanyFinance(
  companyId: string | null,
  companyName: string,
  items: Array<{ id: string; finance: ReturnType<typeof centralComputeOrderFinance> }>
) {
  return centralAggregate(companyId, companyName, items);
}
