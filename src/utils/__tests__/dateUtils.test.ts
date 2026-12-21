import { describe, it, expect } from 'vitest';
import { getCairoTodayDateStr, toDateOnly, isSameDayStr } from '../dateUtils';

describe('getCairoTodayDateStr', () => {
  it('يرجع صيغة YYYY-MM-DD', () => {
    expect(getCairoTodayDateStr()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('يطابق يوم القاهرة لا يوم UTC عند الحدود (يناير = UTC+2 بلا توقيت صيفي)', () => {
    // 23:59:59 بتوقيت القاهرة — نفس اليوم
    expect(getCairoTodayDateStr(new Date('2026-01-01T21:59:59.000Z'))).toBe('2026-01-01');
    // 00:00:00 بتوقيت القاهرة — اليوم التالي رغم أن UTC لا يزال في اليوم السابق
    expect(getCairoTodayDateStr(new Date('2026-01-01T22:00:00.000Z'))).toBe('2026-01-02');
  });

  it('منتصف النهار ثابت في كل المناطق', () => {
    expect(getCairoTodayDateStr(new Date('2026-07-01T10:00:00.000Z'))).toBe('2026-07-01');
  });
});

describe('toDateOnly مع شيتات اليوم', () => {
  it('سلسلة YYYY-MM-DD تمر كما هي (شيتات محلية)', () => {
    expect(toDateOnly('2026-10-12')).toBe('2026-10-12');
  });
});

describe('isSameDayStr — قاعدة شيتات اليوم فقط', () => {
  it('الشيت المطابق لليوم يُعرض وغير المطابق لا يُعرض', () => {
    expect(isSameDayStr('2026-10-12', '2026-10-12')).toBe(true);
    expect(isSameDayStr('2026-10-11', '2026-10-12')).toBe(false);
    expect(isSameDayStr('2026-10-13', '2026-10-12')).toBe(false);
  });

  it('الفارغ أو التالف لا يطابق أبدا — لا يظهر في القائمة الافتراضية', () => {
    expect(isSameDayStr('', '2026-10-12')).toBe(false);
    expect(isSameDayStr(null, '2026-10-12')).toBe(false);
    expect(isSameDayStr('2026-10-12', '')).toBe(false);
    expect(isSameDayStr(undefined, undefined)).toBe(false);
  });
});
