import type { OrderItem, CompanyItem, CourierItem } from '../types';
import { apiClient } from './apiClient';

export interface CourierShare {
  courierId: string | null;
  courierName: string;
  orderIds: string[];
  count: number;
  payout: number;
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
}

export interface CompanySettlementBlock {
  companyId: string | null;
  companyName: string;
  sheetNumbers: string[];
  orderIds: string[];
  orders?: SettlementOrderRow[];
  ordersCount: number;
  collectedTotal: number;
  companyCommissionTotal: number;
  courierPayoutsTotal: number;
  companyDue: number;
  officeNet: number;
  couriers: CourierShare[];
  closedRecord?: Record<string, unknown> | null;
  isFullyClosed: boolean;
}

export interface SettlementTotals {
  ordersCount: number;
  collectedTotal: number;
  companyCommissionTotal: number;
  courierPayoutsTotal: number;
  companyDue: number;
  officeNet: number;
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
  return {
    id: String(raw.id || ''),
    sheetNumber: String(raw.sheetNumber || ''),
    companyId: typeof raw.companyId === 'string' ? raw.companyId : null,
    companyName: String(raw.companyName || ''),
    orderIds: asStringArray(raw.orderIdsJson ?? raw.orderIds),
    ordersCount: asNumber(raw.ordersCount),
    collectedTotal: asNumber(raw.collectedTotal),
    companyCommissionTotal: asNumber(raw.companyCommissionTotal),
    courierPayoutsTotal: asNumber(raw.courierPayoutsTotal),
    companyDue: asNumber(raw.companyDue),
    officeNet: asNumber(raw.officeNet),
    couriers,
    closedBy: typeof raw.closedBy === 'string' ? raw.closedBy : undefined,
    closedAt: String(raw.closedAt || ''),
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
): Promise<{ records: SettlementRecord[]; settledOrderIds: string[] }> => {
  const res = await apiClient.request<{
    success: boolean;
    records: Record<string, unknown>[];
    settledOrderIds: string[];
  }>('/settlements/close', { method: 'POST', body: scope });
  return {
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
  return o.companyId || `name:${o.companyName}`;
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

export function isSettlementEligible(o: Pick<OrderItem, 'status' | 'settlementId'>): boolean {
  return o.status === 'OK' && !o.settlementId;
}

export function collectedOfOrder(o: Pick<OrderItem, 'subStatus' | 'collectedAmount' | 'codAmount'>): number {
  if (o.subStatus === 'FULL') return o.collectedAmount ?? o.codAmount;
  return o.collectedAmount ?? 0;
}

export function companyCommissionOfOrder(
  o: Pick<OrderItem, 'companyCommission' | 'companyId'>,
  companies: CompanyItem[]
): number {
  // nullish فقط — override صريح بصفر يبقى صفرا (مطابق لسلوك السيرفر)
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
