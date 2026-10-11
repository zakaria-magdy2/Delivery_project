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

  it('الأوكيه مسموح من أي حالة غير نهائية', () => {
    expect(canUpdateStatus('BL', 'OK')).toBe(true);
    expect(canUpdateStatus('OD', 'OK')).toBe(true);
    expect(canUpdateStatus('POSTPONED', 'OK')).toBe(true);
    expect(canUpdateStatus('FOLLOW', 'OK')).toBe(true);
    expect(canUpdateStatus('CR', 'OK')).toBe(true);
    expect(canUpdateStatus('CANCELLED', 'OK')).toBe(true);
    expect(canUpdateStatus('COLLECTED', 'OK')).toBe(false);
    expect(canUpdateStatus('RETURNED_TO_SENDER', 'OK')).toBe(false);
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
