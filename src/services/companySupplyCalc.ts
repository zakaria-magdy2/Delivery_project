import type { CompanyItem, CourierItem, OrderItem } from '../types';
import { computeOrderFinance, companyKeyOf, round2 } from './finance';

/**
 * companySupplyCalc — مرآة الوضع المحلي لمنطق توريد الشركة (خالصة، بلا IO).
 * نفس القواعد حرفيا: OK فقط (كل الأنواع)، CR مرفوضة (ليست متحصلات)،
 * المجاميع من الحساب المركزي، وحالة الدفع FULL/SHORT/OVER.
 */

export type SupplyEligibilityCode =
  | 'OK'
  | 'ALREADY_SUPPLIED'
  | 'ALREADY_SETTLED'
  | 'CR_NOT_SUPPLYABLE'
  | 'NOT_ELIGIBLE';

export interface LocalSupplyEligibility {
  eligible: boolean;
  reason: string;
  code: SupplyEligibilityCode;
}

/** مطابقة classifySupplyEligibility في السيرفر حرفيا (نفس الأكواد والشروط). */
export function classifyLocalSupplyEligibility(o: {
  status: string;
  subStatus?: string | null;
  supplyId?: string | null;
  settlementId?: string | null;
}): LocalSupplyEligibility {
  if (o.supplyId) {
    return { eligible: false, reason: 'مورَّد مسبقا ضمن توريد مسجل — لا يمكن توريده مرتين', code: 'ALREADY_SUPPLIED' };
  }
  if (o.settlementId) {
    return { eligible: false, reason: 'مسوَّى ماليا مسبقا (تسوية قديمة) — خارج التوريد الجديد', code: 'ALREADY_SETTLED' };
  }
  if (o.status === 'CR') {
    return {
      eligible: false,
      reason: 'CR ليس متحصلات عملاء (تحصيله صفر) — عمولته استحقاق منفصل ولا يدخل التوريد',
      code: 'CR_NOT_SUPPLYABLE',
    };
  }
  if (o.status === 'OK') {
    return { eligible: true, reason: 'مسلَّم ومؤهل للتوريد', code: 'OK' };
  }
  const label =
    o.status === 'CANCELLED'
      ? 'ملغي — غير مولد ولا مؤهل'
      : o.status === 'COLLECTED'
        ? 'مورَّد/مسوَّى مسبقا'
        : o.status === 'RETURNED_TO_SENDER'
          ? 'مرتجع مكتمل — ليس متحصلات جاهزة'
          : 'غير مسلَّم بعد — التوريد للمتحصلات المسلَّمة فقط';
  return { eligible: false, reason: label, code: 'NOT_ELIGIBLE' };
}

export interface LocalSupplyOrderLine {
  id: string;
  waybill: string;
  customerName: string;
  sheetNumber?: string | null;
  courierName?: string | null;
  status: string;
  subStatus: string | null;
  codAmount: number;
  collectedAmount: number | null;
  outcome: string;
  proceeds: number;
  commissionEntitlement: number;
  courierPayable: number;
  attributedCourierId: string | null;
  attributedCourierName: string;
  inclusionReason: string;
  needsReview: boolean;
}

export interface LocalSupplyTotals {
  ordersCount: number;
  proceedsTotal: number;
  commissionAccruedTotal: number;
  courierPayableTotal: number;
  reviewCount: number;
  sheetNumbers: string[];
}

export function toLocalSupplyLine(
  o: OrderItem,
  companies: CompanyItem[],
  couriers: CourierItem[]
): LocalSupplyOrderLine {
  const f = computeOrderFinance(o, companies, couriers);
  return {
    id: o.id,
    waybill: o.waybill,
    customerName: o.customerName,
    sheetNumber: o.sheetNumber,
    courierName: o.courierName,
    status: o.status,
    subStatus: o.subStatus ?? null,
    codAmount: o.codAmount,
    collectedAmount: o.collectedAmount ?? null,
    outcome: f.outcome,
    proceeds: f.collected,
    commissionEntitlement: f.companyCommission,
    courierPayable: f.courierCommission,
    attributedCourierId: f.attributedCourierId,
    attributedCourierName: f.attributedCourierName,
    inclusionReason: f.inclusionReason,
    needsReview: f.needsReview,
  };
}

export function totalsOfLocalSupplyLines(lines: LocalSupplyOrderLine[]): LocalSupplyTotals {
  return {
    ordersCount: lines.length,
    proceedsTotal: round2(lines.reduce((s, l) => s + l.proceeds, 0)),
    commissionAccruedTotal: round2(lines.reduce((s, l) => s + l.commissionEntitlement, 0)),
    courierPayableTotal: round2(lines.reduce((s, l) => s + l.courierPayable, 0)),
    reviewCount: lines.filter(l => l.needsReview).length,
    sheetNumbers: [...new Set(lines.map(l => l.sheetNumber).filter(Boolean))] as string[],
  };
}

export type PaymentState = 'FULL' | 'SHORT' | 'OVER';

/** نفس قاعدة السيرفر: الفرق الصفري FULL، والسبب إجباري عند الاختلاف (يفحصه المستدعي). */
export function resolveLocalPaymentState(
  proceedsTotal: number,
  amountReceived: number | undefined
): { amountReceived: number; difference: number; paymentState: PaymentState } {
  const received = amountReceived === undefined ? proceedsTotal : round2(amountReceived);
  const difference = round2(received - proceedsTotal);
  return {
    amountReceived: received,
    difference,
    paymentState: difference === 0 ? 'FULL' : difference < 0 ? 'SHORT' : 'OVER',
  };
}

/** مفتاح الشركة الواحدة للتوريد — نفس companyKeyOf المركزي. */
export function localCompanyKey(o: Pick<OrderItem, 'companyId' | 'companyName'>): string {
  return companyKeyOf(o);
}
