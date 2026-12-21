import { apiClient } from './apiClient';
import type {
  LocalClosureLine,
  LocalClosureTotals,
  LocalClosureBalance,
  LocalClosureSheetGroup,
  LocalClosureExcluded,
} from './companyClosureCalc';

export type ClosureOrderLine = LocalClosureLine;
export type ClosureTotals = LocalClosureTotals;
export type ClosureBalance = LocalClosureBalance;
export type ClosureSheetGroup = LocalClosureSheetGroup;
export type ClosureExcluded = LocalClosureExcluded;

export interface ClosureEligibleResult {
  companyId: string | null;
  companyName: string;
  orders: ClosureOrderLine[];
  totals: ClosureTotals;
  sheetGroups: ClosureSheetGroup[];
  excluded: ClosureExcluded[];
}

export interface StatementEventView {
  seq: number;
  date: string;
  kind: 'closure' | 'payment' | 'supply' | 'void_closure' | 'void_payment';
  refId: string;
  label: string;
  amount: number;
  direction: string | null;
  running: number;
  actor: string | null;
  reason: string | null;
  reference: string | null;
  detail: Record<string, unknown>;
}

export interface ClosureStatementView {
  companyId: string | null;
  companyName: string;
  opening: { balance: number; note: string };
  orderingNote: string;
  events: StatementEventView[];
  closing: { balance: number; openCount: number; voidCount: number };
  totals: {
    openCount: number;
    voidCount: number;
    owedToCompany: number;
    owedByCompany: number;
    paidToCompany: number;
    receivedFromCompany: number;
    suppliedViaOrders: number;
    remainingToCompany: number;
    remainingFromCompany: number;
    commissionTotal: number;
    courierTotal: number;
    officeNetTotal: number;
  };
}

export interface ClosureCreateResult {
  closure: Record<string, unknown>;
  closedOrderIds: string[];
}

export interface PaymentCreateResult {
  payment: Record<string, unknown>;
  balance: ClosureBalance;
}

export const serverEligibleClosureOrders = async (filter: {
  companyId?: string;
  companyName?: string;
  from?: string;
  to?: string;
}): Promise<ClosureEligibleResult> => {
  return apiClient.request<ClosureEligibleResult>('/company-closures/eligible', {
    method: 'POST',
    body: filter,
  });
};

export const serverPreviewClosure = async (input: {
  orderIds: string[];
  from?: string;
  to?: string;
}): Promise<ClosureEligibleResult> => {
  return apiClient.request<ClosureEligibleResult>('/company-closures/preview', {
    method: 'POST',
    body: input,
  });
};

export const serverCreateClosure = async (input: {
  orderIds: string[];
  from?: string;
  to?: string;
  notes?: string;
}): Promise<ClosureCreateResult> => {
  return apiClient.request<ClosureCreateResult>('/company-closures', {
    method: 'POST',
    body: input,
  });
};

export const serverGetClosure = async (id: string): Promise<Record<string, unknown>> => {
  const res = await apiClient.request<{ success: boolean; data: Record<string, unknown> }>(
    `/company-closures/${encodeURIComponent(id)}`,
    { method: 'GET' }
  );
  return res.data;
};

export const serverListClosures = async (filter?: {
  companyId?: string;
  companyName?: string;
  status?: string;
}): Promise<Record<string, unknown>[]> => {
  const qs = new URLSearchParams();
  if (filter?.companyId) qs.set('companyId', filter.companyId);
  if (filter?.companyName) qs.set('companyName', filter.companyName);
  if (filter?.status) qs.set('status', filter.status);
  const res = await apiClient.request<{ success: boolean; data: Record<string, unknown>[] }>(
    `/company-closures${qs.toString() ? '?' + qs.toString() : ''}`,
    { method: 'GET' }
  );
  return res.data;
};

export const serverClosureAccount = async (filter: {
  companyId?: string;
  companyName?: string;
}): Promise<{
  closures: Array<Record<string, unknown>>;
  totals: {
    openCount: number;
    voidCount: number;
    owedToCompany: number;
    owedByCompany: number;
    paidToCompany: number;
    receivedFromCompany: number;
    suppliedViaOrders: number;
    remainingToCompany: number;
    remainingFromCompany: number;
    commissionTotal: number;
    courierTotal: number;
    officeNetTotal: number;
  };
}> => {
  return apiClient.request('/company-closures/account', { method: 'POST', body: filter });
};

export const serverClosureStatement = async (filter: {
  companyId?: string;
  companyName?: string;
}): Promise<ClosureStatementView> => {
  return apiClient.request('/company-closures/statement', { method: 'POST', body: filter });
};

export const serverVoidClosure = async (id: string, reason: string): Promise<Record<string, unknown>> => {  const res = await apiClient.request<{ success: boolean; data: Record<string, unknown> }>(
    `/company-closures/${encodeURIComponent(id)}/void`,
    { method: 'POST', body: { reason } }
  );
  return res.data;
};

export const serverCreatePayment = async (input: {
  closureId: string;
  direction: 'TO_COMPANY' | 'FROM_COMPANY';
  amount: number;
  paidAt?: string;
  reference?: string;
  idempotencyKey?: string;
  notes?: string;
}): Promise<PaymentCreateResult> => {
  return apiClient.request<PaymentCreateResult>('/supply-payments', {
    method: 'POST',
    body: input,
  });
};

export const serverClosureBalance = async (closureId: string): Promise<ClosureBalance> => {
  const res = await apiClient.request<{ success: boolean; data: ClosureBalance }>(
    `/supply-payments/balance/${encodeURIComponent(closureId)}`,
    { method: 'GET' }
  );
  return res.data;
};

export const serverListPayments = async (filter?: {
  closureId?: string;
  companyId?: string;
  companyName?: string;
  status?: string;
}): Promise<Record<string, unknown>[]> => {
  const qs = new URLSearchParams();
  if (filter?.closureId) qs.set('closureId', filter.closureId);
  if (filter?.companyId) qs.set('companyId', filter.companyId);
  if (filter?.companyName) qs.set('companyName', filter.companyName);
  if (filter?.status) qs.set('status', filter.status);
  const res = await apiClient.request<{ success: boolean; data: Record<string, unknown>[] }>(
    `/supply-payments${qs.toString() ? '?' + qs.toString() : ''}`,
    { method: 'GET' }
  );
  return res.data;
};

export const serverVoidPayment = async (
  id: string,
  reason: string
): Promise<{ payment: Record<string, unknown>; balance: ClosureBalance }> => {
  const res = await apiClient.request<{ success: boolean; payment: Record<string, unknown>; balance: ClosureBalance }>(
    `/supply-payments/${encodeURIComponent(id)}/void`,
    { method: 'POST', body: { reason } }
  );
  return { payment: res.payment, balance: res.balance };
};
