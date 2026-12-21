import React from 'react';
import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CompanyDetails } from '../CompanyDetails';
import type { CompanyItem } from '../../../types';

// jsdom + React 19: بدون testing-library نستخدم createRoot/act مباشرة
beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLDivElement | null = null;
let root: Root | null = null;

const company = { id: 'c1', name: 'كعبو', commission: 55, createdAt: '2026-01-05' } as CompanyItem;

async function mount(history: Record<string, unknown>[], onBack = vi.fn()) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      React.createElement(CompanyDetails, {
        company,
        onFetchHistory: async () => history,
        onBack,
      })
    );
  });
  return onBack;
}

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  container = null;
  root = null;
});

describe('CompanyDetails تفاصيل الشركة وسجل العمولات', () => {
  it('تعرض البيانات الحالية (عمولة + تاريخ إنشاء) والسجل زمنيا', async () => {
    await mount([
      { id: 'h2', previousCommission: 40, newCommission: 55, effectiveDate: '2026-10-02', changedBy: 'admin', createdAt: '2026-10-02T10:00:00' },
      { id: 'h1', previousCommission: 30, newCommission: 40, effectiveDate: '2026-09-01', changedBy: 'admin', createdAt: '2026-09-01T10:00:00' },
    ]);
    const html = container!.innerHTML;
    expect(html).toContain('كعبو');
    expect(html).toContain('55');
    expect(html).toContain('2026-01-05');
    expect(html).toContain('40');
    expect(html).toContain('لا يعيد حساب أي إقفال');
  });

  it('بلا سجل يعرض رسالة واضحة لا قائمة فارغة مجهولة', async () => {
    await mount([]);
    expect(container!.innerHTML).toContain('لا توجد تغييرات مسجلة');
  });

  it('زر الرجوع يعمل', async () => {
    const onBack = await mount([]);
    const btn = [...container!.querySelectorAll('button')].find(b => (b.textContent || '').includes('رجوع'));
    await act(async () => {
      (btn as HTMLButtonElement).click();
    });
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
