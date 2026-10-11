import { ZodSchema, ZodError } from 'zod';
import { ValidationError } from '../utils/errors';
import { z } from 'zod';

// Flexible date string validator accepting both YYYY-MM-DD and full ISO datetime strings
const flexibleDate = z.string().refine(val => !isNaN(Date.parse(val)), {
  message: 'Invalid datetime',
});

// Express 5 types route params as string | string[] — routes here use single segments,
// so the first value is the real one
export function firstParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? '';
  return value ?? '';
}

export const schemas = {
  // Pagination
  pagination: z.object({
    page: z.coerce.number().int().positive().default(1),
    limit: z.coerce.number().int().positive().max(10000).default(50),
    sortBy: z.string().optional(),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),
  }),
  
  // Date range
  dateRange: z.object({
    startDate: flexibleDate.optional(),
    endDate: flexibleDate.optional(),
  }),
  
  // ID param
  idParam: z.object({
    id: z.string().min(1),
  }),
  
  // Company
  // المصدر الوحيد للقيمة الافتراضية هو Prisma schema (@default) — لا تكرار للقيم هنا
  companyCreate: z.object({
    name: z.string().min(2).max(100),
    code: z.string().max(20).optional(),
    phone: z.string().max(20).optional(),
    commission: z.number().nonnegative().optional(),
    notes: z.string().optional(),
  }),
  
  companyUpdate: z.object({
    name: z.string().min(2).max(100).optional(),
    code: z.string().max(20).optional(),
    phone: z.string().max(20).optional(),
    commission: z.number().nonnegative().optional(),
    notes: z.string().optional(),
  }),
  
  // Courier
  // المصدر الوحيد للقيمة الافتراضية هو Prisma schema (@default) — لا تكرار للقيم هنا
  courierCreate: z.object({
    name: z.string().min(2).max(100),
    phone: z.string().min(10).max(20),
    zone: z.string().min(1).max(50),
    commission: z.number().nonnegative().optional(),
  }),
  
  courierUpdate: z.object({
    name: z.string().min(2).max(100).optional(),
    phone: z.string().min(10).max(20).optional(),
    zone: z.string().min(1).max(50).optional(),
    commission: z.number().nonnegative().optional(),
    isActive: z.boolean().optional(),
  }),
  
  // Order
  orderCreate: z.object({
    waybill: z.string().min(1).max(100),
    companyId: z.string().optional(),
    companyName: z.string().min(1).max(100),
    merchantCode: z.string().max(100).optional(),
    pieceCount: z.number().int().nonnegative().optional(),
    description: z.string().max(1000).optional(),
    notes: z.string().max(1000).optional(),
    customerName: z.string().min(1).max(100),
    phone: z.string().min(1).max(50),
    address: z.string().min(1).max(500),
    zone: z.string().min(1).max(100),
    senderName: z.string().min(1).max(100),
    packageType: z.string().min(1).max(100),
    allowOpen: z.boolean().default(true),
    codAmount: z.number().nonnegative(),
    shippingDate: flexibleDate,
    companyCommission: z.number().nonnegative().optional(),
  }),
  
  orderUpdate: z.object({
    // COLLECTED لا تُمنح يدويا إطلاقا — تنتج فقط من تقفيل حساب الشركة
    status: z.enum(['BL', 'OD', 'OK', 'CANCELLED', 'CR', 'RETURNED_TO_SENDER', 'POSTPONED', 'FOLLOW']).optional(),
    subStatus: z.enum(['FULL', 'PARTIAL', 'SHIPPING_ONLY', 'EXCHANGE']).optional(),
    collectedAmount: z.number().nonnegative().optional(),
    holdReason: z.string().optional(),
    postponedUntil: flexibleDate.optional(),
    courierId: z.string().optional(),
    courierName: z.string().optional(),
    sheetNumber: z.string().optional(),
    partialDetails: z.string().optional(),
    deliveredAt: flexibleDate.optional(),
    pieceCount: z.number().int().nonnegative().optional(),
    description: z.string().max(1000).optional(),
    notes: z.string().max(1000).optional(),
  }),
  
  // Bulk order update
  bulkOrderUpdate: z.object({
    orderIds: z.array(z.string()).min(1),
    // COLLECTED لا تُمنح يدويا إطلاقا — تنتج فقط من تقفيل حساب الشركة
    mainAction: z.enum(['OK', 'OD', 'CR', 'CANCELLED', 'POSTPONED', 'FOLLOW', 'RETURNED_TO_SENDER', 'BL']),
    subAction: z.enum(['FULL', 'PARTIAL', 'SHIPPING_ONLY', 'EXCHANGE']).optional(),
    amount: z.number().nonnegative().optional(),
    cancelReason: z.string().optional(),
    postponeDate: flexibleDate.optional(),
    selectedCourierId: z.string().optional(),
    selectedSheetNumber: z.string().optional(),
  }),
  
  // Sheet
  sheetCreate: z.object({
    sheetNumber: z.string().min(1).max(50),
    courierId: z.string().optional().default(''),
    courierName: z.string().min(1),
    date: flexibleDate,
    zone: z.string().min(1).max(100),
    orderIds: z.array(z.string()).default([]),
  }),
  
  sheetUpdate: z.object({
    sheetNumber: z.string().min(1).max(50).optional(),
    courierId: z.string().optional(),
    courierName: z.string().optional(),
    date: flexibleDate.optional(),
    zone: z.string().min(1).max(100).optional(),
    orderIds: z.array(z.string()).optional(),
  }),
  
  // Bulk transfer
  bulkTransfer: z.object({
    sourceSheetNumber: z.string().min(1),
    targetSheetNumber: z.string().min(1),
    orderIds: z.array(z.string()).min(1),
  }),

  // Return transactions
  returnReason: z.enum([
    'FOLLOW_OVER_3_DAYS',
    'SHIPPING_ONLY',
    'PARTIAL',
    'EXCHANGE',
    'CR',
    'CANCEL_SHIPMENT',
  ]),
  returnCreate: z.object({
    orderIds: z.array(z.string().min(1)).min(1).max(200),
    reason: z.enum([
      'FOLLOW_OVER_3_DAYS',
      'SHIPPING_ONLY',
      'PARTIAL',
      'EXCHANGE',
      'CR',
      'CANCEL_SHIPMENT',
    ]),
    notes: z.string().max(500).optional(),
  }),

  // Accounting / performance date-range report (Egypt business timezone, YYYY-MM-DD)
  reportRange: z.object({
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    companyId: z.string().optional(),
    companyName: z.string().max(100).optional(),
    sheetNumber: z.string().max(50).optional(),
  }),

  // Company settlement scope (sheet view and company view)
  settlementScope: z.object({
    sheetNumber: z.string().min(1).max(50).optional(),
    sheetNumbers: z.array(z.string().min(1)).max(50).optional(),
    companyId: z.string().optional(),
    companyName: z.string().max(100).optional(),
  }),
  
  // Search filters
  orderFilters: z.object({
    query: z.string().optional(),
    status: z.enum(['BL', 'OD', 'OK', 'CANCELLED', 'CR', 'COLLECTED', 'RETURNED_TO_SENDER', 'POSTPONED', 'FOLLOW', 'ALL']).default('ALL'),
    companyId: z.string().optional(),
    courierId: z.string().optional(),
    sheetNumber: z.string().optional(),
    zone: z.string().optional(),
    dateFrom: flexibleDate.optional(),
    dateTo: flexibleDate.optional(),
    dateField: z.enum(['shippingDate', 'addedAt', 'deliveredAt', 'returnedAt']).default('shippingDate'),
  }),
};