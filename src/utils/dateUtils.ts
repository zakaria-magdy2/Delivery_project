// دوال معالجة وتنسيق التواريخ بدقة وبدون أخطاء المناطق الزمنية (Timezones)

export const getTodayDateStr = (): string => {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

// تاريخ اليوم الحالي حسب توقيت مصر (Africa/Cairo) بصيغة YYYY-MM-DD —
// هو المرجع لفلتر "شيتات اليوم" في صفحة عودة المندوب (حدود اليوم بتوقيت مصر
// لا بتوقيت متصفح الجهاز).
export const getCairoTodayDateStr = (now: Date = new Date()): string => {
  return now.toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
};

export const formatArabicDateTime = (date: Date = new Date()): string => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const datePart = `${year}-${month}-${day}`;
  const timePart = date.toLocaleTimeString('ar-EG', {
    hour: '2-digit',
    minute: '2-digit',
  });
  return `${datePart} ${timePart}`;
};

export const formatArabicFullDate = (date: Date = new Date()): string => {
  return date.toLocaleDateString('ar-EG', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
};

// استخراج جزء التاريخ فقط بصيغة موحدة مهما كانت الصيغة المدخلة
export const toDateOnly = (value?: string | null): string => {
  if (!value) return '';
  const s = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  if (isNaN(d.getTime())) return s;
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

// هل هذا التاريخ (بأي صيغة مخزنة) يقع في اليوم التقويمي المحدد YYYY-MM-DD؟
// تُستخدم لقاعدة "شيتات اليوم فقط" — القيمة الفارغة أو التالفة لا تطابق أبدا.
export const isSameDayStr = (dateValue?: string | null, dayStr?: string | null): boolean => {
  if (!dateValue || !dayStr) return false;
  return toDateOnly(dateValue) === dayStr.trim();
};

// عرض التاريخ والوقت بشكل مقروء: يوم كذا الساعة كذا — بدون صيغ تقنية غريبة
export const formatDisplayDateTime = (value?: string | null): string => {
  if (!value) return '-';
  const s = String(value).trim();
  const d = new Date(s);
  if (isNaN(d.getTime())) return s;
  const datePart = toDateOnly(s);
  const hours = String(d.getHours()).padStart(2, '0');
  const minutes = String(d.getMinutes()).padStart(2, '0');
  if (hours === '00' && minutes === '00') return datePart;
  return `${datePart} الساعة ${hours}:${minutes}`;
};
