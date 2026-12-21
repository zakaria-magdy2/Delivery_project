import { describe, it, expect } from 'vitest';
import { classifyOutcome, computeOrderFinance, aggregateCompanyFinance, buildPerformance } from '../finance';
import { resolvePreset } from '../serverAccounting';
import type { OrderItem } from '../../types';

const makeOrder = (overrides: Partial<OrderItem> = {}): OrderItem => ({
  id: `id-${Math.random()}`,
  waybill: 'WB-X',
  companyId: 'c1',
  companyName: 'HCo',
  customerName: 'عميل',
  phone: '01000000000',
  address: 'عنوان',
  zone: 'ز',
  senderName: 'راسل',
  packageType: 'طرد',
  allowOpen: true,
  codAmount: 500,
  collectedAmount: 500,
  status: 'OK',
  subStatus: 'FULL',
  courierId: 'k1',
  courierName: 'مندوب',
  shippingDate: '2026-01-01',
  timeline: [],
  ...overrides,
});

const companies = [{ id: 'c1', name: 'HCo', commission: 25, createdAt: 'x' }];
const couriers = [{ id: 'k1', name: 'مندوب', phone: '0', zone: 'ز', commission: 10 }];

describe('finance mirror — same rules as server', () => {
  it('classifies every status explicitly', () => {
    expect(classifyOutcome({ status: 'OK', subStatus: 'FULL' })).toBe('FULL');
    expect(classifyOutcome({ status: 'OK', subStatus: 'SHIPPING_ONLY' })).toBe('SHIPPING_ONLY');
    expect(classifyOutcome({ status: 'OK', subStatus: 'PARTIAL' })).toBe('PARTIAL');
    expect(classifyOutcome({ status: 'OK', subStatus: 'EXCHANGE' })).toBe('EXCHANGE');
    expect(classifyOutcome({ status: 'CR', subStatus: null })).toBe('CR');
    expect(classifyOutcome({ status: 'CANCELLED', subStatus: null })).toBe('CANCELLED');
    expect(classifyOutcome({ status: 'COLLECTED', subStatus: 'PARTIAL' })).toBe('PARTIAL');
    expect(classifyOutcome({ status: 'RETURNED_TO_SENDER', subStatus: null, previousStatus: 'CR' })).toBe(
      'CR'
    );
    for (const s of ['BL', 'OD', 'POSTPONED', 'FOLLOW', 'NOPE']) {
      expect(classifyOutcome({ status: s, subStatus: null })).toBe('NON_FINANCIAL');
    }
  });

  it('CR with zero collection earns both commissions (parity with server)', () => {
    const f = computeOrderFinance(
      makeOrder({ status: 'CR', subStatus: undefined, collectedAmount: 0, codAmount: 400 }),
      companies,
      couriers
    );
    expect(f.outcome).toBe('CR');
    expect(f.commissionable).toBe(true);
    expect(f.collected).toBe(0);
    expect(f.companyCommission).toBe(25);
    expect(f.courierCommission).toBe(10);
    expect(f.companyDue).toBe(-25);
  });

  it('FULL with missing collection counts zero and flags review (parity)', () => {
    const f = computeOrderFinance(
      makeOrder({ subStatus: 'FULL', collectedAmount: undefined, codAmount: 1000 }),
      companies,
      couriers
    );
    expect(f.outcome).toBe('FULL');
    expect(f.collected).toBe(0);
    expect(f.companyCommission).toBe(25);
    expect(f.needsReview).toBe(true);
  });

  it('EXCHANGE with negative collection preserves the sign (parity)', () => {
    const f = computeOrderFinance(
      makeOrder({ subStatus: 'EXCHANGE', codAmount: 300, collectedAmount: -200 }),
      companies,
      couriers
    );
    expect(f.collected).toBe(-200);
    expect(f.companyCommission).toBe(25);
    expect(f.courierCommission).toBe(10);
    expect(f.companyDue).toBe(-225);
  });

  it('EXCHANGE without replacement price falls back to original COD (parity)', () => {
    const f = computeOrderFinance(
      makeOrder({ subStatus: 'EXCHANGE', codAmount: 460, collectedAmount: undefined }),
      companies,
      couriers
    );
    expect(f.outcome).toBe('EXCHANGE');
    expect(f.collected).toBe(460);
    const zero = computeOrderFinance(
      makeOrder({ subStatus: 'EXCHANGE', codAmount: 460, collectedAmount: 0 }),
      companies,
      couriers
    );
    expect(zero.collected).toBe(0);
  });

  it('attribution prefers recorded deliverer; missing courier flagged', () => {
    const rec = computeOrderFinance(
      makeOrder({ deliveredByCourierId: 'k9', deliveredByCourierName: 'قديم' }),
      companies,
      couriers
    );
    expect(rec.attributedCourierId).toBe('k9');
    expect(rec.attributionSource).toBe('recorded');

    const none = computeOrderFinance(
      makeOrder({ courierId: undefined, courierName: undefined }),
      companies,
      couriers
    );
    expect(none.attributionSource).toBe('none');
    expect(none.needsReview).toBe(true);
  });

  it('aggregation reconciles exactly like the server fixture', () => {
    const items = [
      {
        id: 'a',
        finance: computeOrderFinance(
          makeOrder({ subStatus: 'FULL', collectedAmount: 1000, codAmount: 1000 }),
          companies,
          couriers
        ),
      },
      {
        id: 'b',
        finance: computeOrderFinance(
          makeOrder({ subStatus: 'PARTIAL', collectedAmount: 200, codAmount: 500 }),
          companies,
          couriers
        ),
      },
      {
        id: 'c',
        finance: computeOrderFinance(
          makeOrder({ status: 'CR', subStatus: undefined, collectedAmount: 0 }),
          companies,
          couriers
        ),
      },
    ];
    const t = aggregateCompanyFinance('c1', 'HCo', items);
    expect(t.ordersCount).toBe(3);
    expect(t.crCount).toBe(1);
    expect(t.commissionableCount).toBe(3);
    expect(t.collectedTotal).toBe(1200);
    expect(t.companyCommissionTotal).toBe(75);
    expect(t.courierPayoutsTotal).toBe(30);
    expect(t.companyDue).toBe(1125);
    expect(t.officeNet).toBe(45);
  });
});

describe('buildPerformance — documented denominators', () => {
  const agg = aggregateCompanyFinance('c1', 'HCo', [
    {
      id: 'a',
      finance: computeOrderFinance(
        makeOrder({ subStatus: 'FULL', collectedAmount: 500 }),
        companies,
        couriers
      ),
    },
    {
      id: 'b',
      finance: computeOrderFinance(
        makeOrder({ subStatus: 'PARTIAL', collectedAmount: 100, codAmount: 400 }),
        companies,
        couriers
      ),
    },
    {
      id: 'c',
      finance: computeOrderFinance(
        makeOrder({ status: 'CR', subStatus: undefined, collectedAmount: 0 }),
        companies,
        couriers
      ),
    },
    {
      id: 'd',
      finance: computeOrderFinance(
        makeOrder({ status: 'CANCELLED', subStatus: undefined, collectedAmount: 0 }),
        companies,
        couriers
      ),
    },
  ]);

  it('computes rates with fixed denominators and null on empty', () => {
    const { companies: perf } = buildPerformance([
      {
        ...agg,
        orders: [
          { id: 'a', outcome: 'FULL', sheetNumber: '1', settlementId: null },
          { id: 'b', outcome: 'PARTIAL', sheetNumber: '1', settlementId: null },
          { id: 'c', outcome: 'CR', sheetNumber: '1', settlementId: null },
          { id: 'd', outcome: 'CANCELLED', sheetNumber: '1', settlementId: null },
        ],
      },
    ]);
    const c = perf[0];
    expect(c.successRate).toBe(0.67);
    expect(c.crRate).toBe(0.33);
    expect(c.cancelRate).toBe(0.25);
    expect(c.couriers[0].earnedTotal).toBe(30);
    expect(c.couriers[0].owedTotal).toBe(30);
  });

  it('rankings are deterministic and product-free of NaN', () => {
    const { rankings } = buildPerformance([
      {
        ...agg,
        companyId: 'c1',
        companyName: 'B-Co',
        orders: [{ id: 'a', outcome: 'FULL', sheetNumber: '1', settlementId: null }],
      },
    ]);
    for (const rows of Object.values(rankings)) {
      for (const r of rows) {
        expect(Number.isNaN(r.value)).toBe(false);
        expect(r.rank).toBeGreaterThanOrEqual(1);
      }
    }
  });
});

describe('resolvePreset — Cairo date filters', () => {
  it('today resolves to a single Cairo day', () => {
    const { from, to } = resolvePreset('today');
    expect(from).toBe(to);
    expect(from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('last7 spans exactly 7 days', () => {
    const { from, to } = resolvePreset('last7');
    const days =
      (Date.UTC(...(to.split('-').map(Number) as [number, number, number])) -
        Date.UTC(...(from.split('-').map(Number) as [number, number, number]))) /
      86400000;
    expect(days).toBe(6);
  });
});
