import { apiClient } from './apiClient';
import type { LocalSupplyOrderLine, LocalSupplyTotals } from './companySupplyCalc';

export type SupplyOrderLine = LocalSupplyOrderLine;
export type SupplyTotals = LocalSupplyTotals;

export interface SupplyEligibleResult {
  companyId: string | null;
  companyName: string;
  orders: SupplyOrderLine[];
  totals: SupplyTotals;
}

export interface SupplyPreviewResult {
  companyId: string | null;
  companyName: string;
  orders: SupplyOrderLine[];
  totals: SupplyTotals;
}

export interface SupplyCreateResult {
  supply: Record<string, unknown>;
  suppliedOrderIds: string[];
}

export const serverEligibleSupplyOrders = async (filter: {
  companyId?: string;
  companyName?: string;
}): Promise<SupplyEligibleResult> => {
  return apiClient.request<SupplyEligibleResult>('/company-supplies/eligible', {
    method: 'POST',
    body: filter,
  });
};

export const serverPreviewSupply = async (orderIds: string[]): Promise<SupplyPreviewResult> => {
  return apiClient.request<SupplyPreviewResult>('/company-supplies/preview', {
    method: 'POST',
    body: { orderIds },
  });
};

export const serverCreateSupply = async (input: {
  orderIds: string[];
  amountReceived?: number;
  discrepancyReason?: string;
  supplyDate?: string;
  notes?: string;
  closureId?: string;
}): Promise<SupplyCreateResult> => {
  return apiClient.request<SupplyCreateResult>('/company-supplies', {
    method: 'POST',
    body: input,
  });
};

export const serverGetSupply = async (id: string): Promise<Record<string, unknown>> => {
  const res = await apiClient.request<{ success: boolean; data: Record<string, unknown> }>(
    `/company-supplies/${encodeURIComponent(id)}`,
    { method: 'GET' }
  );
  return res.data;
};

export const serverListSupplies = async (filter?: {
  companyId?: string;
  companyName?: string;
  status?: string;
  from?: string;
  to?: string;
}): Promise<Record<string, unknown>[]> => {
  const qs = new URLSearchParams();
  if (filter?.companyId) qs.set('companyId', filter.companyId);
  if (filter?.companyName) qs.set('companyName', filter.companyName);
  if (filter?.status) qs.set('status', filter.status);
  if (filter?.from) qs.set('from', filter.from);
  if (filter?.to) qs.set('to', filter.to);
  const res = await apiClient.request<{ success: boolean; data: Record<string, unknown>[] }>(
    `/company-supplies${qs.toString() ? '?' + qs.toString() : ''}`,
    { method: 'GET' }
  );
  return res.data;
};

export const serverVoidSupply = async (id: string, reason: string): Promise<Record<string, unknown>> => {
  const res = await apiClient.request<{ success: boolean; data: Record<string, unknown> }>(
    `/company-supplies/${encodeURIComponent(id)}/void`,
    { method: 'POST', body: { reason } }
  );
  return res.data;
};
