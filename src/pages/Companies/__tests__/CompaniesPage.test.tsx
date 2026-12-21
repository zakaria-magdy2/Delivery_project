import React from 'react';
import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CompaniesPage } from '../CompaniesPage';
import type { CompanyItem } from '../../../types';

// jsdom + React 19: بدون testing-library نستخدم createRoot/act مباشرة
beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLDivElement | null = null;
let root: Root | null = null;

const companies: CompanyItem[] = [{ id: 'c1', name: 'كعبو' } as CompanyItem];

async function mount(onDeleteCompany: (id: string) => Promise<void>) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      React.createElement(CompaniesPage, {
        companies,
        onAddCompany: async () => {},
        onDeleteCompany,
        onUpdateCompany: async () => {},
        onCompanyCommissionHistory: async () => [],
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

const clickText = async (text: string) => {
  const btn = [...container!.querySelectorAll('button')].find(b => (b.textContent || '').trim() === text);
  expect(btn).toBeTruthy();
  await act(async () => {
    (btn as HTMLButtonElement).click();
  });
};

describe('CompaniesPage حذف الشركة بحوار تأكيد', () => {
  it('زر الحذف يفتح الحوار ولا يحذف قبل التأكيد', async () => {
    const onDelete = vi.fn(async (_id: string) => {});
    await mount(onDelete);
    await clickText('حذف');
    expect(container!.innerHTML).toContain('هل أنت متأكد من الحذف؟');
    expect(onDelete).not.toHaveBeenCalled();
  });

  it('الإلغاء يغلق بلا أي حذف', async () => {
    const onDelete = vi.fn(async (_id: string) => {});
    await mount(onDelete);
    await clickText('حذف');
    await clickText('إلغاء');
    expect(onDelete).not.toHaveBeenCalled();
    expect(container!.innerHTML).not.toContain('هل أنت متأكد من الحذف؟');
  });

  it('التأكيد يستدعي الحذف مرة واحدة بالمعرف الصحيح', async () => {
    const onDelete = vi.fn(async (_id: string) => {});
    await mount(onDelete);
    await clickText('حذف');
    await clickText('تأكيد الحذف');
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onDelete).toHaveBeenCalledWith('c1');
    expect(container!.innerHTML).toContain('تم حذف شركة [كعبو] بنجاح');
  });

  it('الحذف المرفوض يعرض رسالة الخادم ولا يحذف بصمت', async () => {
    const onDelete = vi.fn(async (_id: string) => {
      throw new Error('لا يمكن حذف الشركة لأنها مرتبطة بأوردرات موجودة. يجب تصفية أوردراتها أولًا');
    });
    await mount(onDelete);
    await clickText('حذف');
    await clickText('تأكيد الحذف');
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(container!.innerHTML).toContain('فشل حذف الشركة: لا يمكن حذف الشركة لأنها مرتبطة بأوردرات موجودة');
  });

  it('تغيير العمولة يظهر حقل السبب ويمرره مع الحفظ', async () => {
    const onUpdate = vi.fn(async (_id: string, _u: unknown) => {});
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(
        React.createElement(CompaniesPage, {
          companies: [{ id: 'c1', name: 'شركة', commission: 40 } as CompanyItem],
          onAddCompany: async () => {},
          onDeleteCompany: async () => {},
          onUpdateCompany: onUpdate,
          onCompanyCommissionHistory: async () => [],
        })
      );
    });
    await clickText('تعديل');
    // أول حقل رقمي في نموذج الإنشاء — المطلوب حقل العمولة داخل صف التعديل بالجدول
    const numInput = container!.querySelector('table input[type="number"]') as HTMLInputElement;
    expect(numInput).toBeTruthy();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(numInput, '55');
      numInput.dispatchEvent(new Event('input', { bubbles: true }));
      numInput.dispatchEvent(new Event('change', { bubbles: true }));
    });
    // حقل السبب يظهر فقط عند اختلاف العمولة
    expect(container!.innerHTML).toContain('سبب تغيير العمولة');
    const reasonInput = [...container!.querySelectorAll('input[type="text"]')].find(i =>
      (i.getAttribute('placeholder') || '').includes('سبب تغيير العمولة')
    ) as HTMLInputElement;
    await act(async () => {
      setter.call(reasonInput, 'اتفاق جديد');
      reasonInput.dispatchEvent(new Event('input', { bubbles: true }));
      reasonInput.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await clickText('حفظ');
    expect(onUpdate).toHaveBeenCalledTimes(1);
    expect(onUpdate.mock.calls[0]?.[1]).toMatchObject({ commission: 55, commissionReason: 'اتفاق جديد' });
  });
});
