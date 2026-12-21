import React from 'react';
import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ReturnsPage } from '../ReturnsPage';
import type { ReturnEligibleEntry } from '../../../services/serverReturns';

// jsdom + React 19: بدون testing-library نستخدم createRoot/act مباشرة
beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLDivElement | null = null;
let root: Root | null = null;

const entry = (waybill: string): ReturnEligibleEntry => ({
  order: {
    id: `id-${waybill}`,
    waybill,
    customerName: 'عميل',
    phone: '01000000000',
    companyId: null,
    companyName: 'شركة',
    courierName: null,
    sheetNumber: null,
    status: 'CANCELLED',
    subStatus: null,
    codAmount: 100,
    collectedAmount: 0,
  },
  reasons: ['CANCEL_SHIPMENT'],
  followOverdue: false,
  hasActiveReturn: false,
});

const noop = async () => [];

async function mount(
  eligible: () => Promise<ReturnEligibleEntry[]>,
  transactions: () => Promise<never[]> = noop as unknown as () => Promise<never[]>
) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      React.createElement(ReturnsPage, {
        onFetchEligible: eligible,
        onFetchTransactions: transactions,
        onCreateReturns: async () => [],
        onCompleteReturn: async () => {},
        onCompleteReturns: async () => ({ succeeded: [], failed: [] }),
        onCancelReturn: async () => {},
        onViewDetails: () => {},
      })
    );
  });
}

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  container = null;
  root = null;
});

describe('ReturnsPage تحميل المرتجعات', () => {
  it('نجاح التحميل: تعرض الأوردرات المؤهلة بلا أي خطأ', async () => {
    await mount(async () => [entry('WB-1'), entry('WB-2')]);
    const html = container!.innerHTML;
    expect(html).toContain('أوردرات تحتاج إلى إرجاع (2)');
    expect(html).toContain('WB-1');
    expect(html).not.toContain('تعذر تحميل المرتجعات');
  });

  it('فشل الاتصال: يعرض رسالة واضحة ولا يُفسَّر كقائمة فارغة', async () => {
    await mount(async () => {
      throw new Error('تعذر الاتصال بالخادم — تأكد من تشغيل السيرفر وإعادة المحاولة');
    });
    const html = container!.innerHTML;
    expect(html).toContain('تعذر تحميل المرتجعات');
    expect(html).toContain('تعذر الاتصال بالخادم');
    // لا يجب أن تظهر قائمة الأهلية أو عدّادها كأنها فارغة
    expect(html).not.toContain('أوردرات تحتاج إلى إرجاع (0)');
    expect(html).not.toContain('أوردرات تحتاج إلى إرجاع (');
  });

  it('نجاح بقائمة فارغة فعلا: لا يعرض لوحة خطأ', async () => {
    await mount(async () => []);
    const html = container!.innerHTML;
    expect(html).toContain('أوردرات تحتاج إلى إرجاع (0)');
    expect(html).not.toContain('تعذر تحميل المرتجعات');
  });
});
