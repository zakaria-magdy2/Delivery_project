import React from 'react';
import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CompanyClosureTab } from '../CompanyClosureTab';
import type { CompanyItem } from '../../../types';

// jsdom + React 19: بدون testing-library نستخدم createRoot/act مباشرة
beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLDivElement | null = null;
let root: Root | null = null;

const companies = [{ id: 'c1', name: 'شركة الاختبار' } as CompanyItem];

const eligible = {
  companyId: 'c1',
  companyName: 'شركة الاختبار',
  orders: [
    {
      id: 'o1', waybill: 'WB-A', customerName: 'عميل', sheetNumber: 'S1',
      status: 'OK', subStatus: 'FULL', codAmount: 100, collectedAmount: 100, deliveredAt: '2026-10-13T10:00:00',
      outcome: 'FULL', proceeds: 100, commissionEntitlement: 40, commissionSource: 'company:40',
      courierPayable: 25,
      attributedCourierId: 'k1', attributedCourierName: 'مندوب', needsReview: false,
    },
  ],
  totals: { ordersCount: 1, proceedsTotal: 100, commissionTotal: 40, courierTotal: 25, officeNet: 15, companyNet: 60, reviewCount: 0, sheetNumbers: ['S1'] },
  sheetGroups: [
    { sheetNumber: 'S1', ordersCount: 1, proceedsTotal: 100, commissionTotal: 40, companyNet: 60 },
  ],
  excluded: [
    { id: 'o2', waybill: 'WB-X', status: 'OD', reason: 'غير مسلَّم — الحالة [OD] ليست OK/CR' },
  ],
};

const statement = {
  companyId: 'c1',
  companyName: 'شركة الاختبار',
  opening: { balance: 0, note: 'لا يوجد رصيد مرحّل' },
  orderingNote: 'الترتيب بتاريخ الحدث',
  events: [
    {
      seq: 1, date: '2026-10-13T10:00:00', kind: 'closure' as const, refId: 'cc1',
      label: 'إقفال 2026-10-01 → 2026-10-13 — 1 أوردر', amount: 60,
      direction: 'TO_COMPANY' as const, running: 60, actor: 'admin', reason: null, reference: null,
      detail: { companyNet: 60, commissionSource: 'company:40 ×1 (= 40)' },
    },
  ],
  closing: { balance: 60, openCount: 1, voidCount: 0 },
  totals: {
    openCount: 1, voidCount: 0, owedToCompany: 60, owedByCompany: 0, paidToCompany: 20,
    receivedFromCompany: 0, suppliedViaOrders: 0, remainingToCompany: 40, remainingFromCompany: 0,
    commissionTotal: 40, courierTotal: 25, officeNetTotal: 15,
  },
};

const account = {
  closures: [
    {
      id: 'cc1', companyId: 'c1', companyName: 'شركة الاختبار', periodFrom: '2026-10-01', periodTo: '2026-10-13',
      ordersCount: 1, proceedsTotal: 100, commissionTotal: 40, courierTotal: 25, officeNet: 15, companyNet: 60,
      status: 'Open',
      balance: { paidToCompany: 20, paidFromCompany: 0, paidViaSupplies: 0, remaining: 40, paymentCount: 1 },
      payments: [
        { id: 'p1', direction: 'TO_COMPANY', amount: 20, paidAt: '2026-10-13', status: 'Completed' },
      ],
      linkedSupplies: [],
    },
  ],
  totals: {
    openCount: 1, voidCount: 0, owedToCompany: 60, owedByCompany: 0, paidToCompany: 20,
    receivedFromCompany: 0, suppliedViaOrders: 0, remainingToCompany: 40, remainingFromCompany: 0,
    commissionTotal: 40, courierTotal: 25, officeNetTotal: 15,
  },
};

function setSelectValue(sel: HTMLSelectElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value')!.set!;
  setter.call(sel, value);
  sel.dispatchEvent(new Event('change', { bubbles: true }));
}

async function mount() {
  const create = vi.fn(
    async (input: { orderIds: string[]; from?: string; to?: string; notes?: string }): Promise<{ closure: Record<string, unknown>; closedOrderIds: string[] }> => ({
      closure: { id: 'cc9' },
      closedOrderIds: input.orderIds,
    })
  );
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      React.createElement(CompanyClosureTab, {
        companies,
        onEligibleClosureOrders: async () => eligible,
        onCreateClosure: create,
        onVoidClosure: async () => ({}),
        onCreatePayment: async () => ({
          payment: {},
          balance: { companyNet: 60, paidToCompany: 0, paidFromCompany: 0, paidViaSupplies: 0, remaining: 60, paymentCount: 0 },
        }),
        onVoidPayment: async () => ({ payment: {}, balance: {} }),
        onClosureAccount: async () => account,
        onClosureStatement: async () => statement,
        onViewDetails: () => {},
      })
    );
  });
  return create;
}

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  container = null;
  root = null;
});

describe('CompanyClosureTab تبويب إقفال الشركات', () => {
  it('اختيار الشركة يعرض المؤهل والحساب باتجاهات صريحة', async () => {
    await mount();
    const sel = container!.querySelectorAll('select')[0] as HTMLSelectElement;
    await act(async () => {
      setSelectValue(sel, 'c1');
    });
    const html = container!.innerHTML;
    expect(html).toContain('WB-A');
    expect(html).toContain('مستحق للشركة (المكتب مدين)');
    expect(html).toContain('المتبقي للشركة');
    expect(html).toContain('دفعة نقدية');
    expect(html).toContain('→ للشركة');
    // مجاميع الشيت + المستبعد بسبب + الكشف الزمني + فصل عمولة المكتب
    expect(html).toContain('متحصلات 100 ج.م');
    expect(html).toContain('WB-X');
    expect(html).toContain('غير مسلَّم');
    expect(html).toContain('كشف الحساب الزمني المدقق');
    expect(html).toContain('company:40');
    expect(html).toContain('صافي عمولة المكتب بعد المناديب');
    expect(html).toContain('مستحق المناديب (مصروف المكتب)');
  });

  it('إنشاء إقفال يعرض التأكيد بالمجاميع ويستدعي مرة واحدة', async () => {
    const create = await mount();
    const sel = container!.querySelectorAll('select')[0] as HTMLSelectElement;
    await act(async () => {
      setSelectValue(sel, 'c1');
    });
    const boxes = [...container!.querySelectorAll('input[type="checkbox"]')] as HTMLInputElement[];
    await act(async () => {
      boxes[0].click();
    });
    const reviewBtn = [...container!.querySelectorAll('button')].find(b =>
      (b.textContent || '').includes('مراجعة وإقفال المحدد (1)')
    ) as HTMLButtonElement;
    expect(reviewBtn).toBeTruthy();
    await act(async () => {
      reviewBtn.click();
    });
    expect(container!.innerHTML).toContain('الصافي: 60');
    const confirmBtn = [...container!.querySelectorAll('button')].find(b =>
      (b.textContent || '').includes('تأكيد الإقفال')
    ) as HTMLButtonElement;
    await act(async () => {
      confirmBtn.click();
    });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0]?.[0]).toMatchObject({ orderIds: ['o1'] });
  });
});
