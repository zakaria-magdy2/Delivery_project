import type { CompanyItem, CourierItem } from '../types';
import { apiClient } from './apiClient';

type ApiRecord = Record<string, unknown>;

const asString = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);
const asNumber = (v: unknown, fallback = 0): number => (typeof v === 'number' ? v : fallback);

// ===================== Companies =====================
export const serverLoadCompanies = async (): Promise<CompanyItem[]> => {
  const res = await apiClient.request<{ success: boolean; data: ApiRecord[] }>('/companies/all');
  return (res.data || []).map(c => ({
    id: asString(c.id),
    name: asString(c.name),
    code: asString(c.code),
    phone: asString(c.phone),
    commission: asNumber(c.commission),
    notes: asString(c.notes),
    createdAt: asString(c.createdAt, new Date().toISOString()),
  }));
};

export const serverSaveCompany = async (company: Partial<CompanyItem>): Promise<CompanyItem> => {
  if (company.id) {
    const res = await apiClient.request<{ success: boolean; data: CompanyItem }>(`/companies/${company.id}`, {
      method: 'PUT',
      body: {
        name: company.name,
        code: company.code,
        phone: company.phone,
        commission: company.commission,
        notes: company.notes,
      },
    });
    return res.data;
  }
  const res = await apiClient.request<{ success: boolean; data: CompanyItem }>('/companies', {
    method: 'POST',
    body: {
      name: company.name,
      code: company.code,
      phone: company.phone,
      commission: company.commission || 0,
      notes: company.notes,
    },
  });
  return res.data;
};

export const serverDeleteCompany = async (id: string): Promise<void> => {
  await apiClient.request(`/companies/${id}`, { method: 'DELETE' });
};

// ===================== Couriers =====================
export const serverLoadCouriers = async (): Promise<CourierItem[]> => {
  const res = await apiClient.request<{ success: boolean; data: ApiRecord[] }>('/couriers/all');
  return (res.data || []).map(c => ({
    id: asString(c.id),
    name: asString(c.name),
    phone: asString(c.phone),
    zone: asString(c.zone),
    commission: asNumber(c.commission, 20),
  }));
};

export const serverSaveCourier = async (
  courier: Partial<CourierItem> & { isActive?: boolean }
): Promise<CourierItem> => {
  if (courier.id) {
    const res = await apiClient.request<{ success: boolean; data: CourierItem }>(`/couriers/${courier.id}`, {
      method: 'PUT',
      body: {
        name: courier.name,
        phone: courier.phone,
        zone: courier.zone,
        commission: courier.commission,
        isActive: courier.isActive,
      },
    });
    return res.data;
  }
  const res = await apiClient.request<{ success: boolean; data: CourierItem }>('/couriers', {
    method: 'POST',
    body: {
      name: courier.name,
      phone: courier.phone,
      zone: courier.zone,
      commission: courier.commission || 20,
    },
  });
  return res.data;
};

export const serverDeleteCourier = async (id: string): Promise<void> => {
  await apiClient.request(`/couriers/${id}`, { method: 'DELETE' });
};
