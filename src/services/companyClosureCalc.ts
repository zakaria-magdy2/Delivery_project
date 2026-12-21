import type { CompanyItem, CourierItem, OrderItem } from '../types';
import { computeOrderFinance, companyKeyOf, round2 } from './finance';

/**
 * companyClosureCalc — مرآة الوضع المحلي لمنطق إقفال الشركة والمدفوعات
 * (خالصة، بلا IO). نفس القواعد حرفيا: OK/CR فقط، CR بصفر متحصلات،
 * companyNet الموقّع، الأرصدة المشتقة، ومنع التجاوز والتكرار.
 */

export interface LocalClosureLine {
  id: string;
  waybill: string;
  customerName: string;
  sheetNumber?: string | null;
  status: string;
  subStatus: string | null;
  codAmount: number;
  collectedAmount: number | null;
  deliveredAt?: string | null;
  outcome: string;
  proceeds: number;
  commissionEntitlement: number;
  commissionSource: string;
  courierPayable: number;
  attributedCourierId: string | null;
  attributedCourierName: string;
  needsReview: boolean;
}

export interface LocalClosureSheetGroup {
  sheetNumber: string;
  ordersCount: number;
  proceedsTotal: number;
  commissionTotal: number;
  companyNet: number;
}

export interface LocalClosureExcluded {
  id: string;
  waybill: string;
  status: string;
  reason: string;
}

export interface LocalClosureTotals {
  ordersCount: number;
  proceedsTotal: number;
  commissionTotal: number;
  courierTotal: number;
  officeNet: number;
  companyNet: number;
  reviewCount: number;
  sheetNumbers: string[];
}

/** مطابقة classifyClosureEligibility الضمنية في السيرفر (OK/CR بلا روابط مالية). */
export function isClosureEligible(o: {
  status: string;
  supplyId?: string | null;
  settlementId?: string | null;
  closureId?: string | null;
}): boolean {
  if (o.supplyId || o.settlementId || o.closureId) return false;
  return o.status === 'OK' || o.status === 'CR';
}

export function toLocalClosureLine(
  o: OrderItem,
  companies: CompanyItem[],
  couriers: CourierItem[]
): LocalClosureLine {
  const f = computeOrderFinance(o, companies, couriers);
  return {
    id: o.id,
    waybill: o.waybill,
    customerName: o.customerName,
    sheetNumber: o.sheetNumber,
    status: o.status,
    subStatus: o.subStatus ?? null,
    codAmount: o.codAmount,
    collectedAmount: o.collectedAmount ?? null,
    deliveredAt: o.deliveredAt ?? null,
    outcome: f.outcome,
    proceeds: f.collected,
    commissionEntitlement: f.companyCommission,
    commissionSource: closureCommissionSource(o, companies),
    courierPayable: f.courierCommission,
    attributedCourierId: f.attributedCourierId,
    attributedCourierName: f.attributedCourierName,
    needsReview: f.needsReview,
  };
}

/** نفس ترتيب حل العمولة المركزي — تسجيل المصدر فقط، بلا حساب جديد. */
export function closureCommissionSource(o: OrderItem, companies: CompanyItem[]): string {
  if (o.companyCommission !== null && o.companyCommission !== undefined) {
    return `order:${Number(o.companyCommission)}`;
  }
  const companyRate = o.companyId ? companies.find(c => c.id === o.companyId)?.commission : null;
  if (companyRate !== null && companyRate !== undefined) {
    return `company:${Number(companyRate)}`;
  }
  return 'default:0';
}

export function groupsOfClosureLines(lines: LocalClosureLine[]): LocalClosureSheetGroup[] {
  const map = new Map<string, LocalClosureLine[]>();
  for (const l of lines) {
    const sn = l.sheetNumber || 'بدون شيت';
    const list = map.get(sn) || [];
    list.push(l);
    map.set(sn, list);
  }
  return [...map.entries()]
    .map(([sheetNumber, list]) => {
      const proceedsTotal = round2(list.reduce((s, l) => s + l.proceeds, 0));
      const commissionTotal = round2(list.reduce((s, l) => s + l.commissionEntitlement, 0));
      return {
        sheetNumber,
        ordersCount: list.length,
        proceedsTotal,
        commissionTotal,
        companyNet: round2(proceedsTotal - commissionTotal),
      };
    })
    .sort((a, b) => a.sheetNumber.localeCompare(b.sheetNumber, 'ar'));
}

/** سبب استبعاد أوردر من نطاق الإقفال — مرآة السيرفر حرفيا. */
export function closureExclusionReason(o: {
  status: string;
  supplyId?: string | null;
  settlementId?: string | null;
  closureId?: string | null;
}): string | null {
  if (o.supplyId) return 'مورَّد مسبقا (له supplyId)';
  if (o.settlementId) return 'مسوَّى تاريخيا (له settlementId)';
  if (o.closureId) return 'داخل إقفال سارٍ بالفعل';
  if (o.status !== 'OK' && o.status !== 'CR') return `غير مسلَّم — الحالة [${o.status}] ليست OK/CR`;
  return null;
}

export function totalsOfClosureLines(lines: LocalClosureLine[]): LocalClosureTotals {
  const proceedsTotal = round2(lines.reduce((s, l) => s + l.proceeds, 0));
  const commissionTotal = round2(lines.reduce((s, l) => s + l.commissionEntitlement, 0));
  const courierTotal = round2(lines.reduce((s, l) => s + l.courierPayable, 0));
  return {
    ordersCount: lines.length,
    proceedsTotal,
    commissionTotal,
    courierTotal,
    officeNet: round2(commissionTotal - courierTotal),
    companyNet: round2(proceedsTotal - commissionTotal),
    reviewCount: lines.filter(l => l.needsReview).length,
    sheetNumbers: [...new Set(lines.map(l => l.sheetNumber).filter(Boolean))] as string[],
  };
}

export interface LocalClosureBalance {
  companyNet: number;
  paidToCompany: number;
  paidFromCompany: number;
  paidViaSupplies: number;
  remaining: number;
  paymentCount: number;
}

/** نفس اشتقاق السيرفر حرفيا: بلا عدادات مخزنة، ولا تصفير تلقائي. */
export function computeClosureBalance(
  companyNet: number,
  payments: Array<{ direction: string; amount: number; status?: string }>,
  supplies: Array<{ amountReceived: number; status?: string }>
): LocalClosureBalance {
  let paidToCompany = 0;
  let paidFromCompany = 0;
  let paymentCount = 0;
  for (const p of payments) {
    if (p.status && p.status !== 'Completed') continue;
    if (p.direction === 'TO_COMPANY') paidToCompany = round2(paidToCompany + p.amount);
    else if (p.direction === 'FROM_COMPANY') paidFromCompany = round2(paidFromCompany + p.amount);
    paymentCount += 1;
  }
  const paidViaSupplies = round2(
    supplies.filter(s => !s.status || s.status === 'Completed').reduce((s, r) => s + r.amountReceived, 0)
  );
  return {
    companyNet,
    paidToCompany,
    paidFromCompany,
    paidViaSupplies,
    remaining: round2(companyNet - paidToCompany + paidFromCompany - paidViaSupplies),
    paymentCount,
  };
}

/** نفس قواعد الرفض في السيرفر حرفيا — تُرجع سبب الرفض أو null للقبول. */
export function validateClosurePayment(
  balance: { remaining: number },
  direction: 'TO_COMPANY' | 'FROM_COMPANY',
  amount: number
): string | null {
  if (!Number.isFinite(amount) || amount <= 0) return 'المبلغ يجب أن يكون رقما موجبا';
  if (direction === 'TO_COMPANY') {
    if (balance.remaining <= 0) return 'لا مستحق للشركة — الدفع إليها مرفوض (تجاوز)';
    if (amount > balance.remaining) return `المبلغ يتجاوز المتبقي (${balance.remaining})`;
    return null;
  }
  if (balance.remaining >= 0) return 'لا مستحق على الشركة — الدفع منها مرفوض (تجاوز)';
  if (amount > -balance.remaining) return `المبلغ يتجاوز المتبقي (${-balance.remaining})`;
  return null;
}

/** مفتاح الشركة الواحدة — نفس companyKeyOf المركزي. */
export function closureCompanyKey(o: Pick<OrderItem, 'companyId' | 'companyName'>): string {
  return companyKeyOf(o);
}
