import { describe, it, expect } from 'vitest';
import { isOperationalOrder, operationalOrders, isOkOperational } from '../operationLists';

describe('قوائم التشغيل اليومية — استبعاد النهائية', () => {
  it('COLLECTED والمرتجعة فعليا خارج التشغيل اليومي', () => {
    expect(isOperationalOrder({ status: 'COLLECTED' })).toBe(false);
    expect(isOperationalOrder({ status: 'RETURNED_TO_SENDER' })).toBe(false);
  });

  it('الحالات التشغيلية تبقى: OK/CR/CANCELLED/OD/BL/FOLLOW/POSTPONED', () => {
    for (const s of ['OK', 'CR', 'CANCELLED', 'OD', 'BL', 'FOLLOW', 'POSTPONED'] as const) {
      expect(isOperationalOrder({ status: s })).toBe(true);
    }
  });

  it('الترشيح يحافظ على الترتيب ولا يكرر ولا يحذف بيانات', () => {
    const list = [
      { id: 'a', status: 'OK' },
      { id: 'b', status: 'COLLECTED' },
      { id: 'c', status: 'CR' },
      { id: 'd', status: 'RETURNED_TO_SENDER' },
    ] as const;
    const out = operationalOrders([...list]);
    expect(out.map(o => o.id)).toEqual(['a', 'c']);
  });
});

describe('صف الأوكيهات — OK فقط', () => {
  it('COLLECTED ليست OK تشغيلية (انحدار صف الإحصائيات)', () => {
    expect(isOkOperational({ status: 'OK' })).toBe(true);
    expect(isOkOperational({ status: 'COLLECTED' })).toBe(false);
    expect(isOkOperational({ status: 'CR' })).toBe(false);
  });
});
