import { describe, it, expect } from 'vitest';
import type { OrderItem } from '../../types';
import {
  isActuallyReturned,
  hasReturnEvidence,
  needsReturnReview,
  getReturnDateStr,
  getOfficeReceiptDate,
  getArchivePrice,
  sumArchivePrices,
  formatReturnStateLabel,
} from '../returnArchive';

const base = (over: Partial<OrderItem> = {}): OrderItem =>
  ({
    id: 'o1',
    waybill: 'TG7395346',
    status: 'RETURNED_TO_SENDER',
    subStatus: null,
    previousStatus: null,
    codAmount: 480,
    timeline: [],
    ...over,
  }) as OrderItem;

describe('عضوية أرشيف المرتجعات', () => {
  it('الحالة النهائية وحدها تحدد العضوية — CR/CANCELLED/FOLLOW ليست إرجاعا', () => {
    expect(isActuallyReturned(base({ status: 'RETURNED_TO_SENDER' }))).toBe(true);
    for (const s of ['CR', 'CANCELLED', 'FOLLOW', 'OK', 'COLLECTED', 'OD', 'BL'] as const) {
      expect(isActuallyReturned(base({ status: s }))).toBe(false);
    }
  });

  it('انحدار TG7395346: subStatus تسليم قديم لا يغير العضوية ولا يُقرأ كنتيجة إرجاع', () => {
    const o = base({ status: 'RETURNED_TO_SENDER', subStatus: 'FULL', previousStatus: 'CR' });
    expect(isActuallyReturned(o)).toBe(true);
    // الحالة المعروضة قبل الإرجاع هي previousStatus لا subStatus
    expect(o.previousStatus).toBe('CR');
    expect(o.subStatus).not.toBe('CR');
  });

  it('المعلق للتنفيذ ليس عضوا حتى مع CR', () => {
    expect(isActuallyReturned(base({ status: 'CR' }))).toBe(false);
  });
});

describe('دليل الإرجاع والمراجعة', () => {
  it('تاريخ الإرجاع دليل كافٍ', () => {
    expect(hasReturnEvidence(base({ returnedAt: '2026-10-12 15:22' }))).toBe(true);
    expect(hasReturnEvidence(base({ returnedDate: '2026-10-12' }))).toBe(true);
  });

  it('حدث الإرجاع الصريح دليل حتى بلا تاريخ', () => {
    expect(
      hasReturnEvidence(
        base({ timeline: [{ title: 'إرجاع الشحنة للشركة الراسلة', time: '2026-10-12' }] as never })
      )
    ).toBe(true);
  });

  it('بلا أي دليل → يحتاج مراجعة ولا يُحذف ولا يُعدَّل', () => {
    const o = base({ returnedAt: undefined, returnedDate: undefined, timeline: [] });
    expect(hasReturnEvidence(o)).toBe(false);
    expect(needsReturnReview(o)).toBe(true);
  });

  it('الدليل الكامل → لا مراجعة', () => {
    expect(needsReturnReview(base({ returnedAt: '2026-10-12 15:22' }))).toBe(false);
  });
});

describe('التواريخ المعروضة', () => {
  it('تاريخ الإرجاع يفضل اللحظة المسجلة ولا يُستنتج', () => {
    expect(getReturnDateStr(base({ returnedAt: '2026-10-12 15:22', returnedDate: '2026-10-11' }))).toBe(
      '2026-10-12'
    );
    expect(getReturnDateStr(base({ returnedDate: '2026-10-11' }))).toBe('2026-10-11');
    expect(getReturnDateStr(base({}))).toBe('');
  });

  it('استلام المكتب من أقدم حدث صريح فقط — لا من الشحن', () => {
    const o = base({
      shippingDate: '2026-10-01',
      timeline: [
        { title: 'تحديث الحالة إلى OD', time: '2026-10-05' },
        { title: 'استلام الشحنة بالفرع', time: '2026-10-03' },
        { title: 'استلام الشحنة بالفرع', time: '2026-10-02' },
      ] as never,
    });
    expect(getOfficeReceiptDate(o)).toBe('2026-10-02');
    expect(getOfficeReceiptDate(base({ shippingDate: '2026-10-01' }))).toBe('');
  });
});

describe('إجمالي الأسعار', () => {
  it('كل أوردر مرة واحدة — بلا تكرار وبلا اختلاق', () => {
    const a = base({ id: 'a', codAmount: 500 });
    const b = base({ id: 'b', codAmount: 300 });
    expect(sumArchivePrices([a, b, a, { ...b }])).toBe(800);
  });

  it('السعر المفقود صفر — لا قيمة بديلة', () => {
    expect(getArchivePrice(base({ codAmount: undefined }))).toBe(0);
    expect(sumArchivePrices([base({ id: 'x', codAmount: undefined })])).toBe(0);
  });

  it('يُحسب من القائمة المعطاة فقط (المعروض بعد الفلاتر)', () => {
    expect(sumArchivePrices([base({ id: 'a', codAmount: 500 })])).toBe(500);
  });
});

describe('مسميات حالة الأوردر ونوع التسليم (عرض فقط)', () => {
  it('يعرض الحالة والنوع معا من القيم الفعلية', () => {
    expect(formatReturnStateLabel('OK', 'PARTIAL')).toBe('تسليم — تسليم جزئي (تجزئة)');
    expect(formatReturnStateLabel('OK', 'EXCHANGE')).toBe('تسليم — استبدال');
    expect(formatReturnStateLabel('OK', 'SHIPPING_ONLY')).toBe('تسليم — شحن فقط');
    expect(formatReturnStateLabel('OK', 'FULL')).toBe('تسليم — تسليم كامل');
    expect(formatReturnStateLabel('CANCELLED', null)).toBe('ملغي');
    expect(formatReturnStateLabel('CR', null)).toBe('رفض استلام');
  });

  it('الغائب يُعرض كما هو بلا تخمين', () => {
    expect(formatReturnStateLabel('OK', null)).toBe('تسليم');
    expect(formatReturnStateLabel('OK', undefined)).toBe('تسليم');
    expect(formatReturnStateLabel('CANCELLED', undefined)).toBe('ملغي');
    expect(formatReturnStateLabel('', null)).toBe('-');
    expect(formatReturnStateLabel('OD', 'WEIRD')).toBe('خارج للتسليم — WEIRD');
  });
});
