/**
 * finance.ts — المصدر الوحيد للحقيقة المالية (Single Source of Truth).
 *
 * كل الحسابات المالية في النظام (تسويات، تقارير محاسبية، أداء، صادرات)
 * يجب أن تمر من هنا. ممنوع حساب العمولات أو المستحقات في أي مكان آخر
 * بمعادلات مستقلة — أي منطق مالي مكرر خارج هذا الملف يعتبر خطأ معماريا.
 *
 * القواعد (نهائية):
 * - العمولات مبالغ ثابتة بالجنيه (EGP) لكل أوردر مؤهل — ليست نسبا.
 * - تجاوز مستوى الأوردر (order.companyCommission / order.courierCommission)
 *   يُحترم دائما، والصفر الصريح يبقى صفرا (nullish فقط — لا ||).
 * - FULL / SHIPPING_ONLY / PARTIAL / EXCHANGE: مولدة للعمولات على المحصل الفعلي.
 * - CR: مولدة لعمولة الشركة وعمولة المندوب حتى لو المحصل صفر.
 *   المحصل لا يُخترع — صفر يعني صفرا، والعمولة تُحسب على حدة.
 * - CANCELLED قبل التسليم: غير مولدة لأي عمولة.
 * - companyDue = collectedTotal - companyCommissionTotal (قد يكون سالبا — لا clamp).
 * - officeNet = companyCommissionTotal - courierPayoutsTotal (قد يكون سالبا — لا clamp).
 * - المبالغ تُقرب لرقمين عشريين في كل خطوة تجميع (round2) لتفادي أخطاء التعويم.
 */

// ===================== الأنواع =====================

/** التصنيف المالي الصريح لكل أوردر — أي حالة بلا قاعدة تُصنف NON_FINANCIAL للمراجعة. */
export type OutcomeKind =
  | 'FULL'
  | 'SHIPPING_ONLY'
  | 'PARTIAL'
  | 'EXCHANGE'
  | 'CR'
  | 'CANCELLED'
  /** OK بدون subStatus (بيانات قديمة): مولد للعمولة استمراريةً، مع flag مراجعة. */
  | 'DELIVERED_UNSPECIFIED'
  /** حالات لا مالية لها: BL/OD/POSTPONED/FOLLOW/RETURNED_TO_SENDER بلا سابقة/غير معروفة. */
  | 'NON_FINANCIAL';

export type AttributionSource = 'recorded' | 'current' | 'none';

export interface OrderFinanceInput {
  status: string;
  subStatus: string | null;
  previousStatus?: string | null;
  collectedAmount?: number | null;
  codAmount: number;
  companyCommission?: number | null;
  companyId?: string | null;
  courierCommission?: number | null;
  courierId?: string | null;
  courierName?: string | null;
  deliveredByCourierId?: string | null;
  deliveredByCourierName?: string | null;
  settlementId?: string | null;
  /** مرجع توريد الشركة الجديد — منفصل عن settlementId التاريخي، لا يغيّر معناه. */
  supplyId?: string | null;
}

export interface OrderFinance {
  /** التصنيف المالي النهائي. */
  outcome: OutcomeKind;
  /** هل يولد عمولات (يدخل التسويات والمجاميع المالية)؟ */
  commissionable: boolean;
  /** المحصل الفعلي فقط — لا يُخترع مبلغ أبدا. */
  collected: number;
  /** عمولة الشركة المطبقة على هذا الأوردر. */
  companyCommission: number;
  /** عمولة المندوب المطبقة على هذا الأوردر. */
  courierCommission: number;
  /** المندوب المستحق لعمولة هذا الأوردر (المسلِّم الفعلي). */
  attributedCourierId: string | null;
  attributedCourierName: string;
  /** مصدر الإسناد: مسجل لحظة التسليم، أم المندوب الحالي، أم لا يوجد. */
  attributionSource: AttributionSource;
  /** صافي الشركة لهذا الأوردر = المحصل − عمولة الشركة (قد يكون سالبا). */
  companyDue: number;
  /** true إذا كان الأوردر داخل تسوية مغلقة (المعنى التاريخي — settlementId فقط). */
  isSettled: boolean;
  /** true إذا كان الأوردر ضمن توريد شركة مسجل (supplyId) — منفصل عن isSettled. */
  isSupplied: boolean;
  /** true إذا اكتمل إرجاعه فيزيائيا (لا يعكس العمولات — للعرض فقط). */
  isReturned: boolean;
  /** true إذا احتاج مراجعة بشرية (إسناد مفقود أو تصنيف غير محدد). */
  needsReview: boolean;
  /** سبب الإدراج/الاستبعاد المالي — يظهر في تقارير التدقيق. */
  inclusionReason: string;
}

export interface CompanyFinanceTotals {
  companyId: string | null;
  companyName: string;
  ordersCount: number;
  fullCount: number;
  shippingOnlyCount: number;
  partialCount: number;
  exchangeCount: number;
  crCount: number;
  cancelledCount: number;
  unspecifiedCount: number;
  nonFinancialCount: number;
  /** عدد النتائج المولدة للعمولة (FULL+SHIPPING_ONLY+PARTIAL+EXCHANGE+CR+UNSPECIFIED). */
  commissionableCount: number;
  collectedTotal: number;
  companyCommissionTotal: number;
  courierPayoutsTotal: number;
  companyDue: number;
  officeNet: number;
  reviewCount: number;
}

// ===================== أدوات =====================

/** تقريب مالي لرقمين عشريين — يطبق في كل خطوة تجميع. */
export function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

// ===================== التصنيف =====================

/**
 * خريطة الحالة → المعالجة المالية (صريحة — لا تخمين).
 * COLLECTED: مشتق من subStatus (التسوية لا تمسح النوع الفرعي).
 * RETURNED_TO_SENDER: مشتق من previousStatus (الإرجاع لا يعكس العمولة).
 */
export function classifyOutcome(o: {
  status: string;
  subStatus: string | null;
  previousStatus?: string | null;
}): OutcomeKind {
  const sub = o.subStatus;
  const fromSub = (s: string | null): OutcomeKind => {
    if (s === 'FULL') return 'FULL';
    if (s === 'SHIPPING_ONLY') return 'SHIPPING_ONLY';
    if (s === 'PARTIAL') return 'PARTIAL';
    if (s === 'EXCHANGE') return 'EXCHANGE';
    return 'DELIVERED_UNSPECIFIED';
  };

  switch (o.status) {
    case 'OK':
      return fromSub(sub);
    case 'CR':
      return 'CR';
    case 'CANCELLED':
      return 'CANCELLED';
    case 'COLLECTED':
      return fromSub(sub);
    case 'RETURNED_TO_SENDER':
      if (o.previousStatus === 'CR') return 'CR';
      if (o.previousStatus === 'CANCELLED') return 'CANCELLED';
      if (o.previousStatus === 'OK' || o.previousStatus === 'COLLECTED') return fromSub(sub);
      return 'NON_FINANCIAL';
    default:
      // BL / OD / POSTPONED / FOLLOW / أي حالة غير معروفة: غير مالية — تُراجع ولا تُخترع لها نتيجة
      return 'NON_FINANCIAL';
  }
}

// ===================== حساب الأوردر =====================

function resolveCompanyCommission(
  o: OrderFinanceInput,
  companyRate: number | null | undefined
): number {
  if (o.companyCommission !== null && o.companyCommission !== undefined) {
    return Number(o.companyCommission);
  }
  return Number(companyRate) || 0;
}

function resolveCourierCommission(
  o: OrderFinanceInput,
  courierRate: number | null | undefined
): number {
  if (o.courierCommission !== null && o.courierCommission !== undefined) {
    return Number(o.courierCommission);
  }
  return Number(courierRate) || 0;
}

function collectedOf(o: OrderFinanceInput, outcome: OutcomeKind): number {
  // FULL بمبلغ مفقود: يُحتسب صفرا (لا يُعَدّ مال لم يُحصَّل) — والمراجعة تُفرض أدناه.
  // لا استبدال صامت بـCOD إطلاقا (قاعدة معتمدة OQ2: محافظ، بانتظار التأكيد).
  if (outcome === 'FULL') return o.collectedAmount ?? 0;
  if (outcome === 'DELIVERED_UNSPECIFIED') return o.collectedAmount ?? 0;
  // EXCHANGE: المبلغ البديل الصريح أولا (قد يكون صفرا أو سالبا)؛ عند غيابه
  // يُستخدم سعر الأوردر الأصلي (COD) — قاعدة معتمدة: الاستبدال بلا سعر بديل
  // يعني مبادلة بنفس القيمة فلا يُصفَّر التحصيل ولا يُحتسب مرتين.
  if (outcome === 'EXCHANGE') return o.collectedAmount ?? o.codAmount;
  // SHIPPING_ONLY / PARTIAL / CR: المحصل الفعلي فقط (قد يكون صفرا أو سالبا)
  return o.collectedAmount ?? 0;
}

/**
 * الحساب المالي الموحد للأوردر الواحد.
 * companyRate/courierRate: السعران المطبقان (من الشركة/المندوب) عند غياب تجاوز الأوردر.
 */
export function computeOrderFinance(
  o: OrderFinanceInput,
  companyRate: number | null | undefined,
  courierRate: number | null | undefined
): OrderFinance {
  const outcome = classifyOutcome(o);
  const isSettled = !!o.settlementId;
  const isSupplied = !!o.supplyId;
  const isReturned = o.status === 'RETURNED_TO_SENDER';
  const commissionable =
    outcome === 'FULL' ||
    outcome === 'SHIPPING_ONLY' ||
    outcome === 'PARTIAL' ||
    outcome === 'EXCHANGE' ||
    outcome === 'CR' ||
    outcome === 'DELIVERED_UNSPECIFIED';

  const collected = round2(commissionable ? collectedOf(o, outcome) : 0);
  const companyCommission = round2(commissionable ? resolveCompanyCommission(o, companyRate) : 0);
  const courierCommission = round2(commissionable ? resolveCourierCommission(o, courierRate) : 0);

  // إسناد المندوب: المسجل لحظة التسليم أولا، ثم الحالي، ثم لا يوجد (مراجعة)
  let attributedCourierId: string | null = null;
  let attributedCourierName = 'بدون مندوب';
  let attributionSource: AttributionSource = 'none';
  if (commissionable) {
    if (o.deliveredByCourierId || o.deliveredByCourierName) {
      attributedCourierId = o.deliveredByCourierId || null;
      attributedCourierName = o.deliveredByCourierName || 'بدون مندوب';
      attributionSource = 'recorded';
    } else if (o.courierId || o.courierName) {
      attributedCourierId = o.courierId || null;
      attributedCourierName = o.courierName || 'بدون مندوب';
      attributionSource = 'current';
    }
  }

  const fullMissingCollection =
    outcome === 'FULL' && (o.collectedAmount === null || o.collectedAmount === undefined);
  const needsReview =
    outcome === 'DELIVERED_UNSPECIFIED' ||
    fullMissingCollection ||
    (commissionable && attributionSource === 'none');

  let inclusionReason: string;
  if (!commissionable) {
    inclusionReason =
      outcome === 'CANCELLED'
        ? 'ملغي قبل التسليم — غير مولد للعمولات'
        : outcome === 'NON_FINANCIAL'
          ? 'حالة غير مالية — خارج الحسابات حتى التسليم'
          : 'غير مولد للعمولات';
  } else if (outcome === 'CR') {
    inclusionReason = `مرفوض (CR) — عمولة شركة ${companyCommission} ومندوب ${courierCommission} على محصل ${collected}`;
  } else if (outcome === 'DELIVERED_UNSPECIFIED') {
    inclusionReason = 'مسلم بدون نوع محدد (بيانات قديمة) — محسوب استمراريةً وبحاجة مراجعة';
  } else if (fullMissingCollection) {
    inclusionReason = `FULL بمبلغ تحصيل مفقود — يُحتسب صفرا مؤقتا ويتطلب تصحيحا (COD المرجعي ${o.codAmount})`;
  } else {
    inclusionReason = `${outcome} — عمولة شركة ${companyCommission} ومندوب ${courierCommission} على محصل ${collected}`;
  }

  return {
    outcome,
    commissionable,
    collected,
    companyCommission,
    courierCommission,
    attributedCourierId,
    attributedCourierName,
    attributionSource,
    companyDue: round2(collected - companyCommission),
    isSettled,
    isSupplied,
    isReturned,
    needsReview,
    inclusionReason,
  };
}

// ===================== التجميع =====================

export interface CourierFinanceShare {
  courierId: string | null;
  courierName: string;
  orderIds: string[];
  count: number;
  crCount: number;
  payout: number;
  needsReview: boolean;
}

export function emptyCompanyTotals(companyId: string | null, companyName: string): CompanyFinanceTotals {
  return {
    companyId,
    companyName,
    ordersCount: 0,
    fullCount: 0,
    shippingOnlyCount: 0,
    partialCount: 0,
    exchangeCount: 0,
    crCount: 0,
    cancelledCount: 0,
    unspecifiedCount: 0,
    nonFinancialCount: 0,
    commissionableCount: 0,
    collectedTotal: 0,
    companyCommissionTotal: 0,
    courierPayoutsTotal: 0,
    companyDue: 0,
    officeNet: 0,
    reviewCount: 0,
  };
}

export interface AggregatedCompanyFinance extends CompanyFinanceTotals {
  orderIds: string[];
  couriers: CourierFinanceShare[];
}

/**
 * تجميع مالية مجموعة أوردرات تابعة لشركة واحدة.
 * financeOfOrder: دالة تعطي مالية كل أوردر (تُحسب مرة واحدة لكل أوردر — لا ازدواج).
 */
export function aggregateCompanyFinance(
  companyId: string | null,
  companyName: string,
  items: Array<{ id: string; finance: OrderFinance }>
): AggregatedCompanyFinance {
  const t = emptyCompanyTotals(companyId, companyName);
  const orderIds: string[] = [];
  const courierMap = new Map<string, CourierFinanceShare>();

  for (const { id, finance: f } of items) {
    orderIds.push(id);
    t.ordersCount += 1;
    if (f.outcome === 'FULL') t.fullCount += 1;
    else if (f.outcome === 'SHIPPING_ONLY') t.shippingOnlyCount += 1;
    else if (f.outcome === 'PARTIAL') t.partialCount += 1;
    else if (f.outcome === 'EXCHANGE') t.exchangeCount += 1;
    else if (f.outcome === 'CR') t.crCount += 1;
    else if (f.outcome === 'CANCELLED') t.cancelledCount += 1;
    else if (f.outcome === 'DELIVERED_UNSPECIFIED') t.unspecifiedCount += 1;
    else t.nonFinancialCount += 1;

    if (f.needsReview) t.reviewCount += 1;
    if (!f.commissionable) continue;

    t.commissionableCount += 1;
    t.collectedTotal = round2(t.collectedTotal + f.collected);
    t.companyCommissionTotal = round2(t.companyCommissionTotal + f.companyCommission);
    t.courierPayoutsTotal = round2(t.courierPayoutsTotal + f.courierCommission);

    const key = f.attributedCourierId || `name:${f.attributedCourierName}`;
    const entry = courierMap.get(key) || {
      courierId: f.attributedCourierId,
      courierName: f.attributedCourierName,
      orderIds: [] as string[],
      count: 0,
      crCount: 0,
      payout: 0,
      needsReview: false,
    };
    entry.orderIds.push(id);
    entry.count += 1;
    if (f.outcome === 'CR') entry.crCount += 1;
    entry.payout = round2(entry.payout + f.courierCommission);
    if (f.attributionSource === 'none') entry.needsReview = true;
    courierMap.set(key, entry);
  }

  // لا clamp إطلاقا — السالب يُحفظ ويُعرض كما هو
  t.companyDue = round2(t.collectedTotal - t.companyCommissionTotal);
  t.officeNet = round2(t.companyCommissionTotal - t.courierPayoutsTotal);

  return {
    ...t,
    orderIds,
    couriers: [...courierMap.values()].sort((a, b) => b.payout - a.payout),
  };
}

/** مفتاح تجميع الشركة: المعرف أولا ثم الاسم (مطابق لمنطق منع الازدواج). */
export function companyKeyOf(o: { companyId: string | null; companyName: string }): string {
  return o.companyId || `name:${o.companyName}`;
}
