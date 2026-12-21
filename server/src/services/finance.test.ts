import { describe, it, expect } from 'vitest';
import {
  classifyOutcome,
  computeOrderFinance,
  aggregateCompanyFinance,
  companyKeyOf,
  type OrderFinanceInput,
} from './finance';

const base: OrderFinanceInput = {
  status: 'OK',
  subStatus: 'FULL',
  collectedAmount: 1000,
  codAmount: 1000,
  companyId: 'c1',
  courierId: 'k1',
  courierName: 'مندوب',
};

describe('classifyOutcome — explicit status mapping', () => {
  it('maps delivery outcomes', () => {
    expect(classifyOutcome({ status: 'OK', subStatus: 'FULL' })).toBe('FULL');
    expect(classifyOutcome({ status: 'OK', subStatus: 'SHIPPING_ONLY' })).toBe('SHIPPING_ONLY');
    expect(classifyOutcome({ status: 'OK', subStatus: 'PARTIAL' })).toBe('PARTIAL');
    expect(classifyOutcome({ status: 'OK', subStatus: 'EXCHANGE' })).toBe('EXCHANGE');
    expect(classifyOutcome({ status: 'CR', subStatus: null })).toBe('CR');
    expect(classifyOutcome({ status: 'CANCELLED', subStatus: null })).toBe('CANCELLED');
  });

  it('derives COLLECTED and RETURNED_TO_SENDER from history, never invents', () => {
    expect(classifyOutcome({ status: 'COLLECTED', subStatus: 'PARTIAL' })).toBe('PARTIAL');
    expect(
      classifyOutcome({ status: 'RETURNED_TO_SENDER', subStatus: 'PARTIAL', previousStatus: 'OK' })
    ).toBe('PARTIAL');
    expect(classifyOutcome({ status: 'RETURNED_TO_SENDER', subStatus: null, previousStatus: 'CR' })).toBe('CR');
    expect(classifyOutcome({ status: 'RETURNED_TO_SENDER', subStatus: null, previousStatus: null })).toBe(
      'NON_FINANCIAL'
    );
  });

  it('unknown and pre-delivery statuses are NON_FINANCIAL, never commissionable', () => {
    for (const s of ['BL', 'OD', 'POSTPONED', 'FOLLOW', 'WHATEVER']) {
      expect(classifyOutcome({ status: s, subStatus: null })).toBe('NON_FINANCIAL');
    }
    expect(classifyOutcome({ status: 'OK', subStatus: null })).toBe('DELIVERED_UNSPECIFIED');
  });
});

describe('computeOrderFinance — core rules', () => {
  it('FULL: actual collection + both commissions', () => {
    const f = computeOrderFinance(base, 40, 30);
    expect(f.commissionable).toBe(true);
    expect(f.collected).toBe(1000);
    expect(f.companyCommission).toBe(40);
    expect(f.courierCommission).toBe(30);
    expect(f.companyDue).toBe(960);
    expect(f.attributedCourierId).toBe('k1');
    expect(f.attributionSource).toBe('current');
  });

  it('SHIPPING_ONLY uses actual shipping collected, not COD', () => {
    const f = computeOrderFinance(
      { ...base, subStatus: 'SHIPPING_ONLY', codAmount: 750, collectedAmount: 60 },
      40,
      30
    );
    expect(f.collected).toBe(60);
    expect(f.companyCommission).toBe(40);
    expect(f.courierCommission).toBe(30);
  });

  it('PARTIAL uses actual partial collection', () => {
    const f = computeOrderFinance(
      { ...base, subStatus: 'PARTIAL', codAmount: 500, collectedAmount: 200 },
      25,
      10
    );
    expect(f.collected).toBe(200);
    expect(f.companyDue).toBe(175);
  });

  it('EXCHANGE earns commissions without inventing cash', () => {
    const f = computeOrderFinance(
      { ...base, subStatus: 'EXCHANGE', codAmount: 300, collectedAmount: 0 },
      25,
      10
    );
    expect(f.collected).toBe(0);
    expect(f.companyCommission).toBe(25);
    expect(f.courierCommission).toBe(10);
  });

  it('CR with zero collection still earns company + courier commission', () => {
    const f = computeOrderFinance(
      { ...base, status: 'CR', subStatus: null, collectedAmount: 0, codAmount: 500 },
      25,
      10
    );
    expect(f.outcome).toBe('CR');
    expect(f.commissionable).toBe(true);
    expect(f.collected).toBe(0);
    expect(f.companyCommission).toBe(25);
    expect(f.courierCommission).toBe(10);
    // companyDue goes negative — preserved, never clamped
    expect(f.companyDue).toBe(-25);
  });

  it('CANCELLED generates nothing', () => {
    const f = computeOrderFinance(
      { ...base, status: 'CANCELLED', subStatus: null, companyCommission: 99, courierCommission: 99, collectedAmount: 0 },
      25,
      10
    );
    expect(f.commissionable).toBe(false);
    expect(f.collected).toBe(0);
    expect(f.companyCommission).toBe(0);
    expect(f.courierCommission).toBe(0);
  });

  it('explicit zero override stays zero', () => {
    const f = computeOrderFinance({ ...base, companyCommission: 0 }, 40, 30);
    expect(f.companyCommission).toBe(0);
    const g = computeOrderFinance({ ...base, courierCommission: 0 }, 40, 30);
    expect(g.courierCommission).toBe(0);
  });

  it('EXCHANGE without replacement price falls back to original COD (once)', () => {
    const f = computeOrderFinance(
      { ...base, status: 'OK', subStatus: 'EXCHANGE', collectedAmount: null, codAmount: 460 },
      40,
      25
    );
    expect(f.outcome).toBe('EXCHANGE');
    expect(f.collected).toBe(460);
    expect(f.companyCommission).toBe(40);
    expect(f.courierCommission).toBe(25);
  });

  it('EXCHANGE with explicit replacement price keeps it (zero and negative preserved)', () => {
    const zero = computeOrderFinance(
      { ...base, status: 'OK', subStatus: 'EXCHANGE', collectedAmount: 0, codAmount: 460 },
      40,
      25
    );
    expect(zero.collected).toBe(0);
    const neg = computeOrderFinance(
      { ...base, status: 'OK', subStatus: 'EXCHANGE', collectedAmount: -20, codAmount: 460 },
      40,
      25
    );
    expect(neg.collected).toBe(-20);
    const pos = computeOrderFinance(
      { ...base, status: 'OK', subStatus: 'EXCHANGE', collectedAmount: 120, codAmount: 460 },
      40,
      25
    );
    expect(pos.collected).toBe(120);
  });

  it('attribution prefers recorded deliverer over current courier', () => {
    const f = computeOrderFinance(
      {
        ...base,
        courierId: 'k2',
        courierName: 'جديد',
        deliveredByCourierId: 'k1',
        deliveredByCourierName: 'قديم',
      },
      40,
      30
    );
    expect(f.attributedCourierId).toBe('k1');
    expect(f.attributedCourierName).toBe('قديم');
    expect(f.attributionSource).toBe('recorded');
  });

  it('missing courier is flagged for review, not assigned arbitrarily', () => {
    const f = computeOrderFinance(
      { ...base, courierId: null, courierName: null },
      40,
      30
    );
    expect(f.attributionSource).toBe('none');
    expect(f.needsReview).toBe(true);
    expect(f.courierCommission).toBe(30);
  });

  it('FULL with missing collection counts zero and flags review (no silent COD)', () => {
    const f = computeOrderFinance(
      { ...base, subStatus: 'FULL', collectedAmount: null, codAmount: 1000 },
      40,
      30
    );
    expect(f.outcome).toBe('FULL');
    expect(f.commissionable).toBe(true);
    expect(f.collected).toBe(0);
    expect(f.companyCommission).toBe(40);
    expect(f.needsReview).toBe(true);
    expect(f.inclusionReason).toContain('COD');
  });

  it('EXCHANGE with negative collection preserves the sign', () => {
    const f = computeOrderFinance(
      { ...base, subStatus: 'EXCHANGE', codAmount: 300, collectedAmount: -200 },
      25,
      10
    );
    expect(f.collected).toBe(-200);
    expect(f.companyCommission).toBe(25);
    expect(f.courierCommission).toBe(10);
    expect(f.companyDue).toBe(-225);
  });

  it('non-financial statuses produce zeros with reasons', () => {
    for (const s of ['BL', 'OD', 'FOLLOW']) {
      const f = computeOrderFinance({ ...base, status: s, subStatus: null }, 40, 30);
      expect(f.commissionable).toBe(false);
      expect(f.companyCommission).toBe(0);
      expect(f.inclusionReason.length).toBeGreaterThan(0);
    }
  });
});

describe('aggregateCompanyFinance — reconciliation', () => {
  it('sums every order exactly once with CR separated', () => {
    const items = [
      { id: 'a', finance: computeOrderFinance({ ...base, subStatus: 'FULL', collectedAmount: 1000 }, 40, 30) },
      { id: 'b', finance: computeOrderFinance({ ...base, subStatus: 'PARTIAL', collectedAmount: 200, codAmount: 500 }, 40, 30) },
      { id: 'c', finance: computeOrderFinance({ ...base, status: 'CR', subStatus: null, collectedAmount: 0, codAmount: 500 }, 40, 30) },
      { id: 'd', finance: computeOrderFinance({ ...base, status: 'CANCELLED', subStatus: null, collectedAmount: 0 }, 40, 30) },
    ];
    const t = aggregateCompanyFinance('c1', 'TestCo', items);
    expect(t.ordersCount).toBe(4);
    expect(t.fullCount).toBe(1);
    expect(t.partialCount).toBe(1);
    expect(t.crCount).toBe(1);
    expect(t.cancelledCount).toBe(1);
    expect(t.commissionableCount).toBe(3);
    expect(t.collectedTotal).toBe(1200);
    expect(t.companyCommissionTotal).toBe(120);
    expect(t.courierPayoutsTotal).toBe(90);
    expect(t.companyDue).toBe(1080);
    expect(t.officeNet).toBe(30);
    expect(t.orderIds).toEqual(['a', 'b', 'c', 'd']);
  });

  it('empty input yields zeros, never NaN', () => {
    const t = aggregateCompanyFinance('c1', 'TestCo', []);
    expect(t.ordersCount).toBe(0);
    expect(t.collectedTotal).toBe(0);
    expect(t.companyDue).toBe(0);
    expect(t.officeNet).toBe(0);
    expect(Number.isNaN(t.companyDue)).toBe(false);
  });

  it('companyKeyOf separates companies by id then name', () => {
    expect(companyKeyOf({ companyId: 'x', companyName: 'A' })).toBe('x');
    expect(companyKeyOf({ companyId: null, companyName: 'A' })).toBe('name:A');
  });
});
