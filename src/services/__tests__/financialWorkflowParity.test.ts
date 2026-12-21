import { describe, it, expect } from 'vitest';
import type { CompanyItem, CourierItem, OrderItem, SheetItem } from '../../types';
import { buildSheetHandover } from '../sheetHandoverCalc';
import {
  classifyLocalSupplyEligibility,
  toLocalSupplyLine,
  totalsOfLocalSupplyLines,
  resolveLocalPaymentState,
  localCompanyKey,
} from '../companySupplyCalc';
import {
  toLocalClosureLine,
  totalsOfClosureLines,
  groupsOfClosureLines,
  closureCommissionSource,
  closureExclusionReason,
  computeClosureBalance,
  validateClosurePayment,
  isClosureEligible,
} from '../companyClosureCalc';

/**
 * Local/server parity (fixture-anchored): the same business fixtures must
 * produce the same financial numbers in local calc as the server API tests
 * assert on the isolated DB (50/0/40/25 CR rule, 170/360 totals, FULL/SHORT/OVER).
 * Both sides share the central finance mirror; this pins the workflow layer.
 */

const companies: CompanyItem[] = [{ id: 'c1', name: 'Co', commission: 40 } as CompanyItem];
const couriers: CourierItem[] = [{ id: 'k1', name: 'Cour', phone: '01', zone: 'Z', commission: 25 }];
const sheet: SheetItem = { id: 's1', sheetNumber: 'S1', courierId: 'k1', courierName: 'Cour', date: '2026-10-13', zone: 'Z', orderIds: [] };

let n = 0;
function mk(o: Partial<OrderItem> & { waybill: string }): OrderItem {
  n += 1;
  return {
    id: `o${n}`,
    companyId: 'c1',
    companyName: 'Co',
    customerName: 'C',
    phone: '01',
    address: 'A',
    zone: 'Z',
    senderName: 'S',
    packageType: 'P',
    allowOpen: true,
    codAmount: 100,
    collectedAmount: undefined,
    status: 'OK',
    sheetNumber: 'S1',
    courierId: 'k1',
    courierName: 'Cour',
    deliveredByCourierId: 'k1',
    deliveredByCourierName: 'Cour',
    shippingDate: '2026-10-13',
    timeline: [],
    ...o,
  } as OrderItem;
}

describe('financial workflow parity (local calc)', () => {
  it('handover: CR contributes 0 collection + 40/25 commissions; expectedCash = actual cash only', () => {
    const orders = [
      mk({ waybill: 'FULL', subStatus: 'FULL', collectedAmount: 100 }),
      mk({ waybill: 'CR', status: 'CR', subStatus: undefined, codAmount: 50 }),
      mk({ waybill: 'PART', subStatus: 'PARTIAL', collectedAmount: 60 }),
      mk({ waybill: 'SHIP', subStatus: 'SHIPPING_ONLY', collectedAmount: 30 }),
      mk({ waybill: 'EXCH', subStatus: 'EXCHANGE', collectedAmount: -20 }),
      mk({ waybill: 'CANC', status: 'CANCELLED', subStatus: undefined }),
    ];
    const pv = buildSheetHandover(sheet, orders, companies, couriers);
    expect(pv.expectedCash).toBe(170);
    const cr = pv.orders.find(l => l.waybill === 'CR')!;
    expect(cr.needsReview).toBe(false);
    // commission-only CR entry is visible in byOutcome, never mixed into collection
    expect(pv.byOutcome.find(b => b.outcome === 'CR')?.collected).toBe(0);
    expect(pv.byOutcome.find(b => b.outcome === 'CR')?.companyCommission).toBe(40);
    // office net = commissions - payouts (same formula both modes)
    expect(pv.officeNet).toBe(pv.companyCommissionTotal - pv.courierPayoutsTotal);
  });

  it('eligibility matrix matches server codes for every status', () => {
    const cases: Array<[string, string | null, string | null | undefined, string | null | undefined, boolean, string]> = [
      ['OK', 'FULL', null, null, true, 'OK'],
      ['OK', 'PARTIAL', null, null, true, 'OK'],
      ['OK', 'SHIPPING_ONLY', null, null, true, 'OK'],
      ['OK', 'EXCHANGE', null, null, true, 'OK'],
      ['OK', null, null, null, true, 'OK'],
      ['CR', null, null, null, false, 'CR_NOT_SUPPLYABLE'],
      ['CANCELLED', null, null, null, false, 'NOT_ELIGIBLE'],
      ['FOLLOW', null, null, null, false, 'NOT_ELIGIBLE'],
      ['POSTPONED', null, null, null, false, 'NOT_ELIGIBLE'],
      ['BL', null, null, null, false, 'NOT_ELIGIBLE'],
      ['OD', null, null, null, false, 'NOT_ELIGIBLE'],
      ['RETURNED_TO_SENDER', null, null, null, false, 'NOT_ELIGIBLE'],
      ['COLLECTED', null, null, null, false, 'NOT_ELIGIBLE'],
      ['OK', 'FULL', 'sp1', null, false, 'ALREADY_SUPPLIED'],
      ['OK', 'FULL', null, 'st1', false, 'ALREADY_SETTLED'],
    ];
    for (const [status, sub, supplyId, settlementId, eligible, code] of cases) {
      expect(classifyLocalSupplyEligibility({ status, subStatus: sub, supplyId, settlementId })).toMatchObject({ eligible, code });
    }
  });

  it('supply totals across sheets + payment states (360 FULL / SHORT / OVER)', () => {
    const a = mk({ waybill: 'A', sheetNumber: 'S1', subStatus: 'FULL', collectedAmount: 100 });
    const b = mk({ waybill: 'B', sheetNumber: 'S1', subStatus: 'PARTIAL', collectedAmount: 60 });
    const c = mk({ waybill: 'C', sheetNumber: 'S2', subStatus: 'FULL', codAmount: 200, collectedAmount: 200 });
    const lines = [a, b, c].map(o => toLocalSupplyLine(o, companies, couriers));
    const t = totalsOfLocalSupplyLines(lines);
    expect(t).toMatchObject({ ordersCount: 3, proceedsTotal: 360, sheetNumbers: ['S1', 'S2'] });
    // commissions accrued as reference (3 orders × 40), courier payable (3 × 25)
    expect(t.commissionAccruedTotal).toBe(120);
    expect(t.courierPayableTotal).toBe(75);
    expect(resolveLocalPaymentState(360, undefined)).toMatchObject({ amountReceived: 360, difference: 0, paymentState: 'FULL' });
    expect(resolveLocalPaymentState(360, 360)).toMatchObject({ paymentState: 'FULL' });
    expect(resolveLocalPaymentState(360, 300)).toMatchObject({ amountReceived: 300, difference: -60, paymentState: 'SHORT' });
    expect(resolveLocalPaymentState(360, 400)).toMatchObject({ amountReceived: 400, difference: 40, paymentState: 'OVER' });
  });

  it('company key isolates companies (same rule both modes)', () => {
    expect(localCompanyKey({ companyId: 'c1', companyName: 'Co' })).toBe('c1');
    expect(localCompanyKey({ companyId: undefined, companyName: 'Co' })).toBe('name:Co');
    expect(localCompanyKey({ companyId: 'c1', companyName: 'Co' })).not.toBe(localCompanyKey({ companyId: 'c2', companyName: 'Co' }));
  });

  it('closure eligibility: OK/CR open only (supplied/settled/closed excluded)', () => {
    expect(isClosureEligible({ status: 'OK', supplyId: null, settlementId: null, closureId: null })).toBe(true);
    expect(isClosureEligible({ status: 'CR', supplyId: null, settlementId: null, closureId: null })).toBe(true);
    expect(isClosureEligible({ status: 'OK', supplyId: 'sp', settlementId: null, closureId: null })).toBe(false);
    expect(isClosureEligible({ status: 'OK', supplyId: null, settlementId: 'st', closureId: null })).toBe(false);
    expect(isClosureEligible({ status: 'OK', supplyId: null, settlementId: null, closureId: 'cc' })).toBe(false);
    expect(isClosureEligible({ status: 'CANCELLED', supplyId: null, settlementId: null, closureId: null })).toBe(false);
    expect(isClosureEligible({ status: 'FOLLOW', supplyId: null, settlementId: null, closureId: null })).toBe(false);
  });

  it('closure totals match server fixture (820/200/125/75/620) with CR at zero proceeds', () => {
    const lines = [
      mk({ waybill: 'F1', subStatus: 'FULL', codAmount: 100, collectedAmount: 100 }),
      mk({ waybill: 'P1', subStatus: 'PARTIAL', codAmount: 100, collectedAmount: 60 }),
      mk({ waybill: 'C1', status: 'CR', subStatus: undefined, codAmount: 50, collectedAmount: undefined }),
      mk({ waybill: 'E1', subStatus: 'EXCHANGE', codAmount: 460, collectedAmount: undefined }),
      mk({ waybill: 'F2', sheetNumber: 'S2', subStatus: 'FULL', codAmount: 200, collectedAmount: 200 }),
    ].map(o => toLocalClosureLine(o, companies, couriers));
    const t = totalsOfClosureLines(lines);
    expect(t).toMatchObject({ ordersCount: 5, proceedsTotal: 820, commissionTotal: 200, courierTotal: 125, officeNet: 75, companyNet: 620 });
    expect(lines.find(l => l.waybill === 'C1')).toMatchObject({ proceeds: 0, commissionEntitlement: 40 });
  });

  it('closure sheet groups + exclusion reasons + commission source (mirror server)', () => {
    const lines = [
      mk({ waybill: 'F1', sheetNumber: 'S1', subStatus: 'FULL', collectedAmount: 100 }),
      mk({ waybill: 'F2', sheetNumber: 'S2', subStatus: 'FULL', codAmount: 200, collectedAmount: 200 }),
      mk({ waybill: 'C1', sheetNumber: 'S1', status: 'CR', subStatus: undefined, codAmount: 50, collectedAmount: undefined }),
    ].map(o => toLocalClosureLine(o, companies, couriers));
    const groups = groupsOfClosureLines(lines);
    expect(groups).toHaveLength(2);
    expect(groups.find(g => g.sheetNumber === 'S1')).toMatchObject({ ordersCount: 2, proceedsTotal: 100, commissionTotal: 80, companyNet: 20 });
    expect(groups.find(g => g.sheetNumber === 'S2')).toMatchObject({ ordersCount: 1, proceedsTotal: 200, commissionTotal: 40, companyNet: 160 });
    // commission source: order override > company rate > default-zero (explicit zero preserved)
    expect(closureCommissionSource(mk({ waybill: 'X', companyCommission: 0 }), companies)).toBe('order:0');
    expect(closureCommissionSource(mk({ waybill: 'X', companyCommission: 55 }), companies)).toBe('order:55');
    expect(closureCommissionSource(mk({ waybill: 'X' }), companies)).toBe('company:40');
    expect(closureCommissionSource(mk({ waybill: 'X', companyId: undefined }), companies)).toBe('default:0');
    expect(lines.find(l => l.waybill === 'F1')?.commissionSource).toBe('company:40');
    // exclusion reasons document every drop, never silent
    expect(closureExclusionReason({ status: 'OK', supplyId: 'sp' })).toContain('مورَّد');
    expect(closureExclusionReason({ status: 'OK', settlementId: 'st' })).toContain('مسوَّى');
    expect(closureExclusionReason({ status: 'OK', closureId: 'cc' })).toContain('إقفال');
    expect(closureExclusionReason({ status: 'OD' })).toContain('OD');
    expect(closureExclusionReason({ status: 'OK' })).toBeNull();
  });

  it('closure balance derives signed remaining; overpayments rejected both directions', () => {
    // net +620, paid TO 100, received FROM 0, supplied 0 → remaining 520
    expect(computeClosureBalance(620, [{ direction: 'TO_COMPANY', amount: 100 }], [])).toMatchObject({
      paidToCompany: 100, paidFromCompany: 0, paidViaSupplies: 0, remaining: 520,
    });
    // supplied remittances reduce remaining without netting commissions
    expect(computeClosureBalance(620, [], [{ amountReceived: 160 }]).remaining).toBe(460);
    // voided lines excluded
    expect(computeClosureBalance(620, [{ direction: 'TO_COMPANY', amount: 100, status: 'Void' }], []).remaining).toBe(620);
    expect(validateClosurePayment({ remaining: 520 }, 'TO_COMPANY', 520)).toBeNull();
    expect(validateClosurePayment({ remaining: 520 }, 'TO_COMPANY', 521)).toContain('يتجاوز');
    expect(validateClosurePayment({ remaining: 520 }, 'FROM_COMPANY', 1)).toContain('مرفوض');
    expect(validateClosurePayment({ remaining: -40 }, 'FROM_COMPANY', 40)).toBeNull();
    expect(validateClosurePayment({ remaining: -40 }, 'TO_COMPANY', 1)).toContain('مرفوض');
    expect(validateClosurePayment({ remaining: 0 }, 'TO_COMPANY', 1)).toContain('مرفوض');
    expect(validateClosurePayment({ remaining: 10 }, 'TO_COMPANY', 0)).toContain('موجبا');
  });
});
