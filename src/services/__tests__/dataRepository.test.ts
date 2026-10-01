import { describe, it, expect, beforeEach } from 'vitest';
import {
  bulkImportOrders,
  canUpdateStatus,
  getOkCourierBlockReason,
  hasUpdateHistory,
  upsertSheets,
  getNextSheetNumber,
  getCurrentUser,
  setCurrentUser,
  exportSnapshot,
  importSnapshot,
} from '../dataRepository';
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
