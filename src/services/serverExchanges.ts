import { apiClient } from './apiClient';

export type ExchangeReturnStatus = 'Pending' | 'Returned' | 'Cancelled';

export type ExchangeReturnKind = 'PARTIAL_REMAINDER' | 'EXCHANGE_ITEM';

export interface ExchangeReturnRecord {
  id: string;
  originalOrderId: string;
  rBillNumber: string;
  kind: ExchangeReturnKind;
  originalAmount: number;
  cashCollected: number;
  returnAmount: number;
  replacementPrice: number | null;
  status: ExchangeReturnStatus;
  createdAt: string;
  returnedAt: string | null;
  cancelledAt: string | null;
  createdBy: string | null;
  returnedBy: string | null;
  cancelledBy: string | null;
  notes: string | null;
  originalOrder?: Record<string, unknown>;
}

export interface ExchangeLookupResult {
  kind: 'ORDER' | 'EXCHANGE_RETURN';
  order: Record<string, unknown>;
  exchangeReturn: ExchangeReturnRecord | null;
}

export const serverCreateExchange = async (input: {
  originalOrderId?: string;
  waybill?: string;
  kind: ExchangeReturnKind;
  cashCollected?: number;
  returnAmount: number;
  replacementPrice?: number;
  notes?: string;
}): Promise<ExchangeReturnRecord> => {
  const res = await apiClient.request<{ success: boolean; data: ExchangeReturnRecord }>(
    '/exchanges',
    { method: 'POST', body: input }
  );
  return res.data;
};

export const serverResolveExchange = async (
  id: string,
  to: 'Returned' | 'Cancelled',
  note?: string
): Promise<ExchangeReturnRecord> => {
  const res = await apiClient.request<{ success: boolean; data: ExchangeReturnRecord }>(
    `/exchanges/${encodeURIComponent(id)}/resolve`,
    { method: 'POST', body: { to, note } }
  );
  return res.data;
};

export const serverGetExchange = async (id: string): Promise<ExchangeReturnRecord> => {
  const res = await apiClient.request<{ success: boolean; data: ExchangeReturnRecord }>(
    `/exchanges/${encodeURIComponent(id)}`,
    { method: 'GET' }
  );
  return res.data;
};

export const serverLookupBill = async (bill: string): Promise<ExchangeLookupResult> => {
  const qs = new URLSearchParams({ bill });
  return apiClient.request<ExchangeLookupResult>(`/exchanges/lookup?${qs.toString()}`, { method: 'GET' });
};

export const serverListExchanges = async (filter?: {
  status?: ExchangeReturnStatus;
}): Promise<ExchangeReturnRecord[]> => {
  const qs = new URLSearchParams();
  if (filter?.status) qs.set('status', filter.status);
  const res = await apiClient.request<{ success: boolean; data: ExchangeReturnRecord[] }>(
    `/exchanges${qs.toString() ? '?' + qs.toString() : ''}`,
    { method: 'GET' }
  );
  return res.data || [];
};
