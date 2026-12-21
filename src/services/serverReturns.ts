import { apiClient } from './apiClient';

export type ReturnReason =
  'FOLLOW_OVER_3_DAYS' | 'SHIPPING_ONLY' | 'PARTIAL' | 'EXCHANGE' | 'CR' | 'CANCEL_SHIPMENT';

export type ReturnStatus = 'Pending' | 'Returned' | 'Cancelled';

export interface ReturnTransactionRecord {
  id: string;
  orderId: string;
  companyId: string | null;
  companyName: string;
  sheetNumber: string | null;
  courierId: string | null;
  courierName: string | null;
  reason: ReturnReason;
  status: ReturnStatus;
  selectedAt: string;
  createdAt: string;
  returnedAt?: string | null;
  cancelledAt?: string | null;
  createdBy?: string | null;
  returnedBy?: string | null;
  cancelledBy?: string | null;
  notes?: string | null;
}

export interface ReturnEligibleOrder {
  id: string;
  waybill: string;
  customerName: string;
  phone: string;
  companyId: string | null;
  companyName: string;
  courierName: string | null;
  sheetNumber: string | null;
  status: string;
  subStatus: string | null;
  codAmount: number;
  collectedAmount: number | null;
}

export interface ReturnEligibleEntry {
  order: ReturnEligibleOrder;
  reasons: ReturnReason[];
  followOverdue: boolean;
  hasActiveReturn: boolean;
}

// نتيجة التنفيذ الجماعي: نجاح جزئي مسموح — الفاشل يبقى في الانتظار لإعادة المحاولة
export interface BatchCompleteResult {
  succeeded: string[];
  failed: Array<{ id: string; error: string }>;
}

export const serverFetchReturnEligible = async (filter?: {
  companyId?: string;
  sheetNumber?: string;
}): Promise<ReturnEligibleEntry[]> => {
  const params = new URLSearchParams();
  if (filter?.companyId) params.set('companyId', filter.companyId);
  if (filter?.sheetNumber) params.set('sheetNumber', filter.sheetNumber);
  const qs = params.toString();
  const res = await apiClient.request<{ success: boolean; data: ReturnEligibleEntry[] }>(
    `/returns/eligible${qs ? '?' + qs : ''}`
  );
  return res.data || [];
};

export const serverCreateReturns = async (
  orderIds: string[],
  reason: ReturnReason,
  notes?: string
): Promise<ReturnTransactionRecord[]> => {
  const res = await apiClient.request<{ success: boolean; data: ReturnTransactionRecord[] }>('/returns', {
    method: 'POST',
    body: { orderIds, reason, notes },
  });
  return res.data || [];
};

export const serverCompleteReturn = async (id: string): Promise<ReturnTransactionRecord> => {
  const res = await apiClient.request<{ success: boolean; data: ReturnTransactionRecord }>(
    `/returns/${id}/complete`,
    { method: 'POST' }
  );
  return res.data;
};

export const serverCancelReturn = async (id: string): Promise<ReturnTransactionRecord> => {
  const res = await apiClient.request<{ success: boolean; data: ReturnTransactionRecord }>(
    `/returns/${id}/cancel`,
    { method: 'POST' }
  );
  return res.data;
};

export const serverListReturns = async (filter?: {
  status?: string;
  companyId?: string;
  orderId?: string;
}): Promise<ReturnTransactionRecord[]> => {
  const params = new URLSearchParams();
  if (filter?.status) params.set('status', filter.status);
  if (filter?.companyId) params.set('companyId', filter.companyId);
  if (filter?.orderId) params.set('orderId', filter.orderId);
  const qs = params.toString();
  const res = await apiClient.request<{ success: boolean; data: ReturnTransactionRecord[] }>(
    `/returns${qs ? '?' + qs : ''}`
  );
  return res.data || [];
};
