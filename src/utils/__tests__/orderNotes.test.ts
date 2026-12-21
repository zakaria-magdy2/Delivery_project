import { describe, it, expect } from 'vitest';
import { mergeOrderNotes } from '../orderNotes';

describe('mergeOrderNotes', () => {
  it('adds the first note when existing is empty or undefined', () => {
    expect(mergeOrderNotes(undefined, 'العميل يطلب الاتصال قبل التوصيل')).toBe(
      'العميل يطلب الاتصال قبل التوصيل'
    );
    expect(mergeOrderNotes('   ', '  ملاحظة أولى  ')).toBe('ملاحظة أولى');
  });

  it('appends a second note with separator while preserving the first', () => {
    expect(mergeOrderNotes('ملاحظة أولى', 'ملاحظة ثانية')).toBe('ملاحظة أولى | ملاحظة ثانية');
  });

  it('never clears existing notes when incoming note is empty or whitespace', () => {
    expect(mergeOrderNotes('ملاحظة محفوظة', '')).toBe('ملاحظة محفوظة');
    expect(mergeOrderNotes('ملاحظة محفوظة', '   ')).toBe('ملاحظة محفوظة');
    expect(mergeOrderNotes('ملاحظة محفوظة', undefined)).toBe('ملاحظة محفوظة');
    expect(mergeOrderNotes('', '')).toBeUndefined();
    expect(mergeOrderNotes(undefined, undefined)).toBeUndefined();
  });

  it('prevents exact duplicate note segments', () => {
    expect(mergeOrderNotes('ملاحظة 1 | ملاحظة 2', 'ملاحظة 1')).toBe('ملاحظة 1 | ملاحظة 2');
    expect(mergeOrderNotes('ملاحظة 1', 'ملاحظة 1')).toBe('ملاحظة 1');
  });

  it('keeps the most recent 1000 characters when combined notes exceed limit', () => {
    const oldNote = 'أ'.repeat(700);
    const newNote = 'ب'.repeat(400);
    const result = mergeOrderNotes(oldNote, newNote);
    expect(result).toBeDefined();
    expect(result!.length).toBe(1000);
    expect(result!.endsWith(newNote)).toBe(true);
  });
});
