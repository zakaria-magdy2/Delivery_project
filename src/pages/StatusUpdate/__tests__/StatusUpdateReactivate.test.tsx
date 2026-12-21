import React from 'react';
import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { StatusUpdatePage } from '../StatusUpdatePage';
import type { OrderItem, CourierItem } from '../../../types';

// jsdom + React 19: بدون testing-library نستخدم createRoot/act مباشرة.
// خيارات إعادة التفعيل أُزيلت من التحديث العادي (CR ليست مكافئة للملغي):
// الملغي يُعاد توزيعه عبر شيت جديد، ومسار CR عبر الإرجاع.
beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLDivElement | null = null;
let root: Root | null = null;

const mkOrder = (waybill: string, status: OrderItem['status']): OrderItem =>
  ({
    id: `id-${waybill}`,
    waybill,
    companyName: 'شركة',
    customerName: 'عميل',
    phone: '01',
    address: 'عنوان',
    zone: 'ز',
    senderName: 'راسل',
    packageType: 'طرد',
    allowOpen: true,
    codAmount: 100,
    status,
    shippingDate: '2026-01-01',
    timeline: [],
  }) as OrderItem;

const couriers: CourierItem[] = [{ id: 'k1', name: 'مندوب', phone: '01', zone: 'ز', commission: 20 }];

function setNativeValue(el: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

async function mount() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      React.createElement(StatusUpdatePage, {
        orders: [mkOrder('WB-CR', 'CR'), mkOrder('WB-CANC', 'CANCELLED')],
        couriers,
        currentUser: 'tester',
        onSaveOrders: async () => {},
        onViewDetails: () => {},
      })
    );
  });
}

const clickButtonContaining = async (text: string) => {
  const btn = [...container!.querySelectorAll('button')].find(b => (b.textContent || '').includes(text));
  if (!btn) throw new Error(`button ${text} not found`);
  await act(async () => {
    (btn as HTMLButtonElement).click();
  });
};

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  container = null;
  root = null;
});

describe('StatusUpdatePage بلا خيارات إعادة تفعيل عامة', () => {
  it('لا توجد خيارات دمج CR مع الملغي في القائمة', async () => {
    await mount();
    const area = container!.querySelector('textarea') as HTMLTextAreaElement;
    await act(async () => {
      setNativeValue(area, 'WB-CR\nWB-CANC');
    });
    await clickButtonContaining('إضافة');
    const html = container!.innerHTML;
    expect(html).not.toContain('REACTIVATE');
    expect(html).not.toContain('إعادة تفعيل (CR/ملغي)');
    expect(html).not.toContain('إعادة تفعيل ملغي');
    expect(html).not.toContain('إعادة المحاولة لمرفوض CR');
  });
});
