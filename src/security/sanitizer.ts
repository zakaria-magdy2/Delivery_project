// طبقة أمان تعقيم المدخلات والوقاية من ثغرات XSS وحقن النصوص

export const sanitizeInput = (input: unknown): string => {
  if (!input) return '';
  return String(input)
    .replace(/[<>]/g, '')
    .replace(/['";`]/g, '')
    .replace(/on\w+=/gi, '')
    .replace(/javascript:/gi, '')
    .trim();
};

export const sanitizeWaybill = (waybill: string | null | undefined): string => {
  if (!waybill) return '';
  return waybill
    .replace(/[^a-zA-Z0-9\-_]/g, '')
    .toUpperCase()
    .trim();
};

export const sanitizePhone = (phone: string | null | undefined): string => {
  if (!phone) return '';
  return phone.replace(/[^0-9+]/g, '').trim();
};

export const sanitizeNumber = (val: unknown, fallback: number = 0): number => {
  const num = Number(val);
  if (isNaN(num) || !isFinite(num) || num < 0) return fallback;
  return num;
};

export const escapeHtml = (str: string): string => {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
};
