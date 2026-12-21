import { prisma } from '../config/database';
import { AppError } from '../utils/errors';
import { cairoMidnightUTC, assertValidRange } from './egyptTime';
import { computeOrderFinance, round2 } from './finance';

/**
 * financeLedgerService — دفتر مالي موحد للقراءة فقط (لا ينشئ معاملات).
 *
 * يميز الفئات صراحة ولا يخلطها:
 * - متحصلات العملاء المورَّدة (proceeds) — من CompanySupply.
 * - النقد المستلم فعليا (amountReceived) والفرق — بند مستقل، لا مقاصة صامتة.
 * - استحقاقات العمولات (مرجعية) — من اللقطات، لا تُصفَّر ولا تُقاصّ.
 * - التسويات القديمة (LEGACY_SETTLEMENT) — تُعرض كما هي بلا إعادة حساب؛
 *   الناقص منها (بلا لقطة) يُوثَّق في gaps ولا يُخترع.
 * - نشاط الفترة ≠ الرصيد الحالي: حقول منفصلة دائما.
 */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export type LedgerEntryKind = 'COMPANY_CLOSURE' | 'COMPANY_SUPPLY' | 'LEGACY_SETTLEMENT';

export interface LedgerEntry {
  kind: LedgerEntryKind;
  id: string;
  date: Date;
  companyId: string | null;
  companyName: string | null;
  sheetNumber: string | null;
  status: string;
  detail: Record<string, unknown>;
}

export interface LedgerPeriod {
  from: string | null;
  to: string | null;
  /** متحصلات مورَّدة (توريدات سارية في الفترة). */
  proceedsSupplied: number;
  /** نقد مستلم فعليا (توريدات سارية في الفترة). */
  cashReceived: number;
  /** معلق نقدي = متحصلات − مستلم (موجب = الشركة مدينة للمكتب). */
  cashOutstanding: number;
  /** عمولات مستحقة مرجعية (توريدات سارية). */
  commissionAccrued: number;
  /** صافي التسويات القديمة (companyDue التاريخي — فئة منفصلة بمعناها الأصلي). */
  legacySettledNet: number;
  legacyCommission: number;
  supplyCount: number;
  voidedSupplyCount: number;
  legacyCount: number;
  closureCount: number;
}

export interface LedgerCurrent {
  /** متحصلات معلقة الآن (مؤهلة غير مورَّدة) — ليست نشاط فترة. */
  outstandingProceeds: number;
  outstandingCommission: number;
  awaitingSupplyCount: number;
  /** معلق نقدي تراكمي لكل التوريدات السارية (كل الأوقات). */
  cashOutstandingTotal: number;
  commissionAccruedTotal: number;
}

export interface LedgerGap {
  type: 'LEGACY_NO_SNAPSHOT';
  settlementId: string;
  sheetNumber: string;
  companyName: string;
  closedAt: Date;
  note: string;
}

function inRange(d: Date, start: Date | null, end: Date | null): boolean {
  const t = d.getTime();
  if (start && t < start.getTime()) return false;
  if (end && t >= end.getTime()) return false;
  return true;
}

export class FinanceLedgerService {
  async ledger(filter: { companyId?: string; companyName?: string; from?: string; to?: string }): Promise<{
    entries: LedgerEntry[];
    period: LedgerPeriod;
    current: LedgerCurrent;
    gaps: LedgerGap[];
  }> {
    const { companyId, companyName, from, to } = filter;
    if (from !== undefined && !DATE_RE.test(from)) {
      throw new AppError('صيغة التاريخ يجب أن تكون YYYY-MM-DD', 400, 'VALIDATION_ERROR');
    }
    if (to !== undefined && !DATE_RE.test(to)) {
      throw new AppError('صيغة التاريخ يجب أن تكون YYYY-MM-DD', 400, 'VALIDATION_ERROR');
    }
    if (from && to) assertValidRange(from, to, 3700);
    const start = from ? cairoMidnightUTC(from) : null;
    const end = to ? new Date(cairoMidnightUTC(to).getTime() + 24 * 60 * 60 * 1000) : null;

    const [supplies, closures, legacy] = await Promise.all([
      prisma.companySupply.findMany({
        where: {
          ...(companyId ? { companyId } : {}),
          ...(companyName ? { companyName } : {}),
        },
        orderBy: { supplyDate: 'asc' },
        take: 5000,
      }),
      // إقفالات الشركات هي النشاط المالي الدوري (تقفيل الشيت التشغيلي أُزيل §9)
      prisma.companyClosure.findMany({
        where: {
          ...(companyId ? { companyId } : {}),
          ...(companyName ? { companyName } : {}),
        },
        orderBy: { createdAt: 'asc' },
        take: 5000,
      }),
      prisma.settlement.findMany({
        where: {
          ...(companyId ? { companyId } : {}),
          ...(companyName ? { companyName } : {}),
        },
        orderBy: { closedAt: 'asc' },
        take: 5000,
      }),
    ]);

    const entries: LedgerEntry[] = [];
    const gaps: LedgerGap[] = [];

    for (const c of closures) {
      if (!inRange(c.createdAt, start, end)) continue;
      entries.push({
        kind: 'COMPANY_CLOSURE',
        id: c.id,
        date: c.createdAt,
        companyId: c.companyId,
        companyName: c.companyName,
        sheetNumber: null,
        status: c.status,
        detail: {
          periodFrom: c.periodFrom,
          periodTo: c.periodTo,
          ordersCount: c.ordersCount,
          proceeds: c.proceedsTotal,
          companyCommission: c.commissionTotal,
          courierPayouts: c.courierTotal,
          officeNet: c.officeNet,
          companyNet: c.companyNet,
        },
      });
    }

    let proceedsSupplied = 0;
    let cashReceived = 0;
    let commissionAccrued = 0;
    let supplyCount = 0;
    let voidedSupplyCount = 0;
    for (const s of supplies) {
      if (s.status === 'Void') voidedSupplyCount += 1;
      if (!inRange(s.supplyDate, start, end)) continue;
      entries.push({
        kind: 'COMPANY_SUPPLY',
        id: s.id,
        date: s.supplyDate,
        companyId: s.companyId,
        companyName: s.companyName,
        sheetNumber: null,
        status: s.status,
        detail: {
          ordersCount: s.ordersCount,
          sheetNumbers: JSON.parse(s.sheetNumbersJson || '[]') as string[],
          proceedsTotal: s.proceedsTotal,
          commissionAccruedTotal: s.commissionAccruedTotal,
          courierPayableTotal: s.courierPayableTotal,
          amountReceived: s.amountReceived,
          difference: s.difference,
          paymentState: s.paymentState,
          discrepancyReason: s.discrepancyReason,
        },
      });
      if (s.status !== 'Completed') continue;
      supplyCount += 1;
      proceedsSupplied = round2(proceedsSupplied + s.proceedsTotal);
      cashReceived = round2(cashReceived + s.amountReceived);
      commissionAccrued = round2(commissionAccrued + s.commissionAccruedTotal);
    }

    let legacySettledNet = 0;
    let legacyCommission = 0;
    let legacyCount = 0;
    for (const r of legacy) {
      if (!inRange(r.closedAt, start, end)) continue;
      const hasSnapshot = !!r.ordersJson;
      entries.push({
        kind: 'LEGACY_SETTLEMENT',
        id: r.id,
        date: r.closedAt,
        companyId: r.companyId,
        companyName: r.companyName,
        sheetNumber: r.sheetNumber,
        status: r.status,
        detail: {
          ordersCount: r.ordersCount,
          collectedTotal: r.collectedTotal,
          companyCommissionTotal: r.companyCommissionTotal,
          courierPayoutsTotal: r.courierPayoutsTotal,
          companyDue: r.companyDue,
          officeNet: r.officeNet,
          rulesVersion: r.rulesVersion || 'v1-legacy',
          hasSnapshot,
        },
      });
      legacyCount += 1;
      legacySettledNet = round2(legacySettledNet + r.companyDue);
      legacyCommission = round2(legacyCommission + r.companyCommissionTotal);
      if (!hasSnapshot) {
        gaps.push({
          type: 'LEGACY_NO_SNAPSHOT',
          settlementId: r.id,
          sheetNumber: r.sheetNumber,
          companyName: r.companyName,
          closedAt: r.closedAt,
          note: 'سجل قديم بلا لقطة أوردرات — يُعرض كما هو ولا تُخترع قيمه',
        });
      }
    }

    entries.sort((a, b) => a.date.getTime() - b.date.getTime());

    // الرصيد الحالي (as-of-now) — مستقل عن الفترة المختارة.
    const openOrders = await prisma.order.findMany({
      where: {
        status: 'OK',
        supplyId: null,
        settlementId: null,
        ...(companyId ? { companyId } : {}),
        ...(companyName ? { companyName } : {}),
      },
    });
    const [companies, couriers] = await Promise.all([
      prisma.company.findMany(),
      prisma.courier.findMany(),
    ]);
    const companyById = new Map(companies.map(c => [c.id, c]));
    const courierById = new Map(couriers.map(c => [c.id, c]));
    let outstandingProceeds = 0;
    let outstandingCommission = 0;
    for (const o of openOrders) {
      const attributedId = o.deliveredByCourierId || o.courierId;
      const f = computeOrderFinance(
        {
          status: o.status,
          subStatus: o.subStatus,
          previousStatus: o.previousStatus,
          collectedAmount: o.collectedAmount,
          codAmount: o.codAmount,
          companyCommission: o.companyCommission,
          companyId: o.companyId,
          courierCommission: o.courierCommission,
          courierId: o.courierId,
          courierName: o.courierName,
          deliveredByCourierId: o.deliveredByCourierId,
          deliveredByCourierName: o.deliveredByCourierName,
          settlementId: o.settlementId,
        },
        o.companyId ? companyById.get(o.companyId)?.commission : null,
        attributedId ? courierById.get(attributedId)?.commission : null
      );
      if (!f.commissionable) continue;
      outstandingProceeds = round2(outstandingProceeds + f.collected);
      outstandingCommission = round2(outstandingCommission + f.companyCommission);
    }

    const allCompleted = await prisma.companySupply.findMany({
      where: {
        status: 'Completed',
        ...(companyId ? { companyId } : {}),
        ...(companyName ? { companyName } : {}),
      },
      select: { proceedsTotal: true, amountReceived: true, commissionAccruedTotal: true },
    });
    let cashOutstandingTotal = 0;
    let commissionAccruedTotal = 0;
    for (const s of allCompleted) {
      cashOutstandingTotal = round2(cashOutstandingTotal + (s.proceedsTotal - s.amountReceived));
      commissionAccruedTotal = round2(commissionAccruedTotal + s.commissionAccruedTotal);
    }

    return {
      entries,
      period: {
        from: from || null,
        to: to || null,
        proceedsSupplied,
        cashReceived,
        cashOutstanding: round2(proceedsSupplied - cashReceived),
        commissionAccrued,
        legacySettledNet,
        legacyCommission,
        supplyCount,
        voidedSupplyCount,
        legacyCount,
        closureCount: entries.filter(e => e.kind === 'COMPANY_CLOSURE').length,
      },
      current: {
        outstandingProceeds,
        outstandingCommission,
        awaitingSupplyCount: openOrders.length,
        cashOutstandingTotal,
        commissionAccruedTotal,
      },
      gaps,
    };
  }
}

export const financeLedgerService = new FinanceLedgerService();
