import React from 'react';
import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { SheetHandoverPanel } from '../SheetHandoverPanel';
import type { CompanyItem, CourierItem, OrderItem, SheetItem } from '../../../types';

// jsdom + React 19: بدون testing-library نستخدم createRoot/act مباشرة
beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLDivElement | null = null;
let root: Root | null = null;

const sheet: SheetItem = { id: 's1', sheetNumber: '105', courierId: 'k1', courierName: 'مندوب', date: '2026-10-13', zone: 'ز', orderIds: ['o1', 'o2'] };
const companies: CompanyItem[] = [{ id: 'c1', name: 'شركة', commission: 40 } as CompanyItem];
const couriers: CourierItem[] = [{ id: 'k1', name: 'مندوب', phone: '01', zone: 'ز', commission: 25 }];
const mk = (over: Partial<OrderItem> & { id: string; waybill: string }): OrderItem =>
  ({
    companyId: 'c1', companyName: 'شركة', customerName: 'عميل', phone: '01', address: 'ع',
    zone: 'ز', senderName: 'ر', packageType: 'ط', allowOpen: true, codAmount: 100,
    status: 'OK', subStatus: 'FULL', collectedAmount: 100, courierId: 'k1', courierName: 'مندوب',
    deliveredByCourierId: 'k1', deliveredByCourierName: 'مندوب', sheetNumber: '105',
    shippingDate: '2026-10-13', timeline: [], ...over,
  }) as OrderItem;

async function mount(orders: OrderItem[]) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      React.createElement(SheetHandoverPanel, { sheet, sheetOrders: orders, companies, couriers })
    );
  });
}

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  container = null;
  root = null;
});

describe('SheetHandoverPanel ملخص العهدة', () => {
  it('العهدة = المحصل الفعلي فقط، والعمولات منفصلة (CR صفر + عمولات)', async () => {
    await mount([
      mk({ id: 'o1', waybill: 'WB-FULL' }),
      mk({ id: 'o2', waybill: 'WB-CR', status: 'CR', subStatus: undefined, codAmount: 50, collectedAmount: 0 }),
    ]);
    const html = container!.innerHTML;
    expect(html).toContain('ملخص عهدة المندوب');
    expect(html).toContain('CR');
    expect(html).toContain('مرفوض من العميل: صفر تحصيل');
    expect(html).toContain('لا يُخصم من العهدة');
    expect(html).toContain('التسجيل المالي الدائم عبر إقفال الشركة');
  });

  it('يشرح zero-collection وneeds-review بلغة مفهومة', async () => {
    await mount([
      mk({ id: 'o1', waybill: 'WB-FULL', collectedAmount: undefined }),
    ]);
    const html = container!.innerHTML;
    expect(html).toContain('بحاجة مراجعة');
    expect(html).toContain('مبلغ FULL مفقود');
  });
});
