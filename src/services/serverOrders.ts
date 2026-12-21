import type { OrderItem, OrderStatus, SheetItem } from '../types';
import { apiClient } from './apiClient';

type ApiRecord = Record<string, unknown>;

// ===================== Orders =====================
export const serverLoadOrders = async (filters?: {
  status?: string;
  companyId?: string;
  query?: string;
}): Promise<{ data: OrderItem[]; total: number }> => {
  const params = new URLSearchParams();
  if (filters?.status && filters.status !== 'ALL') params.set('status', filters.status);
  if (filters?.companyId) params.set('companyId', filters.companyId);
  if (filters?.query) params.set('query', filters.query);
  params.set('limit', '10000');
  const qs = params.toString();
  const res = await apiClient.request<{ success: boolean; data: ApiRecord[]; total: number }>(
    `/orders${qs ? '?' + qs : ''}`
  );
  return { data: (res.data || []).map(mapOrder), total: res.total || 0 };
};

export const serverLoadArchive = async (): Promise<OrderItem[]> => {
  const res = await apiClient.request<{ success: boolean; data: ApiRecord[] }>(
    '/orders?status=RETURNED_TO_SENDER&limit=10000'
  );
  return (res.data || []).map(mapOrder);
};

export const serverCreateOrder = async (order: OrderItem): Promise<OrderItem> => {
  const res = await apiClient.request<{ success: boolean; data: ApiRecord }>('/orders', {
    method: 'POST',
    body: {
      waybill: order.waybill,
      companyName: order.companyName,
      merchantCode: order.merchantCode,
      pieceCount: order.pieceCount,
      description: order.description,
      notes: order.notes,
      customerName: order.customerName,
      phone: order.phone,
      address: order.address,
      zone: order.zone,
      senderName: order.senderName,
      packageType: order.packageType,
      allowOpen: order.allowOpen,
      codAmount: order.codAmount,
      status: order.status,
      shippingDate: order.shippingDate,
      companyId: order.companyId,
      companyCommission: order.companyCommission,
    },
  });
  return mapOrder(res.data);
};

export interface BulkImportReport {
  created: number;
  updated: number;
  skipped: number;
  errors: string[];
  createdOrders: OrderItem[];
}

export const serverBulkCreateOrders = async (
  orders: OrderItem[]
): Promise<BulkImportReport> => {
  const res = await apiClient.request<{
    success: boolean;
    created: number;
    updated?: number;
    skipped?: number;
    errors?: string[];
    createdOrders: ApiRecord[];
  }>(
    '/orders/bulk',
    {
      method: 'POST',
      body: {
        orders: orders.map(o => ({
          waybill: o.waybill,
          companyName: o.companyName,
          pieceCount: o.pieceCount,
          description: o.description,
          notes: o.notes,
          customerName: o.customerName,
          phone: o.phone,
          address: o.address,
          zone: o.zone,
          senderName: o.senderName,
          packageType: o.packageType,
          allowOpen: o.allowOpen,
          codAmount: o.codAmount,
          status: o.status,
          shippingDate: o.shippingDate,
          companyId: o.companyId,
          companyCommission: o.companyCommission,
        })),
      },
    }
  );
  return {
    created: res.created || 0,
    updated: res.updated || 0,
    skipped: res.skipped || 0,
    errors: Array.isArray(res.errors) ? res.errors.filter((e): e is string => typeof e === 'string') : [],
    createdOrders: (res.createdOrders || []).map(mapOrder),
  };
};

export const serverGetOrderStats = async (): Promise<Record<string, unknown>> => {
  const res = await apiClient.request<{ success: boolean; data: Record<string, unknown> }>('/orders/stats');
  return res.data;
};

function toValidIsoDate(val?: string): string | undefined {
  if (!val || typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  if (!trimmed) return undefined;
  const parsed = Date.parse(trimmed);
  if (Number.isNaN(parsed)) return undefined;
  return trimmed;
}

export const serverUpdateOrder = async (
  orderId: string,
  fields: Partial<OrderItem>,
  timelineNotes?: string
): Promise<OrderItem> => {
  const shouldClearSubStatus =
    fields.status !== undefined &&
    !['OK', 'COLLECTED', 'RETURNED_TO_SENDER'].includes(fields.status);
  const res = await apiClient.request<{ success: boolean; data: ApiRecord }>(`/orders/${orderId}`, {
    method: 'PUT',
    body: {
      status: fields.status,
      subStatus: shouldClearSubStatus ? null : fields.subStatus,
      collectedAmount: fields.collectedAmount,
      holdReason: fields.holdReason,
      postponedUntil: toValidIsoDate(fields.postponedUntil),
      courierId: fields.courierId,
      courierName: fields.courierName,
      sheetNumber: fields.sheetNumber,
      partialDetails: fields.partialDetails,
      deliveredAt: toValidIsoDate(fields.deliveredAt),
      notes: fields.notes,
      description: fields.description,
      timelineNotes: timelineNotes?.trim() ? timelineNotes.trim().slice(0, 1000) : undefined,
    },
  });
  return mapOrder(res.data);
};

export const serverUpdateOrderStatus = async (
  orderId: string,
  status: OrderStatus,
  subStatus?: string,
  amount?: number,
  extraFields?: Partial<OrderItem>
): Promise<void> => {
  await serverUpdateOrder(orderId, {
    status,
    subStatus: subStatus as OrderItem['subStatus'],
    collectedAmount: amount,
    ...extraFields,
  });
};

export const serverReactivateOrder = async (
  orderId: string,
  input: { to: 'OD' | 'BL'; courierId?: string; note?: string }
): Promise<void> => {
  await apiClient.request(`/orders/${orderId}/reactivate`, {
    method: 'POST',
    body: input,
  });
};

export const serverBulkUpdateOrders = async (
  orderIds: string[],
  mainAction: string,
  subAction?: string,
  amount?: number,
  cancelReason?: string,
  postponeDate?: string
): Promise<{ count: number }> => {
  const res = await apiClient.request<{ success: boolean; count: number }>('/orders/bulk-update', {
    method: 'POST',
    body: { orderIds, mainAction, subAction, amount, cancelReason, postponeDate },
  });
  return { count: res.count || 0 };
};

// ===================== Sheets =====================
export const serverLoadSheets = async (): Promise<SheetItem[]> => {
  const res = await apiClient.request<{ success: boolean; data: ApiRecord[] }>('/sheets/all');
  return (res.data || []).map(mapSheet);
};

export const serverGetSheetByNumber = async (sheetNumber: string): Promise<SheetItem | null> => {
  try {
    const res = await apiClient.request<{ success: boolean; data: ApiRecord }>(
      `/sheets/number/${sheetNumber}`
    );
    return res.data ? mapSheet(res.data) : null;
  } catch {
    return null;
  }
};

export const serverCreateSheet = async (sheet: Partial<SheetItem>): Promise<SheetItem> => {
  const res = await apiClient.request<{ success: boolean; data: ApiRecord }>('/sheets', {
    method: 'POST',
    body: {
      sheetNumber: sheet.sheetNumber,
      courierId: sheet.courierId,
      courierName: sheet.courierName,
      date: sheet.date || new Date().toISOString(),
      zone: sheet.zone,
      orderIds: sheet.orderIds || [],
    },
  });
  return mapSheet(res.data);
};

export const serverUpdateSheet = async (id: string, data: Partial<SheetItem>): Promise<void> => {
  await apiClient.request(`/sheets/${id}`, {
    method: 'PUT',
    body: {
      sheetNumber: data.sheetNumber,
      courierName: data.courierName,
      date: data.date,
      zone: data.zone,
      orderIds: data.orderIds,
      courierId: data.courierId,
    },
  });
};

export const serverDeleteSheet = async (id: string): Promise<void> => {
  await apiClient.request(`/sheets/${id}`, { method: 'DELETE' });
};

export const serverGetNextSheetNumber = async (): Promise<string> => {
  const res = await apiClient.request<{ success: boolean; data: string }>('/sheets/next-number');
  return res.data || '1';
};

export const serverTransferOrders = async (
  source: string,
  target: string,
  orderIds: string[]
): Promise<{ transferred: number }> => {
  const res = await apiClient.request<{ success: boolean; transferred: number }>('/sheets/transfer', {
    method: 'POST',
    body: { sourceSheetNumber: source, targetSheetNumber: target, orderIds },
  });
  return { transferred: res.transferred || 0 };
};

// ===================== Mappers =====================
function asStr(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}
function asNum(v: unknown): number {
  return typeof v === 'number' ? v : Number(v) || 0;
}
function asOptionalStr(v: unknown): string | undefined {
  return typeof v === 'string' && v ? v : undefined;
}

function mapOrder(o: ApiRecord): OrderItem {
  const timelineRaw = Array.isArray(o.timeline) ? (o.timeline as ApiRecord[]) : [];
  return {
    id: asStr(o.id),
    waybill: asStr(o.waybill),
    companyName: asStr(o.companyName),
    merchantCode: asStr(o.merchantCode),
    pieceCount: typeof o.pieceCount === 'number' ? o.pieceCount : undefined,
    description: asStr(o.description),
    notes: asStr(o.notes),
    customerName: asStr(o.customerName),
    phone: asStr(o.phone),
    address: asStr(o.address),
    zone: asStr(o.zone),
    senderName: asStr(o.senderName),
    packageType: asStr(o.packageType),
    allowOpen: typeof o.allowOpen === 'boolean' ? o.allowOpen : true,
    codAmount: asNum(o.codAmount),
    collectedAmount: typeof o.collectedAmount === 'number' ? o.collectedAmount : undefined,
    status: o.status as OrderStatus,
    subStatus: o.subStatus as OrderItem['subStatus'],
    sheetNumber: asOptionalStr(o.sheetNumber),
    courierId: asOptionalStr(o.courierId),
    courierName: asOptionalStr(o.courierName),
    courierCommission: typeof o.courierCommission === 'number' ? o.courierCommission : undefined,
    deliveredByCourierId: asOptionalStr(o.deliveredByCourierId),
    deliveredByCourierName: asOptionalStr(o.deliveredByCourierName),
    shippingDate: asStr(o.shippingDate),
    holdReason: asOptionalStr(o.holdReason),
    postponedUntil: asOptionalStr(o.postponedUntil),
    previousStatus: asOptionalStr(o.previousStatus),
    returnedDate: asOptionalStr(o.returnedDate),
    partialDetails: asOptionalStr(o.partialDetails),
    deliveredAt: asOptionalStr(o.deliveredAt),
    addedAt: asOptionalStr(o.addedAt),
    returnedAt: asOptionalStr(o.returnedAt),
    returnedBy: asOptionalStr(o.returnedBy),
    companyId: asOptionalStr(o.companyId),
    settlementId: asOptionalStr(o.settlementId),
    supplyId: asOptionalStr(o.supplyId),
    closureId: asOptionalStr((o as Record<string, unknown>).closureId),
    companyCommission: typeof o.companyCommission === 'number' ? o.companyCommission : undefined,
    timeline: timelineRaw.map(t => ({
      title: asStr(t.title),
      time: asStr(t.time),
      user: asStr(t.userName),
      notes: asStr(t.notes),
    })),
  };
}

function mapSheet(s: ApiRecord): SheetItem {
  let orderIds: string[] = [];
  try {
    const raw = typeof s.orderIdsJson === 'string' ? s.orderIdsJson : '[]';
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) orderIds = parsed.filter((x): x is string => typeof x === 'string');
  } catch {
    /* ignore */
  }
  return {
    id: asStr(s.id),
    sheetNumber: asStr(s.sheetNumber),
    courierId: asStr(s.courierId),
    courierName: asStr(s.courierName),
    date: asStr(s.date),
    zone: asStr(s.zone),
    orderIds,
    companyId: asOptionalStr(s.companyId),
  };
}
