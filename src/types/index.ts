// الأنواع الموحدة للنظام - كل أنواع البيانات تمر من هنا
// حتى تبقى الخدمات والصفحات مستقلة عن مصدر التخزين
// ملاحظة: import type فقط من dataRepository (يُمحى عند البناء — بلا دورة تنفيذية)
import type { LocalReturnTransaction } from '../services/dataRepository';

export interface CompanyItem {
  id: string;
  name: string; // اسم الشركة (كعبو، لو شيكت، تليجراف، ماجيكس...)
  code?: string; // كود اختصار الشركة
  phone?: string; // هاتف المتابعة / الحسابات
  commission?: number; // عمولة الشركة عن كل أوردر (خصمنا منها عند تففيل الحساب)
  notes?: string; // ملاحظات
  createdAt: string;
}

export interface TimelineEvent {
  title: string;
  time: string;
  user: string;
  notes?: string;
}

export type OrderStatus =
  'BL' | 'OD' | 'OK' | 'CANCELLED' | 'CR' | 'COLLECTED' | 'RETURNED_TO_SENDER' | 'POSTPONED' | 'FOLLOW';
export type OrderSubStatus = 'FULL' | 'PARTIAL' | 'SHIPPING_ONLY' | 'EXCHANGE';

export interface OrderItem {
  id: string;
  waybill: string;
  companyCommission?: number; // عمولة الشركة (خصمنا من كل أوردر) — تُثبت وقت الاستلام
  addedAt?: string; // تاريخ ووقت الاستلام والإضافة للسيستم (للمراجعة بالتاريخ)
  returnedAt?: string; // تاريخ ووقت الإرجاع للشركة (يُخزن في الأرشيف)
  returnedBy?: string; // المستخدم الذي نفّذ الإرجاع
  companyId?: string; // معرف الشركة المالكة للبيك أب
  companyName: string; // اسم الشركة (كعبو، لو شيكت، تليجراف، ماجيكس...)
  merchantCode?: string; // كود التاجر الفرعي التابع لكعبو أو غيرها
  pieceCount?: number; // عدد القطع
  description?: string; // وصف الشحنة
  notes?: string; // ملاحظات عامة
  customerName: string;
  phone: string;
  address: string;
  zone: string;
  senderName: string;
  packageType: string;
  allowOpen: boolean;
  codAmount: number;
  collectedAmount?: number;
  status: OrderStatus;
  subStatus?: OrderSubStatus;
  sheetNumber?: string;
  courierId?: string;
  courierName?: string;
  courierCommission?: number; // عمولة المندوب عن هذه الشحنة
  deliveredByCourierId?: string; // المندوب المسلِّم الفعلي لحظة النتيجة المالية (لقطة)
  deliveredByCourierName?: string;
  shippingDate: string;
  holdReason?: string;
  postponedUntil?: string;
  previousStatus?: string;
  returnedDate?: string;
  partialDetails?: string; // تفاصيل الجزء المرتجع في حالة التجزئة
  deliveredAt?: string; // تاريخ ووقت التسليم
  returnedToCompany?: boolean; // هل تم تسليم الطرد المرتجع للشركة الراسلة؟
  settledAt?: string; // تاريخ ووقت توريد الحساب للشركة (COLLECTED)
  settledBy?: string; // المستخدم الذي قام باعتماد توريد الحساب
  settlementId?: string; // مرجع سجل التقفيل — يمنع إعادة احتساب نفس الأوردر
  supplyId?: string; // مرجع توريد الشركة الجديد — منفصل عن settlementId التاريخي
  closureId?: string; // مرجع إقفال الشركة المفتوح — لا يغيّر الحالة ولا يورّد
  timeline: TimelineEvent[];
}

export interface CourierItem {
  id: string;
  name: string;
  phone: string;
  zone: string;
  commission: number; // عمولة المندوب الافتراضية لكل شحنة (مثال: 20 ج.م)
}

export interface SheetItem {
  id: string;
  sheetNumber: string;
  courierId: string;
  courierName: string;
  date: string;
  zone: string;
  orderIds: string[];
  companyId?: string;
}

export interface BulkImportResult {
  orders: OrderItem[];
  added: number;
  updated: number;
  skipped: number;
  errors: string[];
}

export interface BackupSnapshot {
  app: string;
  version: number;
  exportedAt: string;
  companies: CompanyItem[];
  orders: OrderItem[];
  couriers: CourierItem[];
  sheets: SheetItem[];
  archive?: OrderItem[]; // أرشيف المرتجعات (اختياري للتوافق مع النسخ القديمة)
  // v2: أقسام اختيارية للتوافق مع النسخ القديمة (v1 بلا هذه المفاتيح تُستعاد مع
  // الحفاظ على البيانات الحالية لهذه الأقسام + إصلاح المراجع المعلقة فقط).
  // import type فقط — يُمحى عند البناء ولا ينشئ دورة تنفيذية مع dataRepository.
  zones?: string[];
  settlements?: Record<string, unknown>[];
  returns?: LocalReturnTransaction[];
  sheetClosures?: Record<string, unknown>[];
  companySupplies?: Record<string, unknown>[];
  commissionHistory?: Record<string, unknown>[];
  companyClosures?: Record<string, unknown>[];
  supplyPayments?: Record<string, unknown>[];
}

export interface CreateOrderResult {
  order: OrderItem;
  added: boolean;
  message: string;
}

// Column mapping for Excel import — maps system fields to Excel column names.
// zone/region وmerchantCode أُخرجا من سير الاستيراد بقرار معتمد: المنطقة من
// القائمة الافتراضية، وكود التاجر لا يُستخدم في الاستيراد (يبقى في البيانات القديمة).
export interface ColumnMapping {
  waybill: string;
  customerName: string;
  phone: string;
  address: string;
  codAmount: string;
  senderName: string;
  packageType: string;
  pieceCount: string;
  description: string;
  notes: string;
}

export const DEFAULT_COLUMN_MAPPING: ColumnMapping = {
  waybill: '',
  customerName: '',
  phone: '',
  address: '',
  codAmount: '',
  senderName: '',
  packageType: '',
  pieceCount: '',
  description: '',
  notes: '',
};
