import type { CompanyItem, CourierItem } from '../types';
import { apiClient } from './apiClient';

type ApiRecord = Record<string, unknown>;

const asString = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);
const asNumber = (v: unknown, fallback = 0): number => (typeof v === 'number' ? v : fallback);

function mapCompany(c: ApiRecord): CompanyItem {
  return {
    id: asString(c.id),
    name: asString(c.name),
    code: asString(c.code),
    phone: asString(c.phone),
    commission: asNumber(c.commission),
    notes: asString(c.notes),
    createdAt: asString(c.createdAt, new Date().toISOString()),
  };
}

function mapCourier(c: ApiRecord): CourierItem {
  return {
    id: asString(c.id),
    name: asString(c.name),
    phone: asString(c.phone),
    zone: asString(c.zone),
    commission: asNumber(c.commission, 20),
  };
}

// ===================== Companies =====================
export const serverLoadCompanies = async (): Promise<CompanyItem[]> => {
  const res = await apiClient.request<{ success: boolean; data: ApiRecord[] }>('/companies/all');
  return (res.data || []).map(mapCompany);
};

export const serverSaveCompany = async (company: Partial<CompanyItem> & { commissionReason?: string }): Promise<CompanyItem> => {
  if (company.id) {
    const res = await apiClient.request<{ success: boolean; data: ApiRecord }>(`/companies/${company.id}`, {
      method: 'PUT',
      body: {
        name: company.name !== undefined ? company.name.trim() : undefined,
        code: company.code !== undefined ? company.code.trim() || undefined : undefined,
        phone: company.phone !== undefined ? company.phone.trim() : undefined,
        commission: company.commission,
        commissionReason: company.commissionReason,
        notes: company.notes !== undefined ? company.notes.trim() : undefined,
      },
    });
    return mapCompany(res.data);
  }
  const res = await apiClient.request<{ success: boolean; data: ApiRecord }>('/companies', {
    method: 'POST',
    body: {
      name: (company.name || '').trim(),
      code: company.code?.trim() || undefined,
      phone: company.phone?.trim() || undefined,
      commission: company.commission || 0,
      notes: company.notes?.trim() || undefined,
    },
  });
  return mapCompany(res.data);
};

export const serverDeleteCompany = async (id: string): Promise<void> => {
  await apiClient.request(`/companies/${id}`, { method: 'DELETE' });
};

export interface CompanyCommissionHistoryEntry {
  id: string;
  companyId: string | null;
  companyName: string;
  previousCommission: number;
  newCommission: number;
  effectiveDate: string;
  reason?: string | null;
  changedBy?: string | null;
  createdAt: string;
}

export const serverCompanyCommissionHistory = async (
  companyId: string
): Promise<CompanyCommissionHistoryEntry[]> => {
  const res = await apiClient.request<{ success: boolean; data: CompanyCommissionHistoryEntry[] }>(
    `/companies/${encodeURIComponent(companyId)}/commission-history`,
    { method: 'GET' }
  );
  return res.data || [];
};

// ===================== Couriers =====================
export const serverLoadCouriers = async (): Promise<CourierItem[]> => {
  const res = await apiClient.request<{ success: boolean; data: ApiRecord[] }>('/couriers/all');
  return (res.data || []).map(mapCourier);
};

export const serverSaveCourier = async (
  courier: Partial<CourierItem> & { isActive?: boolean }
): Promise<CourierItem> => {
  if (courier.id) {
    const res = await apiClient.request<{ success: boolean; data: ApiRecord }>(`/couriers/${courier.id}`, {
      method: 'PUT',
      body: {
        name: courier.name !== undefined ? courier.name.trim() : undefined,
        phone: courier.phone !== undefined ? courier.phone.trim() : undefined,
        zone: courier.zone !== undefined ? courier.zone.trim() : undefined,
        commission: courier.commission,
        isActive: courier.isActive,
      },
    });
    return mapCourier(res.data);
  }
  const res = await apiClient.request<{ success: boolean; data: ApiRecord }>('/couriers', {
    method: 'POST',
    body: {
      name: (courier.name || '').trim(),
      phone: (courier.phone || '').trim(),
      zone: (courier.zone || '').trim(),
      commission: courier.commission ?? 20,
    },
  });
  return mapCourier(res.data);
};

export const serverDeleteCourier = async (id: string): Promise<void> => {
  await apiClient.request(`/couriers/${id}`, { method: 'DELETE' });
};
