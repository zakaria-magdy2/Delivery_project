import React from 'react';
import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CompanySupplyTab } from '../CompanySupplyTab';
import type { SupplyEligibleResult } from '../../../services/serverCompanySupplies';
import type { FinanceLedger } from '../../../services/serverFinanceLedger';
import type { CompanyItem } from '../../../types';

// jsdom + React 19: بدون testing-library نستخدم createRoot/act مباشرة
beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (window as unknown as { confirm: () => boolean }).confirm = () => true;
});

let container: HTMLDivElement | null = null;
let root: Root | null = null;

const companies = [{ id: 'c1', name: 'شركة الاختبار' } as CompanyItem];

const eligible: SupplyEligibleResult = {
  companyId: 'c1',
  companyName: 'شركة الاختبار',
  orders: [
    {
      id: 'o1', waybill: 'WB-A', customerName: 'عميل', sheetNumber: 'S1', courierName: 'مندوب',
      status: 'OK', subStatus: 'FULL', codAmount: 100, collectedAmount: 100,
      outcome: 'FULL', proceeds: 100, commissionEntitlement: 40, courierPayable: 25,
      attributedCourierId: 'k1', attributedCourierName: 'مندوب',
      inclusionReason: 'FULL', needsReview: false,
    },
    {
      id: 'o2', waybill: 'WB-B', customerName: 'عميل', sheetNumber: 'S2', courierName: 'مندوب',
      status: 'OK', subStatus: 'PARTIAL', codAmount: 100, collectedAmount: 60,
      outcome: 'PARTIAL', proceeds: 60, commissionEntitlement: 40, courierPayable: 25,
      attributedCourierId: 'k1', attributedCourierName: 'مندوب',
      inclusionReason: 'PARTIAL', needsReview: false,
    },
  ],
  totals: {
    ordersCount: 2, proceedsTotal: 160, commissionAccruedTotal: 80,
    courierPayableTotal: 50, reviewCount: 0, sheetNumbers: ['S1', 'S2'],
  },
};

const ledger: FinanceLedger = {
  entries: [],
  period: {
    from: '2026-10-13', to: '2026-10-13', proceedsSupplied: 0, cashReceived: 0,
    cashOutstanding: 0, commissionAccrued: 0, legacySettledNet: 0, legacyCommission: 0,
    supplyCount: 0, voidedSupplyCount: 0, legacyCount: 0, closureCount: 0,
  },
  current: {
    outstandingProceeds: 160, outstandingCommission: 80, awaitingSupplyCount: 2,
    cashOutstandingTotal: 0, commissionAccruedTotal: 0,
  },
  gaps: [],
};

function setSelectValue(sel: HTMLSelectElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value')!.set!;
  setter.call(sel, value);
  sel.dispatchEvent(new Event('change', { bubbles: true }));
}

async function mount() {
  const create = vi.fn(
    async (input: {
      orderIds: string[];
      amountReceived?: number;
      discrepancyReason?: string;
      notes?: string;
    }): Promise<{ supply: Record<string, unknown>; suppliedOrderIds: string[] }> => ({
      supply: { id: 'sp1' },
      suppliedOrderIds: input.orderIds,
    })
  );
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      React.createElement(CompanySupplyTab, {
        companies,
        onEligibleSupplyOrders: async () => eligible,
        onCreateSupply: create,
        onVoidSupply: async () => ({}),
        onFinanceLedger: async () => ledger,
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

describe('CompanySupplyTab تبويب توريد الشركات', () => {
  it('اختيار الشركة يعرض البطاقات والمؤهل مجمعا بالشيت', async () => {
    await mount();
    const sel = container!.querySelector('select') as HTMLSelectElement;
    await act(async () => {
      setSelectValue(sel, 'c1');
    });
    const html = container!.innerHTML;
    expect(html).toContain('متحصلات معلقة الآن');
    expect(html).toContain('WB-A');
    expect(html).toContain('WB-B');
    expect(html).toContain('شيت S1');
    expect(html).toContain('شيت S2');
    // CR ليست متحصلات — تنبيه المبدأ ظاهر
    expect(html).toContain('CR ليست متحصلات');
  });

  it('التحديد يفتح التأكيد بالمجاميع، والتأكيد يستدعي الإنشاء بالمحدد فقط', async () => {
    const create = await mount();
    const sel = container!.querySelector('select') as HTMLSelectElement;
    await act(async () => {
      setSelectValue(sel, 'c1');
    });
    // أول checkbox بعد الهيدر — نحدد أوردر WB-A فقط
    const boxes = [...container!.querySelectorAll('input[type="checkbox"]')] as HTMLInputElement[];
    const orderBoxes = boxes.filter(b => {
      const row = b.closest('tr');
      return row && row.innerHTML.includes('WB-A');
    });
    expect(orderBoxes.length).toBe(1);
    await act(async () => {
      orderBoxes[0].click();
    });
    const reviewBtn = [...container!.querySelectorAll('button')].find(b =>
      (b.textContent || '').includes('مراجعة وتوريد المحدد (1)')
    ) as HTMLButtonElement;
    expect(reviewBtn).toBeTruthy();
    await act(async () => {
      reviewBtn.click();
    });
    expect(container!.innerHTML).toContain('المتحصلات: 100');
    const confirmBtn = [...container!.querySelectorAll('button')].find(b =>
      (b.textContent || '').includes('تأكيد التوريد')
    ) as HTMLButtonElement;
    await act(async () => {
      confirmBtn.click();
    });
    expect(create).toHaveBeenCalledTimes(1);
    const firstCall = create.mock.calls[0]?.[0] as Record<string, unknown> | undefined;
    expect(firstCall).toMatchObject({ orderIds: ['o1'] });
  });

  it('اختيار إقفال ساري يمرر closureId مع التوريد', async () => {
    const create = vi.fn(
      async (input: {
        orderIds: string[];
        amountReceived?: number;
        discrepancyReason?: string;
        notes?: string;
        closureId?: string;
      }): Promise<{ supply: Record<string, unknown>; suppliedOrderIds: string[] }> => ({
        supply: { id: 'sp1' },
        suppliedOrderIds: input.orderIds,
      })
    );
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(
        React.createElement(CompanySupplyTab, {
          companies,
          onEligibleSupplyOrders: async () => eligible,
          onCreateSupply: create,
          onVoidSupply: async () => ({}),
          onListOpenClosures: async () => [
            { id: 'cc1', periodFrom: '2026-10-01', periodTo: '2026-10-13', companyNet: 60, status: 'Open' },
          ],
          onFinanceLedger: async () => ledger,
          onViewDetails: () => {},
        })
      );
    });
    const sel = container!.querySelector('select') as HTMLSelectElement;
    await act(async () => {
      setSelectValue(sel, 'c1');
    });
    const boxes = [...container!.querySelectorAll('input[type="checkbox"]')] as HTMLInputElement[];
    const orderBoxes = boxes.filter(b => {
      const row = b.closest('tr');
      return row && row.innerHTML.includes('WB-A');
    });
    await act(async () => {
      orderBoxes[0].click();
    });
    const reviewBtn = [...container!.querySelectorAll('button')].find(b =>
      (b.textContent || '').includes('مراجعة وتوريد المحدد (1)')
    ) as HTMLButtonElement;
    await act(async () => {
      reviewBtn.click();
    });
    const selects = [...container!.querySelectorAll('select')] as HTMLSelectElement[];
    const closureSel = selects.find(s => [...s.options].some(o => o.value === 'cc1'));
    expect(closureSel).toBeTruthy();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value')!.set!;
      setter.call(closureSel!, 'cc1');
      closureSel!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const confirmBtn = [...container!.querySelectorAll('button')].find(b =>
      (b.textContent || '').includes('تأكيد التوريد')
    ) as HTMLButtonElement;
    await act(async () => {
      confirmBtn.click();
    });
    expect(create).toHaveBeenCalledTimes(1);
    const firstCall = create.mock.calls[0]?.[0] as Record<string, unknown> | undefined;
    expect(firstCall).toMatchObject({ orderIds: ['o1'], closureId: 'cc1' });
  });
});
