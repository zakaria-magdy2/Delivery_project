// نمط المستودع (Repository Pattern) - الطبقة الوحيدة المسؤولة عن تخزين واسترجاع البيانات
// كل القراءة والكتابة تمر من هنا حتى يسهل استبدال localStorage بأي قاعدة بيانات لاحقاً

import type {
  CompanyItem,
  OrderItem,
  CourierItem,
  SheetItem,
  OrderStatus,
  BackupSnapshot,
  BulkImportResult,
  CreateOrderResult,
} from '../types';
import { DEFAULT_USERS } from '../utils/constants';
import { logger } from '../utils/logger';

// مفاتيح التخزين الموحدة - كل البيانات تمر عبر نفس المفاتيح
const STORAGE_KEYS = {
  ORDERS: 'sh_orders_v7',
  COURIERS: 'sh_couriers_v7',
  SHEETS: 'sh_sheets_v7',
  COMPANIES: 'sh_companies_v7',
  CURRENT_USER: 'sh_current_user_v7',
  ARCHIVE: 'sh_archive_v7',
  ZONES: 'sh_zones_v7',
  SETTLEMENTS: 'sh_settlements_v7',
  RETURNS: 'sh_returns_v7',
} as const;

// قراءة آمنة من localStorage مع معالجة الأخطاء
function safeParse<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch (e) {
    logger.error(`Failed to load ${key} from storage`, e);
    return fallback;
  }
}

// ===================== المستخدم الحالي =====================
export const getCurrentUser = (): string => {
  return localStorage.getItem(STORAGE_KEYS.CURRENT_USER) || DEFAULT_USERS[0];
};

export const setCurrentUser = (user: string): void => {
  localStorage.setItem(STORAGE_KEYS.CURRENT_USER, user);
};

// ===================== الشركات =====================
export const loadCompanies = (): CompanyItem[] => safeParse<CompanyItem[]>(STORAGE_KEYS.COMPANIES, []);

export const saveCompanies = (companies: CompanyItem[]): void => {
  try {
    localStorage.setItem(STORAGE_KEYS.COMPANIES, JSON.stringify(companies));
  } catch (e) {
    logger.error('Failed to save companies to storage', e);
    throw new Error('فشل حفظ بيانات الشركات في الذاكرة المحلية');
  }
};

// ===================== الأوردرات =====================
export const loadOrders = (): OrderItem[] => safeParse<OrderItem[]>(STORAGE_KEYS.ORDERS, []);

export const saveOrders = (orders: OrderItem[]): void => {
  try {
    localStorage.setItem(STORAGE_KEYS.ORDERS, JSON.stringify(orders));
  } catch (e) {
    logger.error('Failed to save orders to storage', e);
    throw new Error('فشل حفظ بيانات الشحنات في الذاكرة المحلية');
  }
};

// ===================== أرشيف المرتجعات (منفصل عن أوردرات الفرع النشطة) =====================
export const loadArchive = (): OrderItem[] => safeParse<OrderItem[]>(STORAGE_KEYS.ARCHIVE, []);

export const saveArchive = (archive: OrderItem[]): void => {
  try {
    localStorage.setItem(STORAGE_KEYS.ARCHIVE, JSON.stringify(archive));
  } catch (e) {
    logger.error('Failed to save archive to storage', e);
    throw new Error('فشل حفظ أرشيف المرتجعات في الذاكرة المحلية');
  }
};

// ===================== المناديب =====================
export const loadCouriers = (): CourierItem[] => safeParse<CourierItem[]>(STORAGE_KEYS.COURIERS, []);

export const saveCouriers = (couriers: CourierItem[]): void => {
  try {
    localStorage.setItem(STORAGE_KEYS.COURIERS, JSON.stringify(couriers));
  } catch (e) {
    logger.error('Failed to save couriers to storage', e);
    throw new Error('فشل حفظ بيانات المناديب في الذاكرة المحلية');
  }
};

// ===================== الشيتات =====================
export const loadSheets = (): SheetItem[] => safeParse<SheetItem[]>(STORAGE_KEYS.SHEETS, []);

export const saveSheets = (sheets: SheetItem[]): void => {
  try {
    localStorage.setItem(STORAGE_KEYS.SHEETS, JSON.stringify(sheets));
  } catch (e) {
    logger.error('Failed to save sheets to storage', e);
    throw new Error('فشل حفظ بيانات الشيتات في الذاكرة المحلية');
  }
};

// ===================== خطوط السير (المناطق) =====================
export const loadZones = (): string[] => safeParse<string[]>(STORAGE_KEYS.ZONES, []);

export const saveZones = (zones: string[]): void => {
  try {
    localStorage.setItem(STORAGE_KEYS.ZONES, JSON.stringify(zones));
  } catch (e) {
    logger.error('Failed to save zones to storage', e);
    throw new Error('فشل حفظ خطوط السير في الذاكرة المحلية');
  }
};

// ===================== معاملات الإرجاع المحلية =====================
export interface LocalReturnTransaction {
  id: string;
  orderId: string;
  companyId?: string | null;
  companyName: string;
  sheetNumber?: string | null;
  courierId?: string | null;
  courierName?: string | null;
  reason: string;
  status: 'Pending' | 'Returned' | 'Cancelled';
  selectedAt: string;
  createdAt: string;
  returnedAt?: string | null;
  cancelledAt?: string | null;
  createdBy?: string | null;
  returnedBy?: string | null;
  cancelledBy?: string | null;
  notes?: string | null;
}

export const loadReturnTransactions = (): LocalReturnTransaction[] =>
  safeParse<LocalReturnTransaction[]>(STORAGE_KEYS.RETURNS, []);

export const saveReturnTransactions = (records: LocalReturnTransaction[]): void => {
  try {
    localStorage.setItem(STORAGE_KEYS.RETURNS, JSON.stringify(records));
  } catch (e) {
    logger.error('Failed to save return transactions to storage', e);
    throw new Error('فشل حفظ معاملات الإرجاع في الذاكرة المحلية');
  }
};

// بداية فترة المتابعة الحالية من الرحلة — لا تحسب من الإنشاء أو الشيت
export const FOLLOW_OVERDUE_MS = 3 * 24 * 60 * 60 * 1000;

// عناوين الدخول الفعلي إلى FOLLOW فقط:
// - «متابعة (FOLLOW)»: يكتبها إجراء المتابعة في الواجهة عند قلب الحالة
// - «تحديث الحالة إلى FOLLOW»: يكتبه السيرفر عند تغير الحالة
// - «تحديث من شيت X (FOLLOW)»: يكتبه التحديث الجماعي من الشيت
// أي ملاحظة يدوية أخرى تبدأ بـ«متابعة» (متابعة هاتفية...) لا تعيد ضبط المؤقت
export const isFollowEntryTitle = (title: string): boolean => {
  const t = (title || '').trim();
  if (!t.includes('FOLLOW')) return false;
  if (t === 'متابعة (FOLLOW)') return true;
  if (t.includes('تحديث الحالة إلى FOLLOW')) return true;
  if (/تحديث من شيت .+\(FOLLOW\)/.test(t)) return true;
  return false;
};

export const getFollowStart = (order: {
  timeline?: Array<{ title?: string; time?: string }> | null;
}): Date | null => {
  const events = order.timeline || [];
  let latest: Date | null = null;
  for (const e of events) {
    if (!isFollowEntryTitle(e.title || '')) continue;
    if (!e.time) continue;
    const t = new Date(e.time);
    if (isNaN(t.getTime())) continue;
    if (!latest || t > latest) latest = t;
  }
  return latest;
};

export const isFollowOverdue = (
  order: { status: string; timeline?: Array<{ title?: string; time?: string }> | null },
  now: Date = new Date()
): boolean => {
  if (order.status !== 'FOLLOW') return false;
  const start = getFollowStart(order);
  if (!start) return false;
  return now.getTime() - start.getTime() > FOLLOW_OVERDUE_MS;
};

export type LocalReturnReason =
  'FOLLOW_OVER_3_DAYS' | 'SHIPPING_ONLY' | 'PARTIAL' | 'EXCHANGE' | 'CR' | 'CANCEL_SHIPMENT';

// الأسباب المنطبقة على الأوردر — نفس قواعد السيرفر حرفيا (فارغة تعني غير مؤهل)
export const applicableReturnReasons = (order: {
  status: string;
  subStatus?: string | null;
  previousStatus?: string | null;
  timeline?: Array<{ title?: string; time?: string }> | null;
}): LocalReturnReason[] => {
  if (order.status === 'CR') return ['CR'];
  if (order.status === 'CANCELLED') return ['CANCEL_SHIPMENT'];
  if (order.status === 'COLLECTED' && order.previousStatus === 'CR') return ['CR'];
  if (order.status === 'OK' || order.status === 'COLLECTED') {
    if (order.subStatus === 'PARTIAL') return ['PARTIAL'];
    if (order.subStatus === 'SHIPPING_ONLY') return ['SHIPPING_ONLY'];
    if (order.subStatus === 'EXCHANGE') return ['EXCHANGE'];
    return [];
  }
  if (order.status === 'FOLLOW' && isFollowOverdue(order)) return ['FOLLOW_OVER_3_DAYS'];
  return [];
};

// فحص التكرار المحلي: سجل سابق لنفس (شيت + شركة) — يطابق فحص السيرفر
export const findLocalDuplicateSettlement = (
  records: Record<string, unknown>[],
  sheetNumbers: string[],
  companyId?: string | null,
  companyName?: string
): Record<string, unknown> | null => {
  for (const sn of sheetNumbers) {
    const dup = records.find(
      r =>
        String(r.sheetNumber || '') === sn &&
        (companyId ? String(r.companyId || '') === companyId : !r.companyId) &&
        (companyName ? String(r.companyName || '') === companyName : true)
    );
    if (dup) return dup;
  }
  return null;
};

// ===================== سجلات التقفيل المحلية =====================
export const loadSettlements = (): Record<string, unknown>[] =>
  safeParse<Record<string, unknown>[]>(STORAGE_KEYS.SETTLEMENTS, []);

export const saveSettlements = (records: Record<string, unknown>[]): void => {
  try {
    localStorage.setItem(STORAGE_KEYS.SETTLEMENTS, JSON.stringify(records));
  } catch (e) {
    logger.error('Failed to save settlements to storage', e);
    throw new Error('فشل حفظ سجلات التقفيل في الذاكرة المحلية');
  }
};

// ===================== الشيتات: إضافة أو تحديث (Upsert) =====================
export const upsertSheets = (sheets: SheetItem[], newSheet: SheetItem): SheetItem[] => {
  const exists = sheets.some(s => s.id === newSheet.id || s.sheetNumber === newSheet.sheetNumber);
  return exists
    ? sheets.map(s => (s.id === newSheet.id || s.sheetNumber === newSheet.sheetNumber ? newSheet : s))
    : [newSheet, ...sheets];
};

export const getNextSheetNumber = (sheets: SheetItem[]): string => {
  let max = 0;
  sheets.forEach(s => {
    const num = parseInt(String(s.sheetNumber).replace(/\D/g, ''), 10);
    if (!isNaN(num) && num > max) max = num;
  });
  return (max + 1).toString();
};

// ===================== استيراد جماعي مع منع التكرار (Dedupe) =====================
export const bulkImportOrders = (current: OrderItem[], incoming: OrderItem[]): BulkImportResult => {
  const normalizedIncoming = incoming.filter(i => i.waybill && i.waybill.trim() !== '');
  const currentByWaybill = new Map(current.map(o => [o.waybill.toUpperCase(), o]));

  let added = 0;
  let updated = 0;
  const newItems: OrderItem[] = [];

  for (const item of normalizedIncoming) {
    const key = item.waybill.toUpperCase();
    const existing = currentByWaybill.get(key);

    if (existing) {
      // تحديث بيانات الكتالوج فقط وحفظ الحالة والمسار الزمني الأصلي
      currentByWaybill.set(key, {
        ...existing,
        customerName: item.customerName || existing.customerName,
        phone: item.phone || existing.phone,
        address: item.address || existing.address,
        zone: item.zone || existing.zone,
        senderName: item.senderName || existing.senderName,
        packageType: item.packageType || existing.packageType,
        allowOpen: item.allowOpen,
        codAmount: Number(item.codAmount) || existing.codAmount,
        companyId: item.companyId || existing.companyId,
        companyName: item.companyName || existing.companyName,
        merchantCode: item.merchantCode || existing.merchantCode,
        companyCommission: item.companyCommission ?? existing.companyCommission,
        timeline: existing.timeline,
      });
      updated++;
    } else {
      currentByWaybill.set(key, item);
      newItems.push(item);
      added++;
    }
  }

  // الترتيب: الجديد أولاً ثم الباقي (بدون تكرار)
  const updatedExisting = current
    .map(o => currentByWaybill.get(o.waybill.toUpperCase()) || o)
    .filter(o => !newItems.some(n => n.waybill.toUpperCase() === o.waybill.toUpperCase()));

  return {
    orders: [...newItems, ...updatedExisting],
    added,
    updated,
  };
};

// ===================== التحقق من تسلسل الحالات =====================
// الأوكيه مسموح من أي حالة غير نهائية بشرط وجود مندوب على الأوردر (يتحقق منه منفصلا)
export const canUpdateStatus = (from: OrderStatus, to: OrderStatus): boolean => {
  if (from === to) return true;
  const terminal: OrderStatus[] = ['COLLECTED', 'RETURNED_TO_SENDER'];
  if (terminal.includes(from)) return false;
  if (to === 'OK')
    return (
      from === 'BL' ||
      from === 'OD' ||
      from === 'POSTPONED' ||
      from === 'FOLLOW' ||
      from === 'CR' ||
      from === 'CANCELLED'
    );
  if (from === 'BL') return to === 'OD' || to === 'CANCELLED' || to === 'POSTPONED' || to === 'FOLLOW';
  if (from === 'OD') return to === 'CR' || to === 'CANCELLED' || to === 'POSTPONED' || to === 'FOLLOW';
  if (from === 'POSTPONED')
    return to === 'BL' || to === 'OD' || to === 'CR' || to === 'CANCELLED' || to === 'FOLLOW';
  if (from === 'FOLLOW') return to === 'OD' || to === 'CR' || to === 'CANCELLED' || to === 'POSTPONED';
  if (from === 'CR' || from === 'CANCELLED') return to === 'RETURNED_TO_SENDER' || to === 'FOLLOW';
  if (from === 'OK')
    return to === 'COLLECTED' || to === 'RETURNED_TO_SENDER' || to === 'POSTPONED' || to === 'FOLLOW';
  return false;
};

// هل الأوردر واخد أبديت فعلا؟ أي تغيير حالة بعد الاستلام والتوزيع
// ملاحظة: التوزيع على المندوب وحده ليس تحديثا — النقل وأي تغيير بعده تحديث
export const hasUpdateHistory = (order: {
  status: string;
  timeline?: Array<{ title?: string }>;
}): boolean => {
  if (order.status !== 'BL' && order.status !== 'OD') return true;
  const events = order.timeline || [];
  return events.some(e => {
    const title = e.title || '';
    if (title.includes('استلام الشحنة')) return false;
    if (title.startsWith('ضرب على المندوب')) return false;
    return true;
  });
};

// الأوكيه يشترط وجود مندوب على الأوردر حتى تحسب الحسابات على المندوب الصحيح
export const getOkCourierBlockReason = (order: {
  waybill: string;
  courierId?: string;
  courierName?: string;
}): string | null => {
  if (order.courierId || order.courierName) return null;
  return `بوليصة [${order.waybill}] ليست على مندوب — اضربها على مندوب أولاً قبل إعطاء أوكيه`;
};

// الـCR (نتيجة مالية مولدة للعمولات) يشترط نفس الشيء — عمولة المندوب تُسند للمسؤول المسجل
export const getCrCourierBlockReason = (order: {
  waybill: string;
  courierId?: string;
  courierName?: string;
}): string | null => {
  if (order.courierId || order.courierName) return null;
  return `بوليصة [${order.waybill}] ليست على مندوب — اضربها على مندوب أولاً قبل تسجيل CR`;
};

// ===================== النسخ الاحتياطي والاستعادة =====================
export const exportSnapshot = (): BackupSnapshot => ({
  app: 'express-logistics-system',
  version: 1,
  exportedAt: new Date().toISOString(),
  companies: loadCompanies(),
  orders: loadOrders(),
  couriers: loadCouriers(),
  sheets: loadSheets(),
  archive: loadArchive(),
});

export const importSnapshot = (data: unknown): { ok: boolean; message: string } => {
  try {
    if (!data || typeof data !== 'object' || (data as BackupSnapshot).app !== 'express-logistics-system') {
      return { ok: false, message: 'الملف المرفوع ليس نسخة احتياطية صالحة لهذا النظام' };
    }
    const snap = data as BackupSnapshot;
    if (
      !Array.isArray(snap.companies) ||
      !Array.isArray(snap.orders) ||
      !Array.isArray(snap.couriers) ||
      !Array.isArray(snap.sheets)
    ) {
      return { ok: false, message: 'بنية النسخة الاحتياطية غير مكتملة' };
    }

    saveCompanies(snap.companies);
    saveOrders(snap.orders);
    saveCouriers(snap.couriers);
    saveSheets(snap.sheets);
    saveArchive(snap.archive || []);

    return {
      ok: true,
      message: `تمت الاستعادة بنجاح: ${snap.companies.length} شركة، ${snap.couriers.length} مندوب، ${snap.orders.length} شحنة، ${snap.sheets.length} شيت، ${snap.archive?.length ?? 0} مرتجع بالأرشيف`,
    };
  } catch (e) {
    logger.error('Failed to import snapshot', e);
    return { ok: false, message: 'حدث خطأ أثناء استعادة النسخة الاحتياطية' };
  }
};

// ===================== إنشاء أوردر جديد مع منع التكرار =====================
export const createOrder = (newOrder: OrderItem): CreateOrderResult => {
  const current = loadOrders();
  const existing = current.find(o => o.waybill.toUpperCase() === newOrder.waybill.toUpperCase());
  if (existing) {
    return {
      order: existing,
      added: false,
      message: `بوليصة [${newOrder.waybill}] مسجلة مسبقاً — تم إرجاع الأوردر الموجود`,
    };
  }
  const updated = [newOrder, ...current];
  saveOrders(updated);
  return {
    order: newOrder,
    added: true,
    message: `تم إضافة البوليصة [${newOrder.waybill}] بنجاح`,
  };
};

// ===================== دوال مساعدة للمطابقة بين الشيتات والأوردرات =====================
export const getSheetOrders = (sheet: SheetItem, orders: OrderItem[]): OrderItem[] => {
  if (!sheet || !Array.isArray(orders)) return [];
  const targetNum = String(sheet.sheetNumber ?? '')
    .trim()
    .toLowerCase();
  const orderIdSet = new Set((sheet.orderIds || []).map(id => String(id)));
  return orders.filter(o => {
    if (orderIdSet.has(String(o.id))) return true;
    if (o.sheetNumber != null && String(o.sheetNumber).trim().toLowerCase() === targetNum) return true;
    return false;
  });
};

// ===================== إعادة التعيين (يمسح بيانات النظام فقط) =====================
export const resetAll = (): void => {
  Object.values(STORAGE_KEYS).forEach(key => localStorage.removeItem(key));
};
