import React from 'react';
import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { SheetsPage } from '../SheetsPage';
import type { OrderItem, CourierItem } from '../../../types';

// jsdom + React 19: بدون testing-library نستخدم createRoot/act مباشرة
beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLDivElement | null = null;
let root: Root | null = null;

const couriers: CourierItem[] = [
  { id: 'k1', name: 'مندوب أول', phone: '01', zone: 'ز', commission: 20 },
  { id: 'k2', name: 'مندوب ثان', phone: '02', zone: 'ز', commission: 20 },
];

const orders: OrderItem[] = [
  {
    id: 'o1', waybill: 'WB-OD-K1', companyName: 'شركة', customerName: 'عميل', phone: '01',
    address: 'ع', zone: 'ز', senderName: 'ر', packageType: 'ط', allowOpen: true, codAmount: 100,
    status: 'OD', courierId: 'k1', courierName: 'مندوب أول', sheetNumber: '9',
    shippingDate: '2026-01-01', timeline: [],
  } as OrderItem,
  {
    id: 'o2', waybill: 'WB-BL', companyName: 'شركة', customerName: 'عميل', phone: '01',
    address: 'ع', zone: 'ز', senderName: 'ر', packageType: 'ط', allowOpen: true, codAmount: 200,
    status: 'BL', shippingDate: '2026-01-01', timeline: [],
  } as OrderItem,
];

function setArea(value: string) {
  const area = container!.querySelector('textarea') as HTMLTextAreaElement;
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')!.set!;
  setter.call(area, value);
  area.dispatchEvent(new Event('input', { bubbles: true }));
}

async function mount() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      React.createElement(SheetsPage, {
        sheets: [],
        couriers,
        orders,
        zones: ['ز'],
        currentUser: 'tester',
        onSaveSheet: async () => {},
        onBatchUpdateOrders: async () => {},
        onTransferOrders: () => {},
        onViewOrder: () => {},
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

describe('SheetsPage إضافة شيت تعرض الحالة قبل الإسناد', () => {
  it('جدول المطابقة يعرض الحالة الحالية والمندوب الحالي لكل أوردر', async () => {
    await mount();
    await act(async () => {
      setArea('WB-OD-K1\nWB-BL');
    });
    await clickButtonContaining('إضافة البوالص');
    const html = container!.innerHTML;
    expect(html).toContain('WB-OD-K1');
    expect(html).toContain('الحالة الحالية');
    expect(html).toContain('المندوب الحالي');
    // OD مسند لمندوب أول ظاهرة قبل أي إسناد جديد
    expect(html).toContain('OD');
    expect(html).toContain('مندوب أول');
    expect(html).toContain('BL');
  });
});
