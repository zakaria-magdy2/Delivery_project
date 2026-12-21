import { describe, it, expect } from 'vitest';
import { resolveCancelExplanation } from '../cancelReason';

describe('resolveCancelExplanation قاعدة شرح الإلغاء', () => {
  it('سبب صريح فقط → مقبول بالنص نفسه', () => {
    expect(resolveCancelExplanation('  العميل مسافر  ', '')).toEqual({ ok: true, reason: 'العميل مسافر', error: '' });
  });

  it('ملاحظة سريعة فقط → تقوم مقام السبب (لا يُطلب التكرار)', () => {
    expect(resolveCancelExplanation('', 'العميل رافض الاستلام')).toEqual({
      ok: true,
      reason: 'العميل رافض الاستلام',
      error: '',
    });
  });

  it('الاثنان معا → السبب الصريح مقدم ويُحفظ', () => {
    expect(resolveCancelExplanation('عنوان خاطئ', 'العميل رافض الاستلام')).toMatchObject({
      ok: true,
      reason: 'عنوان خاطئ',
    });
  });

  it('لا هذا ولا ذاك → مرفوض برسالة واحدة واضحة ولا يُخترع سبب', () => {
    expect(resolveCancelExplanation('', '')).toEqual({ ok: false, reason: '', error: 'للإلغاء اكتب السبب أو ملاحظة سريعة' });
    expect(resolveCancelExplanation('   ', '  ').ok).toBe(false);
  });
});
