import type { CompanyItem, CourierItem, OrderItem, SheetItem } from '../types';
import { computeOrderFinance, round2 } from './finance';

/**
 * sheetHandoverCalc — ملخص عهدة المندوب (عرض فقط، خالص بلا IO).
 * بديل العرض لملف sheetClosureCalc المحذوف (§9): نفس الأرقام التشغيلية
 * (المتوقع = المحصل الفعلي، العمولات مستحقة منفصلة) بلا أي سجل تقفيل —
 * التسجيل المالي الدائم عبر إقفال الشركة فقط.
 */

export interface HandoverOutcomeRow {
  outcome: string;
  count: number;
  collected: number;
  companyCommission: number;
  courierCommission: number;
}

export interface HandoverOrderRow {
  id: string;
  waybill: string;
  needsReview: boolean;
  inclusionReason: string;
}

export interface SheetHandover {
  courierId: string | null;
  courierName: string;
  sheetDate: string | null;
  ordersCount: number;
  companyCommissionTotal: number;
  courierPayoutsTotal: number;
  officeNet: number;
  expectedCash: number;
  reviewCount: number;
  zeroCollectionCount: number;
  reviewOrderIds: string[];
  byOutcome: HandoverOutcomeRow[];
  orders: HandoverOrderRow[];
}

export function buildSheetHandover(
  sheet: SheetItem,
  sheetOrders: OrderItem[],
  companies: CompanyItem[],
  couriers: CourierItem[]
): SheetHandover {
  const byOutcome = new Map<string, HandoverOutcomeRow>();
  const orders: HandoverOrderRow[] = [];
  let companyCommissionTotal = 0;
  let courierPayoutsTotal = 0;
  let expectedCash = 0;
  let reviewCount = 0;
  let zeroCollectionCount = 0;
  const reviewOrderIds: string[] = [];

  for (const o of sheetOrders) {
    const f = computeOrderFinance(o, companies, couriers);
    companyCommissionTotal = round2(companyCommissionTotal + f.companyCommission);
    courierPayoutsTotal = round2(courierPayoutsTotal + f.courierCommission);
    expectedCash = round2(expectedCash + f.collected);
    if (f.collected === 0) zeroCollectionCount += 1;
    if (f.needsReview) {
      reviewCount += 1;
      reviewOrderIds.push(o.id);
    }
    orders.push({ id: o.id, waybill: o.waybill, needsReview: f.needsReview, inclusionReason: f.inclusionReason });
    const row = byOutcome.get(f.outcome) || {
      outcome: f.outcome,
      count: 0,
      collected: 0,
      companyCommission: 0,
      courierCommission: 0,
    };
    row.count += 1;
    row.collected = round2(row.collected + f.collected);
    row.companyCommission = round2(row.companyCommission + f.companyCommission);
    row.courierCommission = round2(row.courierCommission + f.courierCommission);
    byOutcome.set(f.outcome, row);
  }

  return {
    courierId: (sheet.courierId as string) || null,
    courierName: String((sheet.courierName as string) || ''),
    sheetDate: (sheet.date as string) || null,
    ordersCount: sheetOrders.length,
    companyCommissionTotal,
    courierPayoutsTotal,
    officeNet: round2(companyCommissionTotal - courierPayoutsTotal),
    expectedCash,
    reviewCount,
    zeroCollectionCount,
    reviewOrderIds,
    byOutcome: [...byOutcome.values()],
    orders,
  };
}
