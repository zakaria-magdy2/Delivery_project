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
  SUPPLIES: 'sh_company_supplies_v7',
  COMMISSION_HISTORY: 'sh_commission_history_v7',
  CLOSURES: 'sh_company_closures_v7',
  PAYMENTS: 'sh_supply_payments_v7',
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

export const loadSupplies = (): Record<string, unknown>[] =>
  safeParse<Record<string, unknown>[]>(STORAGE_KEYS.SUPPLIES, []);

export const saveSupplies = (records: Record<string, unknown>[]): void => {
  try {
    localStorage.setItem(STORAGE_KEYS.SUPPLIES, JSON.stringify(records));
  } catch (e) {
    logger.error('Failed to save company supplies to storage', e);
    throw new Error('فشل حفظ سجلات توريد الشركات في الذاكرة المحلية');
  }
};

// ===================== سجل عمولات الشركات (محلي — تدقيق فقط) =====================
export const loadCommissionHistory = (): Record<string, unknown>[] =>
  safeParse<Record<string, unknown>[]>(STORAGE_KEYS.COMMISSION_HISTORY, []);

export const saveCommissionHistory = (records: Record<string, unknown>[]): void => {
  try {
    localStorage.setItem(STORAGE_KEYS.COMMISSION_HISTORY, JSON.stringify(records));
  } catch (e) {
    logger.error('Failed to save commission history to storage', e);
    throw new Error('فشل حفظ سجل العمولات في الذاكرة المحلية');
  }
};

// ===================== إقفالات الشركات ومدفوعاتها (محلي) =====================
export const loadClosures = (): Record<string, unknown>[] =>
  safeParse<Record<string, unknown>[]>(STORAGE_KEYS.CLOSURES, []);

export const saveClosures = (records: Record<string, unknown>[]): void => {
  try {
    localStorage.setItem(STORAGE_KEYS.CLOSURES, JSON.stringify(records));
  } catch (e) {
    logger.error('Failed to save company closures to storage', e);
    throw new Error('فشل حفظ سجلات إقفال الشركات في الذاكرة المحلية');
  }
};

export const loadPayments = (): Record<string, unknown>[] =>
  safeParse<Record<string, unknown>[]>(STORAGE_KEYS.PAYMENTS, []);

export const savePayments = (records: Record<string, unknown>[]): void => {
  try {
    localStorage.setItem(STORAGE_KEYS.PAYMENTS, JSON.stringify(records));
  } catch (e) {
    logger.error('Failed to save supply payments to storage', e);
    throw new Error('فشل حفظ سجلات المدفوعات في الذاكرة المحلية');
  }
};

// ===================== حماية الحذف (محلي — نفس قواعد السيرفر) =====================
export interface DeleteGuardResult {
  ok: boolean;
  reason: string;
}

/**
 * حارس حذف الشركة محليا — يطابق فحص السيرفر: أوردرات (بالمعرف أو بالاسم عند
 * غياب المعرف) + أرشيف + تسويات + توريدات + شيتات. الاسم آمن للمطابقة لأن
 * أسماء الشركات فريدة. لا حذف تلقائي لأي سجل.
 */
export const canDeleteCompanyLocal = (params: {
  companies: CompanyItem[];
  orders: OrderItem[];
  archive: OrderItem[];
  sheets: SheetItem[];
  settlements: Record<string, unknown>[];
  supplies: Record<string, unknown>[];
  companyId: string;
}): DeleteGuardResult => {
  const { companies, orders, archive, sheets, settlements, supplies, companyId } = params;
  const company = companies.find(c => c.id === companyId);
  if (!company) return { ok: false, reason: 'الشركة غير موجودة' };
  const name = company.name;
  const orderRefs = orders.filter(
    o => o.companyId === companyId || (!o.companyId && o.companyName === name)
  ).length;
  const archiveRefs = archive.filter(
    o => o.companyId === companyId || (!o.companyId && o.companyName === name)
  ).length;
  const settlementRefs = settlements.filter(
    r => String(r.companyId || '') === companyId || String(r.companyName || '') === name
  ).length;
  const supplyRefs = supplies.filter(
    r => String(r.companyId || '') === companyId || String(r.companyName || '') === name
  ).length;
  const sheetRefs = sheets.filter(s => s.companyId === companyId).length;
  const parts: string[] = [];
  if (orderRefs > 0) parts.push(`أوردرات نشطة/تشغيلية: ${orderRefs}`);
  if (archiveRefs > 0) parts.push(`سجلات أرشيف دائمة: ${archiveRefs}`);
  if (settlementRefs > 0) parts.push(`تسويات مالية محفوظة: ${settlementRefs}`);
  if (supplyRefs > 0) parts.push(`توريدات مسجلة: ${supplyRefs}`);
  if (sheetRefs > 0) parts.push(`شيتات مرتبطة: ${sheetRefs}`);
  if (parts.length > 0) {
    return {
      ok: false,
      reason: `لا يمكن حذف الشركة لأنها مرتبطة بأوردرات موجودة. يجب تصفية أوردراتها أولًا، وبعد عدم وجود أوردرات مرتبطة بها يمكن حذفها. (المرتبط حاليا: ${parts.join('، ')})`,
    };
  }
  return { ok: true, reason: '' };
};

/**
 * حارس حذف المندوب محليا — يطابق فحص السيرفر: إسناد حالي + إسناد تسليم محفوظ
 * + أرشيف (بالمعرف) + شيتات. الأسماء النصية تُحفظ للعرض ولا تمنع.
 */
export const canDeleteCourierLocal = (params: {
  couriers: CourierItem[];
  orders: OrderItem[];
  archive: OrderItem[];
  sheets: SheetItem[];
  courierId: string;
}): DeleteGuardResult => {
  const { couriers, orders, archive, sheets, courierId } = params;
  const courier = couriers.find(c => c.id === courierId);
  if (!courier) return { ok: false, reason: 'المندوب غير موجود' };
  const orderRefs = orders.filter(o => o.courierId === courierId).length;
  const attributedRefs = orders.filter(o => o.deliveredByCourierId === courierId).length;
  const archiveRefs = archive.filter(o => o.courierId === courierId).length;
  const sheetRefs = sheets.filter(s => s.courierId === courierId).length;
  const parts: string[] = [];
  if (orderRefs > 0) parts.push(`أوردرات مسندة: ${orderRefs}`);
  if (attributedRefs > 0) parts.push(`أوردرات بإسناد تسليم محفوظ: ${attributedRefs}`);
  if (archiveRefs > 0) parts.push(`سجلات أرشيف: ${archiveRefs}`);
  if (sheetRefs > 0) parts.push(`شيتات: ${sheetRefs}`);
  if (parts.length > 0) {
    return {
      ok: false,
      reason: `لا يمكن حذف المندوب لأنه مرتبط بأوردرات موجودة. يجب تصفية أوردراته أولًا، وبعد عدم وجود أوردرات مرتبطة به يمكن حذفه. (المرتبط حاليا: ${parts.join('، ')})`,
    };
  }
  return { ok: true, reason: '' };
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
// المفتاح: البوليصة بعد القص وتوحيد الحالة (WB-1 و wb-1 نفس الأوردر).
// القاعدة: إنشاء للجديد، تحديث كتالوج فقط للموجود، تخطي المحمي ماليا/الطرفي
// مع سبب مسجل — الحالة والمسار الزمني والمالية لا يمسها الاستيراد أبدا.
const SETTLED_OR_TERMINAL = (o: OrderItem): string | null => {
  if (o.settlementId || o.supplyId) return 'متقفل حسابها ولا تقبل التعديل بالاستيراد';
  if (o.status === 'COLLECTED' || o.status === 'RETURNED_TO_SENDER') return 'بحالة طرفية ولا تخرج منها بالاستيراد';
  return null;
};

export const bulkImportOrders = (current: OrderItem[], incoming: OrderItem[]): BulkImportResult => {
  const normalizedIncoming = incoming.filter(i => i.waybill && i.waybill.trim() !== '');
  const currentByWaybill = new Map(current.map(o => [o.waybill.trim().toUpperCase(), o]));

  let added = 0;
  let updated = 0;
  let skipped = 0;
  const errors: string[] = [];
  const newItems: OrderItem[] = [];

  for (const item of normalizedIncoming) {
    const key = item.waybill.trim().toUpperCase();
    const existing = currentByWaybill.get(key);

    if (existing) {
      const blockReason = SETTLED_OR_TERMINAL(existing);
      if (blockReason) {
        skipped++;
        errors.push(`تم تخطي ${existing.waybill} — ${blockReason}`);
        continue;
      }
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
  const newKeys = new Set(newItems.map(n => n.waybill.trim().toUpperCase()));
  const updatedExisting = current
    .map(o => currentByWaybill.get(o.waybill.trim().toUpperCase()) || o)
    .filter(o => !newKeys.has(o.waybill.trim().toUpperCase()));

  return {
    orders: [...newItems, ...updatedExisting],
    added,
    updated,
    skipped,
    errors,
  };
};

// ===================== التحقق من تسلسل الحالات =====================
// الأوكيه مسموح من حالات ما قبل التسليم بشرط وجود مندوب على الأوردر (يتحقق منه منفصلا).
// CR/CANCELLED لا تعودان للتسليم (OK/OD) عبر مسار عادي إطلاقا — إعادة التفعيل
// الصريحة فقط (قاعدة معتمدة). المسار نحو OD من CR/CANCELLED مرفوض هنا أيضا
// (يُفحص في SheetDetailPanel/السيرفر برسالة توجيهية).
export const canUpdateStatus = (from: OrderStatus, to: OrderStatus): boolean => {
  if (from === to) return true;
  const terminal: OrderStatus[] = ['COLLECTED', 'RETURNED_TO_SENDER'];
  if (terminal.includes(from)) return false;
  // توسيع النوع لتفادي تضييق TS الكاذب في المقارنات التالية
  const tgt: string = to;
  if (tgt === 'OK' || tgt === 'OD')
    return from === 'BL' || from === 'OD' || from === 'POSTPONED' || from === 'FOLLOW';
  if (from === 'BL') return tgt === 'OD' || tgt === 'CANCELLED' || tgt === 'POSTPONED' || tgt === 'FOLLOW';
  if (from === 'OD') return tgt === 'CR' || tgt === 'CANCELLED' || tgt === 'POSTPONED' || tgt === 'FOLLOW';
  if (from === 'POSTPONED')
    return tgt === 'BL' || tgt === 'OD' || tgt === 'CR' || tgt === 'CANCELLED' || tgt === 'FOLLOW';
  if (from === 'FOLLOW') return tgt === 'OD' || tgt === 'CR' || tgt === 'CANCELLED' || tgt === 'POSTPONED';
  if (from === 'CR' || from === 'CANCELLED') return tgt === 'RETURNED_TO_SENDER' || tgt === 'FOLLOW';
  if (from === 'OK')
    return (
      tgt === 'COLLECTED' ||
      tgt === 'RETURNED_TO_SENDER' ||
      tgt === 'POSTPONED' ||
      tgt === 'FOLLOW' ||
      tgt === 'CANCELLED'
    );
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
// v2: تشمل المناطق وسجلات التسويات ومعاملات المرتجعات حتى تُستعاد المنظومة
// كاملة بعلاقاتها (مرجع settlementId ومعاملات orderId).
export const exportSnapshot = (): BackupSnapshot => ({
  app: 'express-logistics-system',
  version: 2,
  exportedAt: new Date().toISOString(),
  companies: loadCompanies(),
  orders: loadOrders(),
  couriers: loadCouriers(),
  sheets: loadSheets(),
  archive: loadArchive(),
  zones: loadZones(),
  settlements: loadSettlements(),
  returns: loadReturnTransactions(),
  companySupplies: loadSupplies(),
  commissionHistory: loadCommissionHistory(),
  companyClosures: loadClosures(),
  supplyPayments: loadPayments(),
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

    // الأقسام الاختيارية (v2): إن وُجدت يجب أن تكون سليمة البنية وإلا فشل
    // مغلق بلا أي كتابة. غيابها يعني نسخة قديمة (v1) — يُحافَظ على البيانات
    // الحالية لتلك الأقسام (لا مسح لما لا تغطيه النسخة).
    if (snap.zones !== undefined && !isStringArray(snap.zones)) {
      return { ok: false, message: 'بنية قسم المناطق في النسخة غير صالحة — لم يتغير أي شيء' };
    }
    if (snap.settlements !== undefined && !isRecordArray(snap.settlements)) {
      return { ok: false, message: 'بنية قسم التسويات في النسخة غير صالحة — لم يتغير أي شيء' };
    }
    if (snap.returns !== undefined && !isReturnArray(snap.returns)) {
      return { ok: false, message: 'بنية قسم المرتجعات في النسخة غير صالحة — لم يتغير أي شيء' };
    }
    if (snap.sheetClosures !== undefined && !isRecordArray(snap.sheetClosures)) {
      return { ok: false, message: 'بنية قسم تقفيلات الشيتات في النسخة غير صالحة — لم يتغير أي شيء' };
    }
    if (snap.companySupplies !== undefined && !isRecordArray(snap.companySupplies)) {
      return { ok: false, message: 'بنية قسم توريدات الشركات في النسخة غير صالحة — لم يتغير أي شيء' };
    }
    if (snap.commissionHistory !== undefined && !isRecordArray(snap.commissionHistory)) {
      return { ok: false, message: 'بنية قسم سجل العمولات في النسخة غير صالحة — لم يتغير أي شيء' };
    }
    if (snap.companyClosures !== undefined && !isRecordArray(snap.companyClosures)) {
      return { ok: false, message: 'بنية قسم إقفالات الشركات في النسخة غير صالحة — لم يتغير أي شيء' };
    }
    if (snap.supplyPayments !== undefined && !isRecordArray(snap.supplyPayments)) {
      return { ok: false, message: 'بنية قسم المدفوعات في النسخة غير صالحة — لم يتغير أي شيء' };
    }

    saveCompanies(snap.companies);
    saveOrders(snap.orders);
    saveCouriers(snap.couriers);
    saveSheets(snap.sheets);
    saveArchive(snap.archive || []);
    if (snap.zones !== undefined) saveZones(snap.zones);
    if (snap.settlements !== undefined) saveSettlements(snap.settlements);
    if (snap.returns !== undefined) {
      saveReturnTransactions(snap.returns);
    }
    // تقفيلات الشيتات أُزيلت (§9) — نسخ قديمة تحوي القسم تُقبل ويُتجاهل قسمها مع التنبيه.
    if (snap.companySupplies !== undefined) saveSupplies(snap.companySupplies);
    if (snap.commissionHistory !== undefined) saveCommissionHistory(snap.commissionHistory);
    if (snap.companyClosures !== undefined) saveClosures(snap.companyClosures);
    if (snap.supplyPayments !== undefined) savePayments(snap.supplyPayments);

    // إصلاح المراجع المعلقة فقط (لا مساس بالسليم): أي settlementId/supplyId لا يقابله
    // سجل يُصفَّر ليعود الأوردر للتدفق بدل أن يختفي منه للأبد، وأي معاملة
    // مرتجع بلا أوردر تُحذف. الأعداد تُذكر في الرسالة للتدقيق.
    const repair = repairDanglingReferences();
    const parts = [
      `${snap.companies.length} شركة`,
      `${snap.couriers.length} مندوب`,
      `${snap.orders.length} شحنة`,
      `${snap.sheets.length} شيت`,
      `${snap.archive?.length ?? 0} مرتجع بالأرشيف`,
    ];
    if (snap.settlements !== undefined) parts.push(`${snap.settlements.length} تسوية`);
    if (snap.returns !== undefined) parts.push(`${snap.returns.length} معاملة مرتجع`);
    if (snap.sheetClosures !== undefined) parts.push(`${snap.sheetClosures.length} تقفيل شيت (مُتجاهَل — أُزيل)`);
    if (snap.companySupplies !== undefined) parts.push(`${snap.companySupplies.length} توريد شركة`);
    if (snap.commissionHistory !== undefined) parts.push(`${snap.commissionHistory.length} سجل عمولات`);
    if (snap.companyClosures !== undefined) parts.push(`${snap.companyClosures.length} إقفال شركة`);
    if (snap.supplyPayments !== undefined) parts.push(`${snap.supplyPayments.length} دفعة`);
    if (repair.clearedSettlementRefs > 0 || repair.clearedSupplyRefs > 0 || repair.clearedClosureRefs > 0 || repair.prunedReturns > 0) {
      parts.push(
        `إصلاح: ${repair.clearedSettlementRefs} مرجع تسوية معلّق صُفّر، ${repair.clearedSupplyRefs} مرجع توريد معلّق صُفّر، ${repair.clearedClosureRefs} مرجع إقفال معلّق صُفّر، ${repair.prunedReturns} مرتجع يتيم حُذف`
      );
    }

    return { ok: true, message: `تمت الاستعادة بنجاح: ${parts.join('، ')}` };
  } catch (e) {
    logger.error('Failed to import snapshot', e);
    return { ok: false, message: 'حدث خطأ أثناء استعادة النسخة الاحتياطية' };
  }
};

// ---------- تحقق بنيوي للأقسام الاختيارية (لا يرمي — يرجع boolean) ----------

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every(x => typeof x === 'string');

const isRecordArray = (v: unknown): v is Record<string, unknown>[] => Array.isArray(v) && v.every(isObject);

const RETURN_STATUSES = ['Pending', 'Returned', 'Cancelled'];

const isReturnArray = (v: unknown): v is LocalReturnTransaction[] =>
  Array.isArray(v) &&
  v.every(
    r =>
      isObject(r) &&
      typeof r.id === 'string' &&
      typeof r.orderId === 'string' &&
      typeof r.companyName === 'string' &&
      typeof r.reason === 'string' &&
      typeof r.selectedAt === 'string' &&
      typeof r.createdAt === 'string' &&
      RETURN_STATUSES.includes(r.status as string)
  );

/**
 * يصفّر مراجع settlementId/supplyId/closureId المعلقة (لا سجل لها) ويحذف مرتجعات بلا أوردر.
 * يُستدعى بعد أي استعادة. يرجع العدادات للتدقيق.
 */
export const repairDanglingReferences = (): {
  clearedSettlementRefs: number;
  clearedSupplyRefs: number;
  clearedClosureRefs: number;
  prunedReturns: number;
} => {
  const settlements = loadSettlements();
  const ids = new Set(settlements.map(r => String((r as Record<string, unknown>).id || '')));
  const supplies = loadSupplies();
  const supplyIds = new Set(supplies.map(r => String((r as Record<string, unknown>).id || '')));
  const closures = loadClosures();
  const closureIds = new Set(closures.map(r => String((r as Record<string, unknown>).id || '')));

  let clearedSettlementRefs = 0;
  let clearedSupplyRefs = 0;
  let clearedClosureRefs = 0;
  const scrubOrders = (list: OrderItem[]): OrderItem[] =>
    list.map(o => {
      let out = o;
      if (o.settlementId && !ids.has(String(o.settlementId))) {
        clearedSettlementRefs += 1;
        logger.warn('Clearing dangling settlementId on restore', {
          waybill: o.waybill,
          settlementId: o.settlementId,
        });
        out = { ...out, settlementId: undefined };
      }
      if (out.supplyId && !supplyIds.has(String(out.supplyId))) {
        clearedSupplyRefs += 1;
        logger.warn('Clearing dangling supplyId on restore', {
          waybill: out.waybill,
          supplyId: out.supplyId,
        });
        out = { ...out, supplyId: undefined };
      }
      if (out.closureId && !closureIds.has(String(out.closureId))) {
        clearedClosureRefs += 1;
        logger.warn('Clearing dangling closureId on restore', {
          waybill: out.waybill,
          closureId: out.closureId,
        });
        out = { ...out, closureId: undefined };
      }
      return out;
    });

  const orders = scrubOrders(loadOrders());
  const archive = scrubOrders(loadArchive());
  if (clearedSettlementRefs > 0 || clearedSupplyRefs > 0 || clearedClosureRefs > 0) {
    saveOrders(orders);
    saveArchive(archive);
  }

  const knownOrderIds = new Set([...orders, ...archive].map(o => o.id));
  const returns = loadReturnTransactions();
  const kept = returns.filter(r => knownOrderIds.has(r.orderId));
  const prunedReturns = returns.length - kept.length;
  if (prunedReturns > 0) {
    logger.warn('Pruning orphan return transactions on restore', { prunedReturns });
    saveReturnTransactions(kept);
  }

  return { clearedSettlementRefs, clearedSupplyRefs, clearedClosureRefs, prunedReturns };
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
