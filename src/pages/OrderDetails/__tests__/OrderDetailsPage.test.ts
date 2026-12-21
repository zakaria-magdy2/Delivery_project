import React from 'react';
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { OrderDetailsPage } from '../OrderDetailsPage';
import type { CompanyItem, OrderItem } from '../../../types';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLDivElement | null = null;
let root: Root | null = null;

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  container = null;
  root = null;
});

// صفحة التفاصيل متزامنة بلا أي حالة تحميل: إما تعرض البيانات أو رسالة عدم
// الوجود — هذا الاختبار يثبت أن CANCELLED/OK/CR (وغيرها) تُعرض ولا تعلق.
const base = (over: Partial<OrderItem> = {}): OrderItem =>
  ({
    id: 'o1',
    waybill: 'WB-DETAIL-1',
    customerName: 'عميل',
    phone: '01000000000',
    address: 'عنوان',
    zone: 'القاهرة',
    companyName: 'شركة',
    senderName: 'راسل',
    packageType: 'طرد',
    allowOpen: true,
    codAmount: 500,
    collectedAmount: 500,
    courierName: 'مندوب',
    sheetNumber: '7',
    shippingDate: '2026-10-01',
    timeline: [{ title: 'حدث', time: '2026-10-01', user: 'النظام', notes: '' }],
    ...over,
  }) as OrderItem;

describe('OrderDetailsPage render per status (no endless loading)', () => {
  const statuses = [
    'CANCELLED',
    'OK',
    'CR',
    'BL',
    'OD',
    'COLLECTED',
    'RETURNED_TO_SENDER',
    'FOLLOW',
    'POSTPONED',
  ] as const;

  for (const status of statuses) {
    it(`يعرض بيانات الأوردر بحالة ${status} بدلا من التعليق`, () => {
      const html = renderToString(
        React.createElement(OrderDetailsPage, {
          orderId: 'o1',
          orders: [base({ status })],
          onBack: () => {},
        })
      );
      expect(html).toContain('WB-DETAIL-1');
      expect(html).not.toContain('غير موجود');
    });
  }

  it('الأوردر الغائب يعرض رسالة واضحة لا شاشة تحميل', () => {
    const html = renderToString(
      React.createElement(OrderDetailsPage, { orderId: 'missing', orders: [], onBack: () => {} })
    );
    expect(html).toContain('غير موجود');
  });

  it('يعرض المراجع المالية والمحصل الفعلي ولا يخترع أحداثا', () => {
    const html = renderToString(
      React.createElement(OrderDetailsPage, {
        orderId: 'o1',
        orders: [
          base({
            status: 'COLLECTED',
            subStatus: 'FULL',
            previousStatus: 'OK',
            holdReason: 'سبب',
            deliveredAt: '2026-10-02T10:00:00',
            deliveredByCourierName: 'مندوب',
            supplyId: 'sp-1',
            timeline: [],
          }),
        ],
        companies: [{ id: 'c1', name: 'شركة', commission: 40, createdAt: 'x' } as CompanyItem],
        couriers: [{ id: 'k1', name: 'مندوب', phone: '01', zone: 'ز', commission: 25 }],
        onBack: () => {},
      })
    );
    expect(html).toContain('مورَّدة للشركة');
    expect(html).toContain('sp-1');
    expect(html).toContain('المحصل الفعلي');
    expect(html).toContain('استحقاق الشركة');
    expect(html).toContain('لا توجد أحداث مسجلة');
  });

  it('OK order shows the exchange (r) section with a register button', () => {
    const html = renderToString(
      React.createElement(OrderDetailsPage, {
        orderId: 'o1',
        orders: [base({ status: 'OK' })],
        onBack: () => {},
        onLookupBill: async () => {
          throw new Error('NOT_FOUND');
        },
        onCreateExchange: async () => ({} as never),
      })
    );
    expect(html).toContain('(r)');
    // SSR splits JSX text with comments: (WB-DETAIL-1 + r)</button>
    expect(html).toContain('WB-DETAIL-1');
    expect(html).toContain('r)</button>');
  });

  it('non-OK order notes that r registration is for delivered orders only', () => {
    const html = renderToString(
      React.createElement(OrderDetailsPage, {
        orderId: 'o1',
        orders: [base({ status: 'OD' })],
        onBack: () => {},
        onLookupBill: async () => {
          throw new Error('NOT_FOUND');
        },
        onCreateExchange: async () => ({} as never),
      })
    );
    expect(html).toContain('(r)');
    expect(html).not.toContain('r)</button>');
  });

  it('kind selector switches fields and submits the chosen kind', async () => {
    const onCreate = vi.fn(
      async (input: {
        originalOrderId?: string;
        waybill?: string;
        kind: string;
        cashCollected?: number;
        returnAmount: number;
        replacementPrice?: number;
        notes?: string;
      }): Promise<never> => {
        void input;
        return {} as never;
      }
    );
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(
        React.createElement(OrderDetailsPage, {
          orderId: 'o1',
          orders: [base({ status: 'OK', codAmount: 1000, collectedAmount: 1000 })],
          onBack: () => {},
          onLookupBill: async () => {
            throw new Error('NOT_FOUND');
          },
          onCreateExchange: onCreate,
        })
      );
    });
    const openBtn = [...container!.querySelectorAll('button')].find(b =>
      (b.textContent || '').includes('r)')
    ) as HTMLButtonElement;
    expect(openBtn).toBeTruthy();
    await act(async () => {
      openBtn.click();
    });
    const selects = [...container!.querySelectorAll('select')] as HTMLSelectElement[];
    const sel = selects[selects.length - 1];
    expect(sel.value).toBe('PARTIAL_REMAINDER');
    // partial kind: no replacement field
    expect(container!.innerHTML).not.toContain('نفس السعر');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(sel, 'EXCHANGE_ITEM');
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(container!.innerHTML).toContain('نفس السعر');
    // fill goods value + submit
    const numInputs = [...container!.querySelectorAll('input[type="number"]')] as HTMLInputElement[];
    const inSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      inSetter.call(numInputs[0], '1000');
      numInputs[0].dispatchEvent(new Event('input', { bubbles: true }));
      numInputs[0].dispatchEvent(new Event('change', { bubbles: true }));
    });
    const confirm = [...container!.querySelectorAll('button')].find(b =>
      (b.textContent || '').includes('تأكيد التسجيل')
    ) as HTMLButtonElement;
    await act(async () => {
      confirm.click();
    });
    await act(async () => {
      await new Promise(r => setTimeout(r, 0));
    });
    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(onCreate.mock.calls[0]?.[0]).toMatchObject({
      originalOrderId: 'o1',
      kind: 'EXCHANGE_ITEM',
      returnAmount: 1000,
    });
  });
});
