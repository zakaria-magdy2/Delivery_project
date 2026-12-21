import React from 'react';
import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CourierReturnPage } from '../CourierReturnPage';
import type { OrderItem, SheetItem, CourierItem } from '../../../types';

// jsdom + React 19: بدون testing-library نستخدم createRoot/act مباشرة
beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLDivElement | null = null;
let root: Root | null = null;

const couriers: CourierItem[] = [{ id: 'k1', name: 'مندوب', phone: '01', zone: 'ز', commission: 20 }];
const sheets: SheetItem[] = [
  { id: 's1', sheetNumber: '1', courierId: 'k1', courierName: 'مندوب', date: '2026-10-13', zone: 'ز', orderIds: ['o1'] },
];
const mkOrder = (waybill: string, status: OrderItem['status']): OrderItem =>
  ({
    id: `id-${waybill}`,
    waybill,
    companyName: 'شركة',
    customerName: 'عميل',
    phone: '01',
    address: 'ع',
    zone: 'ز',
    senderName: 'ر',
    packageType: 'ط',
    allowOpen: true,
    codAmount: 100,
    status,
    sheetNumber: '1',
    courierId: 'k1',
    courierName: 'مندوب',
    shippingDate: '2026-01-01',
    timeline: [],
  }) as OrderItem;

function setInput(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

async function mount(onBatchUpdateOrders: (orders: OrderItem[]) => Promise<void>) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      React.createElement(CourierReturnPage, {
        sheets,
        couriers,
        companies: [],
        orders: [mkOrder('WB-OD', 'OD')],
        currentUser: 'tester',
        onBatchUpdateOrders,
        onViewDetails: () => {},
        onTransferOrders: () => {},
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

describe('CourierReturnPage بحث الأوردر والتحديث المنفرد', () => {
  it('البحث بالبوليصة يعرض بطاقة الأوردر المنفردة', async () => {
    await mount(async () => {});
    const inputs = [...container!.querySelectorAll('input')].filter(
      i => (i.getAttribute('placeholder') || '').includes('البوليصة')
    ) as HTMLInputElement[];
    expect(inputs.length).toBe(1);
    await act(async () => {
      setInput(inputs[0], 'WB-OD');
    });
    await clickButtonContaining('بحث عن الأوردر');
    expect(container!.innerHTML).toContain('الحالية: OD');
  });

  it('البحث عن غير موجود يعرض رسالة واضحة', async () => {
    await mount(async () => {});
    const inputs = [...container!.querySelectorAll('input')].filter(
      i => (i.getAttribute('placeholder') || '').includes('البوليصة')
    ) as HTMLInputElement[];
    await act(async () => {
      setInput(inputs[0], 'WB-NOPE');
    });
    await clickButtonContaining('بحث عن الأوردر');
    expect(container!.innerHTML).toContain('لا يوجد أوردر نشط');
  });

  it('التحديث المنفرد الناجح يستدعي العملية مرة واحدة ويُعلَّم بالأخضر', async () => {
    const calls: OrderItem[][] = [];
    await mount(async (updated: OrderItem[]) => {
      calls.push(updated);
    });
    const inputs = [...container!.querySelectorAll('input')].filter(
      i => (i.getAttribute('placeholder') || '').includes('البوليصة')
    ) as HTMLInputElement[];
    await act(async () => {
      setInput(inputs[0], 'WB-OD');
    });
    await clickButtonContaining('بحث عن الأوردر');
    const selects = [...container!.querySelectorAll('select')] as HTMLSelectElement[];
    const target = selects.find(s => [...s.options].some(o => o.value === 'CR'));
    expect(target).toBeTruthy();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value')!.set!;
      setter.call(target!, 'CR');
      target!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await clickButtonContaining('تطبيق على الأوردر');
    expect(calls.length).toBe(1);
    expect(calls[0][0].status).toBe('CR');
    expect(calls[0][0].waybill).toBe('WB-OD');
    expect(container!.innerHTML).toContain('تم التحديث');
  });
});
