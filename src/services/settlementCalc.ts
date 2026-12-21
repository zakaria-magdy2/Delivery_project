import type { OrderItem, CompanyItem, CourierItem } from '../types';
import {
  computeOrderFinance,
  aggregateCompanyFinance,
  groupOrdersByCompany,
  type CompanySettlementBlock,
  type SettlementTotals,
} from './serverSettlements';
import { isSettlementEligible } from './serverSettlements';

export interface SettlementScopeInput {
  sheetNumbers?: string[];
  sheetNumber?: string;
  companyId?: string;
  companyName?: string;
}

export function resolveScopeSheets(input: SettlementScopeInput): string[] {
  const list = [...(input.sheetNumbers || [])];
  if (input.sheetNumber && !list.includes(input.sheetNumber)) list.push(input.sheetNumber);
  return list;
}

export function filterSettlementOrders(orders: OrderItem[], input: SettlementScopeInput): OrderItem[] {
  const sheets = resolveScopeSheets(input);
  return orders.filter(o => {
    if (!isSettlementEligible(o)) return false;
    if (sheets.length > 0 && (!o.sheetNumber || !sheets.includes(o.sheetNumber))) return false;
    if (input.companyId) return o.companyId === input.companyId;
    if (input.companyName) return o.companyName === input.companyName;
    return true;
  });
}

/**
 * بلوكات التسوية المحلية — كل الأرقام من الخدمة المالية المركزية (finance.ts).
 * CR مولدة للعمولات. لا حساب مستقل هنا.
 */
export function computeCompanyBlocks(
  orders: OrderItem[],
  companies: CompanyItem[],
  couriers: CourierItem[]
): CompanySettlementBlock[] {
  const groups = groupOrdersByCompany(orders);
  const blocks: CompanySettlementBlock[] = [];
  for (const g of groups.values()) {
    const items = g.list.map(o => ({ id: o.id, finance: computeOrderFinance(o, companies, couriers) }));
    const agg = aggregateCompanyFinance(g.companyId, g.companyName, items);
    const financeById = new Map(items.map(i => [i.id, i.finance]));
    const sheets = [...new Set(g.list.map(o => o.sheetNumber).filter(Boolean))] as string[];
    blocks.push({
      companyId: agg.companyId,
      companyName: agg.companyName,
      sheetNumbers: sheets,
      isFullyClosed: false,
      orderIds: agg.orderIds,
      orders: g.list.map(o => {
        const f = financeById.get(o.id)!;
        return {
          id: o.id,
          waybill: o.waybill,
          customerName: o.customerName,
          phone: o.phone,
          codAmount: o.codAmount,
          collectedAmount: o.collectedAmount ?? null,
          status: o.status,
          subStatus: o.subStatus ?? null,
          courierName: o.courierName ?? null,
          sheetNumber: o.sheetNumber ?? null,
          outcome: f.outcome,
          collected: f.collected,
          companyCommission: f.companyCommission,
          courierCommission: f.courierCommission,
          attributedCourierId: f.attributedCourierId,
          attributedCourierName: f.attributedCourierName,
          inclusionReason: f.inclusionReason,
          isSettled: f.isSettled,
          needsReview: f.needsReview,
        };
      }),
      ordersCount: agg.ordersCount,
      fullCount: agg.fullCount,
      shippingOnlyCount: agg.shippingOnlyCount,
      partialCount: agg.partialCount,
      exchangeCount: agg.exchangeCount,
      crCount: agg.crCount,
      cancelledCount: agg.cancelledCount,
      commissionableCount: agg.commissionableCount,
      collectedTotal: agg.collectedTotal,
      companyCommissionTotal: agg.companyCommissionTotal,
      courierPayoutsTotal: agg.courierPayoutsTotal,
      companyDue: agg.companyDue,
      officeNet: agg.officeNet,
      reviewCount: agg.reviewCount,
      couriers: agg.couriers.map(c => ({
        courierId: c.courierId,
        courierName: c.courierName,
        orderIds: c.orderIds,
        count: c.count,
        crCount: c.crCount,
        payout: c.payout,
        needsReview: c.needsReview,
      })),
    });
  }
  return blocks.sort((a, b) => b.companyCommissionTotal - a.companyCommissionTotal);
}

export function sumTotals(blocks: CompanySettlementBlock[]): SettlementTotals {
  const sum = (f: (c: CompanySettlementBlock) => number): number =>
    Math.round(blocks.reduce((s, c) => s + f(c), 0) * 100) / 100;
  return {
    ordersCount: blocks.reduce((s, c) => s + c.ordersCount, 0),
    commissionableCount: blocks.reduce((s, c) => s + c.commissionableCount, 0),
    crCount: blocks.reduce((s, c) => s + c.crCount, 0),
    cancelledCount: blocks.reduce((s, c) => s + c.cancelledCount, 0),
    collectedTotal: sum(c => c.collectedTotal),
    companyCommissionTotal: sum(c => c.companyCommissionTotal),
    courierPayoutsTotal: sum(c => c.courierPayoutsTotal),
    companyDue: sum(c => c.companyDue),
    officeNet: sum(c => c.officeNet),
    reviewCount: blocks.reduce((s, c) => s + c.reviewCount, 0),
  };
}
