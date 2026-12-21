import type { OrderItem } from '../types';

// عناوين الأحداث الصريحة المعتمدة في النظام (تُكتب خادميا ولا تُستنتج)
export const RETURN_EVENT_TITLE = 'إرجاع الشحنة للشركة الراسلة';
export const OFFICE_RECEIPT_TITLE = 'استلام الشحنة بالفرع';

// الحالة النهائية المعتمدة للإرجاع الفعلي — وحدها تحدد عضوية الأرشيف.
// CR/CANCELLED/FOLLOW أو علامة R لا تعني الإرجاع للشركة إطلاقا.
export const isActuallyReturned = (o: Pick<OrderItem, 'status'>): boolean =>
  o.status === 'RETURNED_TO_SENDER';

// دليل الإرجاع الفعلي: تاريخ إرجاع مسجل أو حدث إرجاع صريح في السجل.
// غيابهما معا لا يحذف الأوردر من الأرشيف بل يعلمه للمراجعة (لا تخمين تلقائيا).
export const hasReturnEvidence = (
  o: Pick<OrderItem, 'returnedAt' | 'returnedDate' | 'timeline'>
): boolean => {
  if (o.returnedAt || o.returnedDate) return true;
  return (o.timeline || []).some(t => (t.title || '').includes('إرجاع الشحنة'));
};

export const needsReturnReview = (
  o: Pick<OrderItem, 'status' | 'returnedAt' | 'returnedDate' | 'timeline'>
): boolean => isActuallyReturned(o) && !hasReturnEvidence(o);

// تاريخ الإرجاع الفعلي (الأولوية للحظة المسجلة) — فارغ إن لم يُسجل
export const getReturnDateStr = (o: Pick<OrderItem, 'returnedAt' | 'returnedDate'>): string =>
  (o.returnedAt || o.returnedDate || '').slice(0, 10);

// تاريخ استلام الشحنة في المكتب من أقدم حدث استلام صريح فقط —
// لا يُستنتج من تاريخ الشحن إطلاقا، وفارغ إن لم يُسجل
export const getOfficeReceiptDate = (o: Pick<OrderItem, 'timeline'>): string => {
  let earliest = '';
  for (const t of o.timeline || []) {
    if (t.title !== OFFICE_RECEIPT_TITLE || !t.time) continue;
    const d = String(t.time).slice(0, 10);
    if (!earliest || d < earliest) earliest = d;
  }
  return earliest;
};

// سعر الأوردر المعتمد (COD) — المفقود/غير الصالح صفر وفق قواعد البيانات الحالية
export const getArchivePrice = (o: Pick<OrderItem, 'codAmount'>): number =>
  Number(o.codAmount) || 0;

// إجمالي أسعار المعروض — كل أوردر مرة واحدة حتى مع تكرار الربط
export const sumArchivePrices = (list: Array<Pick<OrderItem, 'id' | 'codAmount'>>): number => {
  const seen = new Set<string>();
  let sum = 0;
  for (const o of list) {
    if (seen.has(o.id)) continue;
    seen.add(o.id);
    sum += getArchivePrice(o);
  }
  return Math.round(sum * 100) / 100;
};

// مسميات العرض في قوائم المرتجعات — من الحقول الفعلية فقط (status/subStatus)،
// بلا استنتاج وبلا خلط بالحالة السابقة أو سبب الإرجاع. الغائب يُعرض كما هو.
const STATUS_LABELS: Record<string, string> = {
  OK: 'تسليم',
  CR: 'رفض استلام',
  CANCELLED: 'ملغي',
  FOLLOW: 'متابعة',
  POSTPONED: 'مؤجل',
  OD: 'خارج للتسليم',
  BL: 'قبل التوزيع',
  COLLECTED: 'مورّد',
  RETURNED_TO_SENDER: 'مرتجع للشركة',
};

const SUBSTATUS_LABELS: Record<string, string> = {
  FULL: 'تسليم كامل',
  PARTIAL: 'تسليم جزئي (تجزئة)',
  SHIPPING_ONLY: 'شحن فقط',
  EXCHANGE: 'استبدال',
};

export const formatReturnStateLabel = (
  status: string | null | undefined,
  subStatus: string | null | undefined
): string => {
  const s = (status || '').trim();
  const sub = (subStatus || '').trim();
  const statusLabel = STATUS_LABELS[s] || s || '-';
  if (!sub) return statusLabel;
  const subLabel = SUBSTATUS_LABELS[sub] || sub;
  // نوع التسليم تابع لنتيجة التسليم نفسها — يُعرض معها لا بدلا منها
  return `${statusLabel} — ${subLabel}`;
};
