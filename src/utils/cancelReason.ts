/**
 * resolveCancelExplanation — قاعدة شرح الإلغاء الواحدة للواجهتين
 * (تحديث الحالات + الشيت): سبب الإلغاء الصريح أولا، ثم الملاحظة السريعة
 * ذات المعنى. لا يُخترع سبب عند غيابهما — رسالة تحقق واحدة واضحة.
 */
export interface CancelExplanation {
  ok: boolean;
  reason: string;
  error: string;
}

export function resolveCancelExplanation(
  cancelReason?: string | null,
  quickNote?: string | null
): CancelExplanation {
  const explicit = (cancelReason || '').trim();
  const quick = (quickNote || '').trim();
  const reason = explicit || quick;
  if (!reason) {
    return { ok: false, reason: '', error: 'للإلغاء اكتب السبب أو ملاحظة سريعة' };
  }
  return { ok: true, reason, error: '' };
}
