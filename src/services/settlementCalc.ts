import type { OrderItem, CompanyItem, CourierItem } from '../types';
import {
  groupOrdersByCompany,
  isSettlementEligible,
  collectedOfOrder,
  companyCommissionOfOrder,
  courierPayoutOfOrder,
  type CompanySettlementBlock,
  type SettlementTotals,
} from './serverSettlements';

const round2 = (n: number): number => Math.round(n * 100) / 100;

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

export function computeCompanyBlocks(
  orders: OrderItem[],
  companies: CompanyItem[],
  couriers: CourierItem[]
): CompanySettlementBlock[] {
  const groups = groupOrdersByCompany(orders);
  const blocks: CompanySettlementBlock[] = [];
  for (const g of groups.values()) {
    let collectedTotal = 0;
    let companyCommissionTotal = 0;
    let courierPayoutsTotal = 0;
    const courierMap = new Map<
      string,
      { courierId: string | null; courierName: string; orderIds: string[]; count: number; payout: number }
    >();
    for (const o of g.list) {
      collectedTotal += collectedOfOrder(o);
      // العمولة للمسلم فقط — المرفوض والملغي صفر مهما كانت التجاوزات
      const companyComm = o.status === 'OK' ? companyCommissionOfOrder(o, companies) : 0;
      const payout = o.status === 'OK' ? courierPayoutOfOrder(o, couriers) : 0;
      companyCommissionTotal += companyComm;
      courierPayoutsTotal += payout;
      const key = o.courierId || o.courierName || 'بدون مندوب';
      const entry = courierMap.get(key) || {
        courierId: o.courierId || null,
        courierName: o.courierName || 'بدون مندوب',
        orderIds: [] as string[],
        count: 0,
        payout: 0,
      };
      entry.orderIds.push(o.id);
      entry.count += 1;
      entry.payout = round2(entry.payout + payout);
      courierMap.set(key, entry);
    }
    collectedTotal = round2(collectedTotal);
    companyCommissionTotal = round2(companyCommissionTotal);
    courierPayoutsTotal = round2(courierPayoutsTotal);
    const sheets = [...new Set(g.list.map(o => o.sheetNumber).filter(Boolean))] as string[];
    blocks.push({
      companyId: g.companyId,
      companyName: g.companyName,
      sheetNumbers: sheets,
      isFullyClosed: false,
      orderIds: g.list.map(o => o.id),
      orders: g.list.map(o => ({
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
      })),
      ordersCount: g.list.length,
      collectedTotal,
      companyCommissionTotal,
      courierPayoutsTotal,
      companyDue: round2(collectedTotal - companyCommissionTotal),
      officeNet: round2(companyCommissionTotal - courierPayoutsTotal),
      couriers: [...courierMap.values()].sort((a, b) => b.payout - a.payout),
    });
  }
  return blocks.sort((a, b) => b.companyCommissionTotal - a.companyCommissionTotal);
}

export function sumTotals(blocks: CompanySettlementBlock[]): SettlementTotals {
  const sum = (f: (c: CompanySettlementBlock) => number): number =>
    round2(blocks.reduce((s, c) => s + f(c), 0));
  return {
    ordersCount: blocks.reduce((s, c) => s + c.ordersCount, 0),
    collectedTotal: sum(c => c.collectedTotal),
    companyCommissionTotal: sum(c => c.companyCommissionTotal),
    courierPayoutsTotal: sum(c => c.courierPayoutsTotal),
    companyDue: sum(c => c.companyDue),
    officeNet: sum(c => c.officeNet),
  };
}
