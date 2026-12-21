import { describe, it, expect } from 'vitest';
import { autoDetectMapping } from '../ColumnMapper';
import { DEFAULT_COLUMN_MAPPING } from '../../../types';

// لا يوجد عمود منطقة/كود تاجر في سير الاستيراد — المنطقة من الاختيار الصريح
// وكود التاجر لا يُستخدم (يبقى في البيانات التاريخية فقط).
describe('ColumnMapping بلا منطقة وكود تاجر', () => {
  it('الوضع الافتراضي لا يحوي المفتاحين', () => {
    expect('zone' in DEFAULT_COLUMN_MAPPING).toBe(false);
    expect('merchantCode' in DEFAULT_COLUMN_MAPPING).toBe(false);
  });

  it('الكشف التلقائي لا يعيّن منطقة أو كود تاجر حتى مع وجود الأعمدة', () => {
    const mapping = autoDetectMapping(
      ['رقم البوليصة', 'المنطقة', 'كود التاجر', 'اسم العميل', 'الموبايل'],
      [{ 'رقم البوليصة': 'WB-1', المنطقة: 'ز', 'كود التاجر': 'M1', 'اسم العميل': 'ع', الموبايل: '01000000000' }]
    );
    expect('zone' in mapping).toBe(false);
    expect('merchantCode' in mapping).toBe(false);
    expect(mapping.waybill).toBe('رقم البوليصة');
    expect(mapping.customerName).toBe('اسم العميل');
  });
});
