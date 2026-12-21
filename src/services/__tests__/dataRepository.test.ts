import { describe, it, expect, beforeEach } from 'vitest';
import {
  bulkImportOrders,
  canUpdateStatus,
  getOkCourierBlockReason,
  hasUpdateHistory,
  getFollowStart,
  isFollowOverdue,
  isFollowEntryTitle,
  applicableReturnReasons,
  findLocalDuplicateSettlement,
  upsertSheets,
  getNextSheetNumber,
  getCurrentUser,
  setCurrentUser,
  exportSnapshot,
  importSnapshot,
  canDeleteCompanyLocal,
  canDeleteCourierLocal,
} from '../dataRepository';
import { computeCompanyBlocks, filterSettlementOrders } from '../settlementCalc';
import { companyCommissionOfOrder } from '../serverSettlements';
import type { OrderItem, SheetItem } from '../../types';

const makeOrder = (waybill: string, overrides: Partial<OrderItem> = {}): OrderItem => ({
  id: `id-${waybill}`,
  waybill,
  companyName: 'كعبو إكسبريس',
  customerName: 'عميل',
  phone: '01000000000',
  address: 'عنوان',
  zone: 'الإسماعيلية',
  senderName: 'راسل',
  packageType: 'طرد',
  allowOpen: true,
  codAmount: 100,
  status: 'BL',
  shippingDate: '2026-01-01',
  timeline: [],
  ...overrides,
});

const makeSheet = (sheetNumber: string, orderIds: string[] = []): SheetItem => ({
  id: `sh-${sheetNumber}`,
  sheetNumber,
  courierId: 'c1',
  courierName: 'مندوب',
  date: '2026-01-01',
  zone: 'الإسماعيلية',
  orderIds,
});

beforeEach(() => {
  localStorage.clear();
});

describe('bulkImportOrders', () => {
  it('يضيف الأوردرات الجديدة فقط', () => {
    const current = [makeOrder('EGY-1')];
    const incoming = [makeOrder('EGY-1'), makeOrder('EGY-2', { customerName: 'عميل جديد' })];

    const result = bulkImportOrders(current, incoming);

    expect(result.added).toBe(1);
    expect(result.updated).toBe(1);
    expect(result.orders).toHaveLength(2);
    expect(result.orders.some(o => o.waybill === 'EGY-2')).toBe(true);
  });

  it('يتجاهل الأوردرات من غير بوليصة', () => {
    const result = bulkImportOrders([], [makeOrder('')]);
    expect(result.added).toBe(0);
    expect(result.orders).toHaveLength(0);
  });

  it('يحدّث بيانات الكتالوج ويحافظ على الحالة والتايم لاين للأوردر الموجود', () => {
    const existing = makeOrder('EGY-10', {
      status: 'OD',
      timeline: [{ title: 'ضرب', time: 'x', user: 'u' }],
    });
    const incoming = [makeOrder('EGY-10', { customerName: 'اسم معدل', codAmount: 500 })];

    const result = bulkImportOrders([existing], incoming);

    expect(result.orders[0]).toMatchObject({
      waybill: 'EGY-10',
      customerName: 'اسم معدل',
      codAmount: 500,
      status: 'OD',
    });
    expect(result.orders[0].timeline).toHaveLength(1);
  });

  it('يقارن البوالص بحساسية حالة الأحرف (case-insensitive)', () => {
    const current = [makeOrder('egy-5')];
    const result = bulkImportOrders(current, [makeOrder('EGY-5')]);
    expect(result.added).toBe(0);
    expect(result.updated).toBe(1);
  });
});

describe('canUpdateStatus', () => {
  it('يسمح بالانتقالات الصحيحة فقط', () => {
    expect(canUpdateStatus('BL', 'OD')).toBe(true);
    expect(canUpdateStatus('BL', 'CANCELLED')).toBe(true);
    expect(canUpdateStatus('BL', 'POSTPONED')).toBe(true);
    expect(canUpdateStatus('OD', 'OK')).toBe(true);
    expect(canUpdateStatus('OD', 'POSTPONED')).toBe(true);
    expect(canUpdateStatus('POSTPONED', 'BL')).toBe(true);
    expect(canUpdateStatus('POSTPONED', 'OD')).toBe(true);
    expect(canUpdateStatus('POSTPONED', 'OK')).toBe(true);
    expect(canUpdateStatus('OK', 'COLLECTED')).toBe(true);
    expect(canUpdateStatus('OK', 'POSTPONED')).toBe(true);
  });

  it('يمنع التراجع من الحالات النهائية', () => {
    expect(canUpdateStatus('COLLECTED', 'OD')).toBe(false);
    expect(canUpdateStatus('RETURNED_TO_SENDER', 'OK')).toBe(false);
  });

  it('يمنع القفز غير المسموح', () => {
    expect(canUpdateStatus('BL', 'COLLECTED')).toBe(false);
    expect(canUpdateStatus('OD', 'RETURNED_TO_SENDER')).toBe(false);
    expect(canUpdateStatus('POSTPONED', 'COLLECTED')).toBe(false);
    expect(canUpdateStatus('POSTPONED', 'RETURNED_TO_SENDER')).toBe(false);
  });

  it('نفس الحالة مسموح دائماً', () => {
    expect(canUpdateStatus('BL', 'BL')).toBe(true);
    expect(canUpdateStatus('POSTPONED', 'POSTPONED')).toBe(true);
  });

  it('الفولو مسموح من الحالات النشطة والمرفوضة والملغاة', () => {
    expect(canUpdateStatus('BL', 'FOLLOW')).toBe(true);
    expect(canUpdateStatus('OD', 'FOLLOW')).toBe(true);
    expect(canUpdateStatus('CR', 'FOLLOW')).toBe(true);
    expect(canUpdateStatus('CANCELLED', 'FOLLOW')).toBe(true);
    expect(canUpdateStatus('COLLECTED', 'FOLLOW')).toBe(false);
  });

  it('الأوكيه مسموح من حالات ما قبل التسليم فقط (CR/الملغي عبر إعادة التفعيل)', () => {
    expect(canUpdateStatus('BL', 'OK')).toBe(true);
    expect(canUpdateStatus('OD', 'OK')).toBe(true);
    expect(canUpdateStatus('POSTPONED', 'OK')).toBe(true);
    expect(canUpdateStatus('FOLLOW', 'OK')).toBe(true);
    expect(canUpdateStatus('CR', 'OK')).toBe(false);
    expect(canUpdateStatus('CANCELLED', 'OK')).toBe(false);
    expect(canUpdateStatus('CR', 'OD')).toBe(false);
    expect(canUpdateStatus('CANCELLED', 'OD')).toBe(false);
    expect(canUpdateStatus('COLLECTED', 'OK')).toBe(false);
    expect(canUpdateStatus('RETURNED_TO_SENDER', 'OK')).toBe(false);
  });

  it('تصحيح OK الخاطئ مسموح للحالات غير النهائية (CANCELLED/POSTPONED/FOLLOW)', () => {
    expect(canUpdateStatus('OK', 'CANCELLED')).toBe(true);
    expect(canUpdateStatus('OK', 'POSTPONED')).toBe(true);
    expect(canUpdateStatus('OK', 'FOLLOW')).toBe(true);
    // النهائية المالية/التشغيلية المباشرة تبقى عبر مساراتها الرسمية
    expect(canUpdateStatus('OK', 'BL')).toBe(false);
    expect(canUpdateStatus('OK', 'OD')).toBe(false);
  });
});

describe('hasUpdateHistory', () => {
  it('يعتبر المتغير الحالة محدثا', () => {
    expect(hasUpdateHistory({ status: 'OK', timeline: [] })).toBe(true);
    expect(hasUpdateHistory({ status: 'POSTPONED', timeline: [] })).toBe(true);
  });

  it('لا يعتبر التوزيع وحده تحديثا', () => {
    expect(hasUpdateHistory({ status: 'BL', timeline: [] })).toBe(false);
    expect(
      hasUpdateHistory({
        status: 'OD',
        timeline: [{ title: 'استلام الشحنة بالفرع' }, { title: 'ضرب على المندوب (أحمد)' }],
      })
    ).toBe(false);
  });

  it('يعتبر المنقول والمعدل محدثا', () => {
    expect(
      hasUpdateHistory({
        status: 'OD',
        timeline: [{ title: 'استلام الشحنة بالفرع' }, { title: 'نقل من شيت 1 إلى شيت 2' }],
      })
    ).toBe(true);
    expect(hasUpdateHistory({ status: 'BL', timeline: [{ title: 'تأجيل لتاريخ x' }] })).toBe(true);
  });
});

describe('Follow overdue rule', () => {
  const daysAgo = (d: number): string => new Date(Date.now() - d * 24 * 60 * 60 * 1000).toISOString();

  it('يحدد بداية فترة المتابعة من حدث المتابعة نفسه', () => {
    const start = getFollowStart({
      timeline: [
        { title: 'استلام الشحنة بالفرع', time: daysAgo(10) },
        { title: 'ضرب على المندوب (أحمد)', time: daysAgo(5) },
        { title: 'تحديث الحالة إلى FOLLOW', time: daysAgo(4) },
      ],
    });
    expect(start).not.toBeNull();
    expect(start!.getTime()).toBeLessThan(Date.now() - 3 * 24 * 60 * 60 * 1000);
  });

  it('المتابعة الأقدم من 3 أيام مؤهلة والأحدث ليست مؤهلة', () => {
    expect(
      isFollowOverdue({ status: 'FOLLOW', timeline: [{ title: 'متابعة (FOLLOW)', time: daysAgo(4) }] })
    ).toBe(true);
    expect(
      isFollowOverdue({ status: 'FOLLOW', timeline: [{ title: 'متابعة (FOLLOW)', time: daysAgo(1) }] })
    ).toBe(false);
    expect(
      isFollowOverdue({ status: 'OD', timeline: [{ title: 'متابعة (FOLLOW)', time: daysAgo(9) }] })
    ).toBe(false);
    expect(isFollowOverdue({ status: 'FOLLOW', timeline: [] })).toBe(false);
  });

  it('الحد صارم: 72 ساعة تماما غير مؤهلة، وثانية واحدة بعدها مؤهلة', () => {
    const H = 3 * 24 * 60 * 60 * 1000;
    const start = Date.now() - 10 * 24 * 60 * 60 * 1000;
    const tl = [{ title: 'متابعة (FOLLOW)', time: new Date(start).toISOString() }];
    // المساواة التامة (لا تجاوز) — غير مؤهلة
    expect(isFollowOverdue({ status: 'FOLLOW', timeline: tl }, new Date(start + H))).toBe(false);
    // تجاوز بثانية واحدة — مؤهلة
    expect(isFollowOverdue({ status: 'FOLLOW', timeline: tl }, new Date(start + H + 1000))).toBe(true);
  });

  it('التاريخ التالف أو الغائب لا يؤهل الأوردر تلقائيا', () => {
    expect(
      isFollowOverdue({ status: 'FOLLOW', timeline: [{ title: 'متابعة (FOLLOW)', time: 'not-a-date' }] })
    ).toBe(false);
    expect(isFollowOverdue({ status: 'FOLLOW', timeline: [{ title: 'متابعة (FOLLOW)' }] })).toBe(false);
    expect(isFollowOverdue({ status: 'FOLLOW' })).toBe(false);
  });
});

describe('Settlement commission rules (local calc)', () => {
  const companies = [{ id: 'c1', name: 'Magix', commission: 40, createdAt: 'x' }];
  const couriers = [{ id: 'k1', name: 'مندوب', phone: '0', zone: 'ز', commission: 30 }];

  const base = (over: Partial<OrderItem> = {}): OrderItem => ({
    ...makeOrder('EGY-X'),
    companyId: 'c1',
    courierId: 'k1',
    courierName: 'مندوب',
    status: 'OK',
    collectedAmount: 1000,
    ...over,
  });

  it('المسلم الكلي: عمولة شركة ومندوب كاملة', () => {
    const [b] = computeCompanyBlocks([base({ id: 'a', waybill: 'A' })], companies, couriers);
    expect(b.ordersCount).toBe(1);
    expect(b.companyCommissionTotal).toBe(40);
    expect(b.courierPayoutsTotal).toBe(30);
    expect(b.companyDue).toBe(960);
    expect(b.officeNet).toBe(10);
  });

  it('الجزئي: المحصل الفعلي فقط وعمولة كاملة', () => {
    const [b] = computeCompanyBlocks(
      [base({ id: 'a', waybill: 'A', subStatus: 'PARTIAL', collectedAmount: 500 })],
      companies,
      couriers
    );
    expect(b.collectedTotal).toBe(500);
    expect(b.companyCommissionTotal).toBe(40);
    expect(b.companyDue).toBe(460);
  });

  it('المرفوض (CR): عمولة شركة ومندوب على محصل صفري — الملغي: صفر', () => {
    const [b] = computeCompanyBlocks(
      [
        base({ id: 'a', waybill: 'A', status: 'CR', collectedAmount: 0, courierCommission: 99 }),
        base({
          id: 'b',
          waybill: 'B',
          status: 'CANCELLED',
          collectedAmount: 0,
          companyCommission: 99,
        }),
      ],
      companies,
      couriers
    );
    // CR مولدة للعمولات (40 شركة + 99 مندوب override) على محصل صفر
    expect(b.crCount).toBe(1);
    expect(b.companyCommissionTotal).toBe(40);
    expect(b.courierPayoutsTotal).toBe(99);
    expect(b.collectedTotal).toBe(0);
    expect(b.companyDue).toBe(-40);
    expect(b.cancelledCount).toBe(1);
  });

  it('FULL بمبلغ مفقود: صفر + مراجعة (لا COD صامت)', () => {
    const [b] = computeCompanyBlocks(
      [base({ id: 'a', waybill: 'A', subStatus: 'FULL', collectedAmount: undefined, codAmount: 1000 })],
      companies,
      couriers
    );
    expect(b.ordersCount).toBe(1);
    expect(b.collectedTotal).toBe(0);
    expect(b.companyCommissionTotal).toBe(40);
    expect(b.reviewCount).toBe(1);
  });

  it('الاستبدال السالب: الإشارة محفوظة في المحصل والصافي', () => {
    const [b] = computeCompanyBlocks(
      [base({ id: 'a', waybill: 'A', subStatus: 'EXCHANGE', codAmount: 300, collectedAmount: -200 })],
      companies,
      couriers
    );
    expect(b.collectedTotal).toBe(-200);
    expect(b.companyCommissionTotal).toBe(40);
    expect(b.companyDue).toBe(-240);
  });

  it('صافي الشركة السالب يبقى كما هو بدون حد أدنى', () => {
    const [b] = computeCompanyBlocks(
      [base({ id: 'a', waybill: 'A', collectedAmount: 10 })],
      companies,
      couriers
    );
    expect(b.companyDue).toBe(-30);
  });

  it('فلتر الأهلية يشمل المرفوض (CR مولدة) ويستبعد الملغي والمتقفل', () => {
    const list = filterSettlementOrders(
      [
        base({ id: 'a', waybill: 'A' }),
        base({ id: 'b', waybill: 'B', status: 'CR' }),
        base({ id: 'c', waybill: 'C', settlementId: 'st-1' }),
        base({ id: 'd', waybill: 'D', status: 'BL' }),
        base({ id: 'e', waybill: 'E', status: 'CANCELLED' }),
      ],
      {}
    );
    expect(list.map(o => o.id)).toEqual(['a', 'b']);
  });

  it('override صفري صريح يبقى صفرا (تكافؤ مع السيرفر)', () => {
    expect(companyCommissionOfOrder({ companyCommission: 0, companyId: 'c1' }, companies)).toBe(0);
    expect(companyCommissionOfOrder({ companyCommission: 55, companyId: 'c1' }, companies)).toBe(55);
    expect(companyCommissionOfOrder({ companyCommission: undefined, companyId: 'c1' }, companies)).toBe(40);
  });

  it('الشحن فقط والاستبدال: عمولة كاملة على المحصل الفعلي', () => {
    const [b] = computeCompanyBlocks(
      [
        base({ id: 'a', waybill: 'A', subStatus: 'SHIPPING_ONLY', codAmount: 750, collectedAmount: 60 }),
        base({ id: 'b', waybill: 'B', subStatus: 'EXCHANGE', codAmount: 300, collectedAmount: 0 }),
      ],
      companies,
      couriers
    );
    expect(b.ordersCount).toBe(2);
    expect(b.collectedTotal).toBe(60);
    expect(b.companyCommissionTotal).toBe(80);
    expect(b.courierPayoutsTotal).toBe(60);
    expect(b.companyDue).toBe(-20);
    expect(b.officeNet).toBe(20);
  });

  it('المحصل منفصل عن قيمة الأوردر (جزئي 200 من 500)', () => {
    const [b] = computeCompanyBlocks(
      [base({ id: 'a', waybill: 'A', subStatus: 'PARTIAL', codAmount: 500, collectedAmount: 200 })],
      companies,
      couriers
    );
    expect(b.collectedTotal).toBe(200);
    expect(b.companyCommissionTotal).toBe(40);
    expect(b.companyDue).toBe(160);
    expect(b.officeNet).toBe(10);
  });

  it('تكافؤ سيرفر/محلي: نفس البيانات تعطي نفس المجاميع', () => {
    // نفس الأرقام المثبتة في اختبارات السيرفر (SHIPPING_ONLY 60/750 + EXCHANGE 0/300)
    const [b] = computeCompanyBlocks(
      [
        base({
          id: 'a',
          waybill: 'A',
          companyId: 'c1',
          subStatus: 'SHIPPING_ONLY',
          codAmount: 750,
          collectedAmount: 60,
        }),
        base({
          id: 'b',
          waybill: 'B',
          companyId: 'c1',
          subStatus: 'EXCHANGE',
          codAmount: 300,
          collectedAmount: 0,
        }),
      ],
      [{ id: 'c1', name: 'HCo', commission: 25, createdAt: 'x' }],
      [{ id: 'k1', name: 'مندوب', phone: '0', zone: 'ز', commission: 10 }]
    );
    expect(b.ordersCount).toBe(2);
    expect(b.collectedTotal).toBe(60);
    expect(b.companyCommissionTotal).toBe(50);
    expect(b.courierPayoutsTotal).toBe(20);
    expect(b.companyDue).toBe(10);
    expect(b.officeNet).toBe(30);
  });
});

describe('Follow entry titles (audit fix)', () => {
  const daysAgo = (d: number): string => new Date(Date.now() - d * 24 * 60 * 60 * 1000).toISOString();

  it('يقبل عناوين الدخول الفعلي فقط', () => {
    expect(isFollowEntryTitle('متابعة (FOLLOW)')).toBe(true);
    expect(isFollowEntryTitle('تحديث الحالة إلى FOLLOW')).toBe(true);
    expect(isFollowEntryTitle('تحديث من شيت 5 (FOLLOW)')).toBe(true);
  });

  it('يرفض الملاحظات اليدوية التي تبدأ بمتابعة', () => {
    expect(isFollowEntryTitle('متابعة هاتفية مع العميل')).toBe(false);
    expect(isFollowEntryTitle('متابعة')).toBe(false);
    expect(isFollowEntryTitle('استلام الشحنة بالفرع')).toBe(false);
    expect(isFollowEntryTitle('نقل من شيت 1 إلى شيت 2')).toBe(false);
  });

  it('ملاحظة يدوية حديثة لا تعيد ضبط مؤقت متابعة قديمة', () => {
    expect(
      isFollowOverdue({
        status: 'FOLLOW',
        timeline: [
          { title: 'متابعة (FOLLOW)', time: daysAgo(4) },
          { title: 'متابعة هاتفية مع العميل', time: daysAgo(1) },
        ],
      })
    ).toBe(true);
  });

  it('الخروج من FOLLOW ثم العودة يستخدم أحدث دخول فعلي', () => {
    expect(
      isFollowOverdue({
        status: 'FOLLOW',
        timeline: [
          { title: 'متابعة (FOLLOW)', time: daysAgo(10) },
          { title: 'ضرب على المندوب (أحمد)', time: daysAgo(5) },
          { title: 'تحديث الحالة إلى FOLLOW', time: daysAgo(1) },
        ],
      })
    ).toBe(false);
    expect(
      getFollowStart({
        timeline: [
          { title: 'متابعة (FOLLOW)', time: daysAgo(10) },
          { title: 'تحديث الحالة إلى FOLLOW', time: daysAgo(5) },
        ],
      })!.getTime()
    ).toBeLessThan(Date.now() - 4 * 24 * 60 * 60 * 1000);
  });
});

describe('applicableReturnReasons parity', () => {
  it('يطابق قواعد السيرفر لكل الحالات', () => {
    expect(applicableReturnReasons({ status: 'CR' })).toEqual(['CR']);
    expect(applicableReturnReasons({ status: 'CANCELLED' })).toEqual(['CANCEL_SHIPMENT']);
    expect(applicableReturnReasons({ status: 'OK', subStatus: 'FULL' })).toEqual([]);
    expect(applicableReturnReasons({ status: 'OK', subStatus: null })).toEqual([]);
    expect(applicableReturnReasons({ status: 'OK', subStatus: 'PARTIAL' })).toEqual(['PARTIAL']);
    expect(applicableReturnReasons({ status: 'OK', subStatus: 'SHIPPING_ONLY' })).toEqual(['SHIPPING_ONLY']);
    expect(applicableReturnReasons({ status: 'OK', subStatus: 'EXCHANGE' })).toEqual(['EXCHANGE']);
    expect(applicableReturnReasons({ status: 'COLLECTED', subStatus: 'PARTIAL' })).toEqual(['PARTIAL']);
    expect(applicableReturnReasons({ status: 'BL' })).toEqual([]);
    expect(applicableReturnReasons({ status: 'OD' })).toEqual([]);
  });
});

describe('findLocalDuplicateSettlement', () => {
  const rec = (sheetNumber: string, companyId?: string | null, companyName = 'Magix') =>
    ({ sheetNumber, companyId: companyId ?? null, companyName }) as Record<string, unknown>;

  it('يكتشف التكرار لنفس الشيت والشركة', () => {
    const records = [rec('5', 'c1')];
    expect(findLocalDuplicateSettlement(records, ['5'], 'c1', 'Magix')).not.toBeNull();
    expect(findLocalDuplicateSettlement(records, ['6'], 'c1', 'Magix')).toBeNull();
    expect(findLocalDuplicateSettlement(records, ['5'], 'c2', 'Magix')).toBeNull();
  });

  it('يطابق بالاسم عند غياب companyId', () => {
    const records = [rec('5', null, 'NoId Co')];
    expect(findLocalDuplicateSettlement(records, ['5'], undefined, 'NoId Co')).not.toBeNull();
    expect(findLocalDuplicateSettlement(records, ['5'], undefined, 'Other Co')).toBeNull();
  });
});

describe('getOkCourierBlockReason', () => {
  it('يرفض الأوكيه بدون مندوب', () => {
    expect(getOkCourierBlockReason({ waybill: 'EGY-1' })).not.toBeNull();
  });

  it('يقبل الأوكيه عند وجود مندوب', () => {
    expect(getOkCourierBlockReason({ waybill: 'EGY-1', courierId: 'c1', courierName: 'مندوب' })).toBeNull();
    expect(getOkCourierBlockReason({ waybill: 'EGY-2', courierName: 'مندوب' })).toBeNull();
  });
});

describe('upsertSheets / getNextSheetNumber', () => {
  it('يضيف شيت جديد إذا لم يوجد', () => {
    const result = upsertSheets([], makeSheet('1'));
    expect(result).toHaveLength(1);
  });

  it('يحدّث الشيت الموجود بدل التكرار', () => {
    const existing = makeSheet('1', ['a']);
    const updated = makeSheet('1', ['a', 'b']);
    const result = upsertSheets([existing], updated);
    expect(result).toHaveLength(1);
    expect(result[0].orderIds).toEqual(['a', 'b']);
  });

  it('يحسب رقم الشيت التالي من أعلى رقم موجود', () => {
    const sheets = [makeSheet('3'), makeSheet('7')];
    expect(getNextSheetNumber(sheets)).toBe('8');
  });

  it('يرجع 1 إذا مفيش شيتات', () => {
    expect(getNextSheetNumber([])).toBe('1');
  });
});

describe('المستخدم الحالي', () => {
  it('يرجع المستخدم الأول افتراضياً', () => {
    expect(getCurrentUser()).toBe('مدير الفرع (أدمن)');
  });

  it('يحفظ ويسترجع المستخدم المختار', () => {
    setCurrentUser('الكاشير (محمود فتحي)');
    expect(getCurrentUser()).toBe('الكاشير (محمود فتحي)');
  });
});

describe('exportSnapshot / importSnapshot', () => {
  it('يصرّف snapshot صالح ويستعيده', () => {
    saveFixture();
    const snap = exportSnapshot();
    expect(snap.app).toBe('express-logistics-system');
    expect(snap.orders.length).toBeGreaterThan(0);

    const result = importSnapshot(snap);
    expect(result.ok).toBe(true);
  });

  it('يرفض الملفات الغير صالحة', () => {
    expect(importSnapshot({ foo: 'bar' } as unknown).ok).toBe(false);
    expect(importSnapshot(null).ok).toBe(false);
  });
});

const saveFixture = () => {
  localStorage.setItem('sh_companies_v7', JSON.stringify([{ id: 'c1', name: 'كعبو', createdAt: 'x' }]));
  localStorage.setItem('sh_orders_v7', JSON.stringify([makeOrder('EGY-1')]));
  localStorage.setItem(
    'sh_couriers_v7',
    JSON.stringify([{ id: 'x', name: 'مندوب', phone: '0', zone: 'ز', commission: 20 }])
  );
  localStorage.setItem('sh_sheets_v7', JSON.stringify([makeSheet('1')]));
  localStorage.setItem('sh_archive_v7', JSON.stringify([]));
};

describe('النسخ الاحتياطي v2 — التسويات والمرتجعات', () => {
  const readJson = (key: string): unknown => JSON.parse(localStorage.getItem(key) || 'null');

  const seedFullState = () => {
    const settledOrder = makeOrder('EGY-S', { id: 'o-settled', status: 'COLLECTED', settlementId: 'st-1' });
    const openOrder = makeOrder('EGY-O', { id: 'o-open' });
    localStorage.setItem('sh_orders_v7', JSON.stringify([settledOrder, openOrder]));
    localStorage.setItem('sh_companies_v7', JSON.stringify([{ id: 'c1', name: 'كعبو', createdAt: 'x' }]));
    localStorage.setItem(
      'sh_couriers_v7',
      JSON.stringify([{ id: 'x', name: 'مندوب', phone: '0', zone: 'ز', commission: 20 }])
    );
    localStorage.setItem('sh_sheets_v7', JSON.stringify([makeSheet('1')]));
    localStorage.setItem('sh_archive_v7', JSON.stringify([]));
    localStorage.setItem('sh_zones_v7', JSON.stringify(['ز1']));
    localStorage.setItem(
      'sh_settlements_v7',
      JSON.stringify([{ id: 'st-1', sheetNumber: '1', companyName: 'كعبو', ordersCount: 1 }])
    );
    localStorage.setItem(
      'sh_returns_v7',
      JSON.stringify([
        {
          id: 'rt-1',
          orderId: 'o-open',
          companyName: 'كعبو',
          reason: 'CR',
          status: 'Pending',
          selectedAt: '2026-01-01',
          createdAt: '2026-01-01',
        },
      ])
    );
  };

  it('يصدّر ويستعيد تسوية مكتملة مع بقاء مرجعها', () => {
    seedFullState();
    const snap = exportSnapshot();
    expect(snap.version).toBe(2);
    expect(snap.settlements).toHaveLength(1);
    expect(snap.zones).toEqual(['ز1']);

    localStorage.clear();
    const result = importSnapshot(snap);
    expect(result.ok).toBe(true);

    const settlements = readJson('sh_settlements_v7') as Array<Record<string, unknown>>;
    expect(settlements).toHaveLength(1);
    expect(settlements[0].id).toBe('st-1');
    const orders = readJson('sh_orders_v7') as Array<{ id: string; settlementId?: string }>;
    expect(orders.find(o => o.id === 'o-settled')?.settlementId).toBe('st-1');
    expect(result.message).not.toContain('إصلاح');
  });

  it('يصدّر ويستعيد مرتجعا مرتبطا بأوردر', () => {
    seedFullState();
    const snap = exportSnapshot();
    localStorage.clear();
    const result = importSnapshot(snap);
    expect(result.ok).toBe(true);

    const returns = readJson('sh_returns_v7') as Array<Record<string, unknown>>;
    expect(returns).toHaveLength(1);
    expect(returns[0]).toMatchObject({ id: 'rt-1', orderId: 'o-open', status: 'Pending' });
    const orders = readJson('sh_orders_v7') as Array<{ id: string }>;
    expect(orders.some(o => o.id === 'o-open')).toBe(true);
  });

  it('يستعيد نسخة قديمة (v1) مع الحفاظ على التسويات والمناطق الحالية', () => {
    seedFullState();
    // نسخة قديمة: بلا zones/settlements/returns. تُبقي أوردر o-open حيا حتى لا
    // يُتقلم مرتجع rt-1 الحالي (اختبار التقليم منفصل أدناه).
    const oldSnap = {
      app: 'express-logistics-system',
      version: 1,
      exportedAt: '2026-01-01',
      companies: [{ id: 'c1', name: 'كعبو', createdAt: 'x' }],
      orders: [
        makeOrder('EGY-OLD', { id: 'o-old', status: 'COLLECTED', settlementId: 'st-1' }),
        makeOrder('EGY-O', { id: 'o-open' }),
      ],
      couriers: [{ id: 'x', name: 'مندوب', phone: '0', zone: 'ز', commission: 20 }],
      sheets: [makeSheet('1')],
      archive: [],
    };
    const result = importSnapshot(oldSnap);
    expect(result.ok).toBe(true);

    // الأقسام غير المغطاة تبقى كما هي
    expect(readJson('sh_settlements_v7')).toHaveLength(1);
    expect(readJson('sh_returns_v7')).toHaveLength(1);
    expect(readJson('sh_zones_v7')).toEqual(['ز1']);
    // المرجع السليم لم يُمس
    const orders = readJson('sh_orders_v7') as Array<{ id: string; settlementId?: string }>;
    expect(orders.find(o => o.id === 'o-old')?.settlementId).toBe('st-1');
    expect(result.message).not.toContain('إصلاح');
  });

  it('يصفّر المرجع المعلّق فقط ويُبقي السليم عند نقص البيانات', () => {
    seedFullState();
    const oldSnap = {
      app: 'express-logistics-system',
      version: 1,
      exportedAt: '2026-01-01',
      companies: [{ id: 'c1', name: 'كعبو', createdAt: 'x' }],
      orders: [makeOrder('EGY-GHOST', { id: 'o-ghost', status: 'COLLECTED', settlementId: 'ghost-st' })],
      couriers: [{ id: 'x', name: 'مندوب', phone: '0', zone: 'ز', commission: 20 }],
      sheets: [makeSheet('1')],
      archive: [],
    };
    // أفرغ التسويات الحالية حتى يصبح المرجع معلقا فعلا
    localStorage.setItem('sh_settlements_v7', JSON.stringify([]));
    const result = importSnapshot(oldSnap);
    expect(result.ok).toBe(true);

    const orders = readJson('sh_orders_v7') as Array<{ id: string; settlementId?: string }>;
    expect(orders.find(o => o.id === 'o-ghost')?.settlementId).toBeUndefined();
    expect(result.message).toContain('إصلاح');
  });

  it('يرفض النسخة التالفة دون مساس بالبيانات الحالية', () => {
    seedFullState();
    const dumpBefore = [
      'sh_companies_v7',
      'sh_orders_v7',
      'sh_couriers_v7',
      'sh_sheets_v7',
      'sh_archive_v7',
      'sh_zones_v7',
      'sh_settlements_v7',
      'sh_returns_v7',
    ].map(k => localStorage.getItem(k));

    const base = exportSnapshot();
    const corruptVariants: unknown[] = [
      { foo: 'bar' },
      null,
      'not-an-object',
      { ...base, orders: 'nope' },
      { ...base, settlements: 'nope' },
      { ...base, returns: [{ id: 'x' }] },
      { ...base, zones: [42] },
    ];
    for (const bad of corruptVariants) {
      expect(importSnapshot(bad).ok).toBe(false);
    }

    const dumpAfter = [
      'sh_companies_v7',
      'sh_orders_v7',
      'sh_couriers_v7',
      'sh_sheets_v7',
      'sh_archive_v7',
      'sh_zones_v7',
      'sh_settlements_v7',
      'sh_returns_v7',
    ].map(k => localStorage.getItem(k));
    expect(dumpAfter).toEqual(dumpBefore);
  });

  it('العلاقات سليمة بعد الاستعادة: كل مرجع يقابله سجل', () => {
    seedFullState();
    // أضف مرجعا معلقا ومرتجعا يتيما فوق الحالة السليمة
    const orders = readJson('sh_orders_v7') as Array<Record<string, unknown>>;
    orders.push({ ...makeOrder('EGY-D'), id: 'o-dangling', settlementId: 'nope-st' } as never);
    localStorage.setItem('sh_orders_v7', JSON.stringify(orders));
    const returns = readJson('sh_returns_v7') as Array<Record<string, unknown>>;
    returns.push({
      id: 'rt-orphan',
      orderId: 'no-such-order',
      companyName: 'كعبو',
      reason: 'CR',
      status: 'Pending',
      selectedAt: '2026-01-01',
      createdAt: '2026-01-01',
    });
    localStorage.setItem('sh_returns_v7', JSON.stringify(returns));

    const snap = exportSnapshot();
    localStorage.clear();
    const result = importSnapshot(snap);
    expect(result.ok).toBe(true);

    const settlements = readJson('sh_settlements_v7') as Array<{ id: string }>;
    const settledIds = new Set(settlements.map(s => s.id));
    const restoredOrders = readJson('sh_orders_v7') as Array<{ id: string; settlementId?: string }>;
    for (const o of restoredOrders) {
      expect(!o.settlementId || settledIds.has(o.settlementId)).toBe(true);
    }
    const restoredReturns = readJson('sh_returns_v7') as Array<{ id: string; orderId: string }>;
    const orderIds = new Set(restoredOrders.map(o => o.id));
    for (const r of restoredReturns) {
      expect(orderIds.has(r.orderId)).toBe(true);
    }
    expect(restoredReturns.some(r => r.id === 'rt-orphan')).toBe(false);
    expect(result.message).toContain('إصلاح');
  });
});

describe('النسخ الاحتياطي — تقفيلات الشيتات وتوريدات الشركات', () => {
  const readJson = (key: string): unknown => JSON.parse(localStorage.getItem(key) || 'null');

  const seedSupplyState = () => {
    const supplied = makeOrder('EGY-SP', { id: 'o-supplied', status: 'COLLECTED', supplyId: 'sp-1' });
    const open = makeOrder('EGY-O2', { id: 'o-open2' });
    localStorage.setItem('sh_orders_v7', JSON.stringify([supplied, open]));
    localStorage.setItem('sh_companies_v7', JSON.stringify([{ id: 'c1', name: 'كعبو', createdAt: 'x' }]));
    localStorage.setItem(
      'sh_couriers_v7',
      JSON.stringify([{ id: 'x', name: 'مندوب', phone: '0', zone: 'ز', commission: 20 }])
    );
    localStorage.setItem('sh_sheets_v7', JSON.stringify([]));
    localStorage.setItem('sh_archive_v7', JSON.stringify([]));
    localStorage.setItem('sh_zones_v7', JSON.stringify([]));
    localStorage.setItem('sh_settlements_v7', JSON.stringify([]));
    localStorage.setItem('sh_returns_v7', JSON.stringify([]));
    localStorage.setItem(
      'sh_company_supplies_v7',
      JSON.stringify([{ id: 'sp-1', companyName: 'كعبو', status: 'Completed', proceedsTotal: 100 }])
    );
  };

  it('يصدّر ويستعيد التوريدات مع بقاء مراجعها (تقفيلات الشيتات أُزيلت §9)', () => {
    seedSupplyState();
    const snap = exportSnapshot();
    expect(snap.companySupplies).toHaveLength(1);
    expect(snap.sheetClosures).toBeUndefined();

    localStorage.clear();
    const result = importSnapshot(snap);
    expect(result.ok).toBe(true);

    const supplies = readJson('sh_company_supplies_v7') as Array<Record<string, unknown>>;
    expect(supplies).toHaveLength(1);
    const orders = readJson('sh_orders_v7') as Array<{ id: string; supplyId?: string }>;
    expect(orders.find(o => o.id === 'o-supplied')?.supplyId).toBe('sp-1');
    expect(result.message).not.toContain('إصلاح');
  });

  it('نسخة قديمة تحوي تقفيلات شيتات تُقبل ويُتجاهل قسمها مع التنبيه', () => {
    seedSupplyState();
    const snap = exportSnapshot() as unknown as Record<string, unknown>;
    const legacy = {
      ...snap,
      sheetClosures: [{ id: 'sc-1', sheetNumber: '5', version: 1, status: 'Closed' }],
    };
    localStorage.clear();
    const result = importSnapshot(legacy);
    expect(result.ok).toBe(true);
    expect(result.message).toContain('مُتجاهَل');
  });

  it('يصفّر supplyId المعلّق فقط ويُبقي السليم', () => {
    seedSupplyState();
    // أوردر بمرجع توريد لا سجل له + أوردر سليم
    const orders = readJson('sh_orders_v7') as Array<Record<string, unknown>>;
    orders.push({ ...makeOrder('EGY-GHOST-SP', { id: 'o-ghost-sp', status: 'COLLECTED', supplyId: 'ghost-sp' }) } as never);
    localStorage.setItem('sh_orders_v7', JSON.stringify(orders));

    const snap = exportSnapshot();
    localStorage.clear();
    const result = importSnapshot(snap);
    expect(result.ok).toBe(true);

    const restored = readJson('sh_orders_v7') as Array<{ id: string; supplyId?: string }>;
    expect(restored.find(o => o.id === 'o-ghost-sp')?.supplyId).toBeUndefined();
    expect(restored.find(o => o.id === 'o-supplied')?.supplyId).toBe('sp-1');
    expect(result.message).toContain('إصلاح');
  });

  it('نسخة قديمة بلا قسمي التوريد/التقفيل تُبقي البيانات الحالية لهما', () => {
    seedSupplyState();
    const oldSnap = {
      app: 'express-logistics-system',
      version: 1,
      exportedAt: '2026-01-01',
      companies: [{ id: 'c1', name: 'كعبو', createdAt: 'x' }],
      orders: [makeOrder('EGY-O2', { id: 'o-open2' })],
      couriers: [{ id: 'x', name: 'مندوب', phone: '0', zone: 'ز', commission: 20 }],
      sheets: [],
      archive: [],
    };
    const result = importSnapshot(oldSnap);
    expect(result.ok).toBe(true);
    // القسم غير المغطى يبقى كما هو — لا مسح
    expect(readJson('sh_company_supplies_v7')).toHaveLength(1);
  });

  it('يرفض قسم توريدات تالف البنية دون مساس بالبيانات الحالية', () => {
    seedSupplyState();
    const before = localStorage.getItem('sh_company_supplies_v7');
    const snap = exportSnapshot() as unknown as Record<string, unknown>;
    expect(importSnapshot({ ...snap, companySupplies: 'nope' }).ok).toBe(false);
    expect(importSnapshot({ ...snap, sheetClosures: [42] }).ok).toBe(false);
    expect(localStorage.getItem('sh_company_supplies_v7')).toBe(before);
  });
});

describe('حراس الحذف المحلي (شركة/مندوب)', () => {
  const base = () => ({
    companies: [{ id: 'c1', name: 'كعبو', createdAt: 'x' }],
    couriers: [{ id: 'k1', name: 'مندوب', phone: '0', zone: 'ز', commission: 20 }],
    orders: [] as OrderItem[],
    archive: [] as OrderItem[],
    sheets: [] as SheetItem[],
    settlements: [] as Record<string, unknown>[],
    supplies: [] as Record<string, unknown>[],
  });

  it('يمنع حذف شركة مرتبطة (معرف/اسم/أرشيف/تسوية/توريد/شيت) ويسمح بالنظيفة', () => {
    const withOrder = { ...base(), orders: [makeOrder('EGY-1', { companyId: 'c1' })] };
    const r1 = canDeleteCompanyLocal({ ...withOrder, companyId: 'c1' });
    expect(r1.ok).toBe(false);
    expect(r1.reason).toContain('لا يمكن حذف الشركة لأنها مرتبطة بأوردرات موجودة');
    const nameLinked = { ...base(), orders: [makeOrder('EGY-2', { companyId: undefined, companyName: 'كعبو' })] };
    expect(canDeleteCompanyLocal({ ...nameLinked, companyId: 'c1' }).ok).toBe(false);
    const archived = { ...base(), archive: [makeOrder('EGY-3', { companyId: 'c1', status: 'COLLECTED' })] };
    expect(canDeleteCompanyLocal({ ...archived, companyId: 'c1' }).ok).toBe(false);
    const settled = { ...base(), settlements: [{ id: 'st', companyName: 'كعبو' }] };
    expect(canDeleteCompanyLocal({ ...settled, companyId: 'c1' }).ok).toBe(false);
    const supplied = { ...base(), supplies: [{ id: 'sp', companyId: 'c1' }] };
    expect(canDeleteCompanyLocal({ ...supplied, companyId: 'c1' }).ok).toBe(false);
    const withSheet = { ...base(), sheets: [{ ...makeSheet('9'), companyId: 'c1' }] };
    expect(canDeleteCompanyLocal({ ...withSheet, companyId: 'c1' }).ok).toBe(false);
    expect(canDeleteCompanyLocal({ ...base(), companyId: 'c1' })).toMatchObject({ ok: true });
    expect(canDeleteCompanyLocal({ ...base(), companyId: 'nope' }).ok).toBe(false);
  });

  it('يمنع حذف مندوب مرتبط (إسناد/تسليم محفوظ/أرشيف/شيت) ويسمح بالنظيف', () => {
    const assigned = { ...base(), orders: [makeOrder('EGY-1', { courierId: 'k1' })] };
    expect(canDeleteCourierLocal({ ...assigned, courierId: 'k1' }).ok).toBe(false);
    const attributed = { ...base(), orders: [makeOrder('EGY-2', { deliveredByCourierId: 'k1' })] };
    const r = canDeleteCourierLocal({ ...attributed, courierId: 'k1' });
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('إسناد تسليم محفوظ');
    const withSheet = { ...base(), sheets: [{ ...makeSheet('9'), courierId: 'k1' }] };
    expect(canDeleteCourierLocal({ ...withSheet, courierId: 'k1' }).ok).toBe(false);
    expect(canDeleteCourierLocal({ ...base(), courierId: 'k1' })).toMatchObject({ ok: true });
  });
});

describe('bulkImportOrders منع التكرار المحلي', () => {
  it('إعادة الاستيراد لا تكرر ولا ترجع الحالة (BL/OK/CR تبقى كما هي)', () => {
    const current = [
      makeOrder('EGY-1', { status: 'OK', collectedAmount: 100 }),
      makeOrder('EGY-2', { status: 'CR' }),
    ];
    const incoming = [
      makeOrder('EGY-1', { status: 'BL', customerName: 'محدث' }),
      makeOrder('EGY-2', { status: 'BL' }),
      makeOrder('EGY-3', { status: 'BL' }),
    ];
    const result = bulkImportOrders(current, incoming);
    expect(result.added).toBe(1);
    expect(result.updated).toBe(2);
    expect(result.skipped).toBe(0);
    const byId = new Map(result.orders.map(o => [o.waybill, o]));
    expect(byId.get('EGY-1')?.status).toBe('OK');
    expect(byId.get('EGY-1')?.collectedAmount).toBe(100);
    expect(byId.get('EGY-1')?.customerName).toBe('محدث');
    expect(byId.get('EGY-2')?.status).toBe('CR');
    expect(result.orders.filter(o => o.waybill === 'EGY-1')).toHaveLength(1);
  });

  it('المفتاح بعد القص وتوحيد الحالة (مسافة/حالة مختلفة = نفس الأوردر)', () => {
    const current = [makeOrder('WB-1')];
    const result = bulkImportOrders(current, [makeOrder('  wb-1  ', { customerName: 'X' })]);
    expect(result.added).toBe(0);
    expect(result.updated).toBe(1);
    expect(result.orders).toHaveLength(1);
  });

  it('يتخطى المتقفل والطرفي مع سبب ولا يمسهما', () => {
    const current = [
      makeOrder('EGY-S', { status: 'COLLECTED', settlementId: 'st-1' }),
      makeOrder('EGY-T', { status: 'RETURNED_TO_SENDER' }),
    ];
    const result = bulkImportOrders(current, [makeOrder('EGY-S'), makeOrder('EGY-T'), makeOrder('EGY-N')]);
    expect(result.added).toBe(1);
    expect(result.skipped).toBe(2);
    expect(result.errors.length).toBe(2);
    const byId = new Map(result.orders.map(o => [o.waybill, o]));
    expect(byId.get('EGY-S')?.settlementId).toBe('st-1');
    expect(byId.get('EGY-T')?.status).toBe('RETURNED_TO_SENDER');
  });
});
