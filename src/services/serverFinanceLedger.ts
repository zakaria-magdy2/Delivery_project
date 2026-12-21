import { apiClient } from './apiClient';

export type LedgerEntryKind = 'COMPANY_CLOSURE' | 'COMPANY_SUPPLY' | 'LEGACY_SETTLEMENT';

export interface LedgerEntry {
  kind: LedgerEntryKind;
  id: string;
  date: string;
  companyId: string | null;
  companyName: string | null;
  sheetNumber: string | null;
  status: string;
  detail: Record<string, unknown>;
}

export interface FinanceLedger {
  entries: LedgerEntry[];
  period: {
    from: string | null;
    to: string | null;
    proceedsSupplied: number;
    cashReceived: number;
    cashOutstanding: number;
    commissionAccrued: number;
    legacySettledNet: number;
    legacyCommission: number;
    supplyCount: number;
    voidedSupplyCount: number;
    legacyCount: number;
    closureCount: number;
  };
  current: {
    outstandingProceeds: number;
    outstandingCommission: number;
    awaitingSupplyCount: number;
    cashOutstandingTotal: number;
    commissionAccruedTotal: number;
  };
  gaps: Array<{
    type: string;
    settlementId: string;
    sheetNumber: string;
    companyName: string;
    closedAt: string;
    note: string;
  }>;
}

export const serverFinanceLedger = async (filter?: {
  companyId?: string;
  companyName?: string;
  from?: string;
  to?: string;
}): Promise<FinanceLedger> => {
  const qs = new URLSearchParams();
  if (filter?.companyId) qs.set('companyId', filter.companyId);
  if (filter?.companyName) qs.set('companyName', filter.companyName);
  if (filter?.from) qs.set('from', filter.from);
  if (filter?.to) qs.set('to', filter.to);
  return apiClient.request<FinanceLedger>(
    `/finance/ledger${qs.toString() ? '?' + qs.toString() : ''}`,
    { method: 'GET' }
  );
};
