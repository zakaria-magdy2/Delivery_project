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
    code: z.string().max(20).nullish(),
    phone: z.string().max(20).nullish(),
    commission: z.number().finite().nonnegative().optional(),
    notes: z.string().nullish(),
  }),
  
  companyUpdate: z.object({
    name: z.string().min(2).max(100).optional(),
    code: z.string().max(20).nullish(),
    phone: z.string().max(20).nullish(),
    commission: z.number().finite().nonnegative().optional(),
    commissionReason: z.string().max(500).optional(),
    notes: z.string().nullish(),
  }),
  
  // Courier
  // المصدر الوحيد للقيمة الافتراضية هو Prisma schema (@default) — لا تكرار للقيم هنا
  courierCreate: z.object({
    name: z.string().min(2).max(100),
    phone: z.string().min(10).max(20),
    zone: z.string().min(1).max(50),
    commission: z.number().finite().nonnegative().optional(),
  }),
  
  courierUpdate: z.object({
    name: z.string().min(2).max(100).optional(),
    phone: z.string().min(10).max(20).optional(),
    zone: z.string().min(1).max(50).optional(),
    commission: z.number().finite().nonnegative().optional(),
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
    codAmount: z.number().finite().nonnegative(),
    shippingDate: flexibleDate,
    companyCommission: z.number().finite().nonnegative().optional(),
  }),
  
  orderUpdate: z.object({
    // COLLECTED لا تُمنح يدويا إطلاقا — تنتج فقط من تقفيل حساب الشركة
    status: z.enum(['BL', 'OD', 'OK', 'CANCELLED', 'CR', 'RETURNED_TO_SENDER', 'POSTPONED', 'FOLLOW']).optional(),
    subStatus: z.enum(['FULL', 'PARTIAL', 'SHIPPING_ONLY', 'EXCHANGE']).nullable().optional(),
    // المحصل يقبل السالب (استبدال يدفع فيه المندوب للعميل) — يجب أن يكون محدودا فقط
    collectedAmount: z.number().finite().optional(),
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
    timelineNotes: z.string().max(1000).optional(),
  }),
  
  // Reactivate a CR/CANCELLED order back toward delivery (deliberate operation only)
  reactivateOrder: z.object({
    to: z.enum(['OD', 'BL']),
    courierId: z.string().optional(),
    note: z.string().max(500).optional(),
  }),

  // Bulk order update
  bulkOrderUpdate: z.object({
    orderIds: z.array(z.string()).min(1),
    // COLLECTED لا تُمنح يدويا إطلاقا — تنتج فقط من تقفيل حساب الشركة
    mainAction: z.enum(['OK', 'OD', 'CR', 'CANCELLED', 'POSTPONED', 'FOLLOW', 'RETURNED_TO_SENDER', 'BL']),
    subAction: z.enum(['FULL', 'PARTIAL', 'SHIPPING_ONLY', 'EXCHANGE']).optional(),
    // المبلغ يقبل السالب (استبدال) — يجب أن يكون محدودا فقط
    amount: z.number().finite().optional(),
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

  // Company supply (selected orders, possibly across sheets)
  supplyEligible: z.object({
    companyId: z.string().optional(),
    companyName: z.string().max(100).optional(),
  }),

  supplyPreview: z.object({
    orderIds: z.array(z.string().min(1)).min(1).max(200),
  }),

  supplyCreate: z.object({
    orderIds: z.array(z.string().min(1)).min(1).max(200),
    // المبلغ المستلم يدوي — لا يساوي بالضرورة مجموع المتحصلات؛ الفرق يتطلب سببا
    amountReceived: z.number().finite().nonnegative().optional(),
    discrepancyReason: z.string().max(500).optional(),
    supplyDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    notes: z.string().max(1000).optional(),
    // ربط اختياري صريح بإقفال (يُتحقق أن كل الأوردرات أعضاء فيه)
    closureId: z.string().min(1).max(100).optional(),
  }),

  supplyVoid: z.object({
    reason: z.string().min(2).max(500),
  }),

  // Financial ledger read filters (period activity vs current balance are separate fields)
  ledgerQuery: z.object({
    companyId: z.string().optional(),
    companyName: z.string().max(100).optional(),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  }),

  // Company closure (period financial snapshot — immutable once written)
  closureEligible: z.object({
    companyId: z.string().optional(),
    companyName: z.string().max(100).optional(),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  }),

  closurePreview: z.object({
    orderIds: z.array(z.string().min(1)).min(1).max(500),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  }),

  closureCreate: z.object({
    orderIds: z.array(z.string().min(1)).min(1).max(500),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    notes: z.string().max(1000).optional(),
  }),

  closureVoid: z.object({
    reason: z.string().min(2).max(500),
  }),

  // Supply payment (free cash movement against a closure, explicit direction)
  paymentCreate: z.object({
    closureId: z.string().min(1),
    direction: z.enum(['TO_COMPANY', 'FROM_COMPANY']),
    amount: z.number().finite().positive(),
    paidAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    reference: z.string().max(200).optional(),
    idempotencyKey: z.string().max(200).optional(),
    notes: z.string().max(1000).optional(),
  }),

  paymentVoid: z.object({
    reason: z.string().min(2).max(500),
  }),

  // Exchange return item (r) — goods returning to the company, never cash/commission.
  // kind separates the two meanings explicitly (no single amount for both).
  exchangeCreate: z.object({
    originalOrderId: z.string().min(1).max(100).optional(),
    waybill: z.string().min(1).max(100).optional(),
    kind: z.enum(['PARTIAL_REMAINDER', 'EXCHANGE_ITEM']),
    cashCollected: z.number().finite().nonnegative().optional(),
    returnAmount: z.number().finite().positive(),
    replacementPrice: z.number().finite().positive().optional(),
    notes: z.string().max(1000).optional(),
  }).refine(d => d.originalOrderId || d.waybill, {
    message: 'حدد الأوردر الأصلي (originalOrderId أو البوليصة)',
  }),

  exchangeResolve: z.object({
    to: z.enum(['Returned', 'Cancelled']),
    note: z.string().max(500).optional(),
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
