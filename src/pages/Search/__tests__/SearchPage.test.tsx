import React from 'react';
import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { SearchPage } from '../SearchPage';
import type { OrderItem } from '../../../types';

// jsdom + React 19: بدون testing-library نستخدم createRoot/act مباشرة
beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLDivElement | null = null;
let root: Root | null = null;

const mk = (waybill: string, over: Partial<OrderItem> = {}): OrderItem =>
  ({
    id: `id-${waybill}`,
    waybill,
    companyName: 'شركة',
    senderName: 'راسل',
    customerName: 'عميل',
    phone: '01000000000',
    address: 'عنوان',
    zone: 'ز',
    packageType: 'طرد',
    allowOpen: true,
    codAmount: 100,
    status: 'BL',
    shippingDate: '2026-01-01',
    timeline: [],
    ...over,
  }) as OrderItem;

function setArea(value: string) {
  const area = container!.querySelector('textarea') as HTMLTextAreaElement;
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')!.set!;
  setter.call(area, value);
  area.dispatchEvent(new Event('input', { bubbles: true }));
}

async function mount(orders: OrderItem[], archiveOrders: OrderItem[]) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(React.createElement(SearchPage, { orders, archiveOrders, onViewDetails: () => {} }));
  });
}

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  container = null;
  root = null;
});

describe('SearchPage بحث شامل (نشط + أرشيف) وفصل الشركة عن الراسل', () => {
  const active = [mk('WB-ACTIVE', { status: 'OK' })];
  const archive = [
    mk('WB-SUPPLIED', { status: 'COLLECTED', supplyId: 'sp1', previousStatus: 'OK' }),
    mk('WB-SETTLED', { status: 'COLLECTED', settlementId: 'st1', previousStatus: 'OK' }),
    mk('WB-RET', { status: 'RETURNED_TO_SENDER', previousStatus: 'CR' }),
  ];

  it('يجد أوردرا مورَّدا/مسوَّى من الأرشيف مع شارة الحالة', async () => {
    await mount(active, archive);
    await act(async () => {
      setArea('WB-SUPPLIED');
    });
    const html = container!.innerHTML;
    expect(html).toContain('WB-SUPPLIED');
    expect(html).toContain('مورَّدة');
    expect(html).not.toContain('لا توجد شحنة مطابقة');
  });

  it('يجد بالمرسل مستقلا عن الشركة ويعرضهما منفصلين', async () => {
    await mount([mk('WB-X', { companyName: 'شركة ألفا', senderName: 'متجر بيتا' })], []);
    await act(async () => {
      setArea('بيتا');
    });
    const html = container!.innerHTML;
    expect(html).toContain('WB-X');
    expect(html).toContain('الشركة');
    expect(html).toContain('الراسل');
    expect(html).toContain('شركة ألفا');
    expect(html).toContain('متجر بيتا');
    expect(html).not.toContain('الشركة / الراسل');
  });

  it('لا يكرر الأوردر الموجود في القائمتين', async () => {
    const dup = mk('WB-DUP', { status: 'OK' });
    await mount([dup], [{ ...dup }]);
    await act(async () => {
      setArea('WB-DUP');
    });
    // زر البوليصة في جدول النتائج يظهر مرة واحدة (نص الـtextarea نفسه مستثنى)
    const rowButtons = [...container!.querySelectorAll('tbody button')].filter(
      b => (b.textContent || '').trim() === 'WB-DUP'
    );
    expect(rowButtons.length).toBe(1);
  });

  it('r-lookup: unmatched line resolves to a distinct return card with its original', async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    const lookup = async (bill: string) => {
      if (bill === '1234r') {
        return {
          kind: 'EXCHANGE_RETURN' as const,
          order: { id: 'o1', waybill: '1234', status: 'OK' } as Record<string, unknown>,
          exchangeReturn: {
            id: 'x1', rBillNumber: '1234r', kind: 'EXCHANGE_ITEM', returnAmount: 300, status: 'Pending',
          } as unknown as import('../../../services/serverExchanges').ExchangeReturnRecord,
        };
      }
      throw new Error('NOT_FOUND');
    };
    await act(async () => {
      root!.render(React.createElement(SearchPage, { orders: [], archiveOrders: [], onViewDetails: () => {}, onLookupBill: lookup }));
    });
    await act(async () => {
      setArea('1234r');
    });
    await act(async () => {
      await new Promise(r => setTimeout(r, 0));
    });
    const html = container!.innerHTML;
    expect(html).toContain('1234r');
    expect(html).toContain('1234');
    expect(html).toContain('Pending');
  });
});