// خدمة تصدير واستيراد الإكسيل — تستخدم مكتبة exceljs الآمنة
import ExcelJS from 'exceljs';
import type { OrderItem, CompanyItem, CourierItem } from '../types';
import { computeOrderFinance } from './finance';
import { getTodayDateStr } from '../utils/dateUtils';
import { playBeep } from './soundService';
import { logger } from '../utils/logger';

type RowData = Record<string, string | number>;

async function writeRowsToFile(rows: RowData[], sheetName: string, filename: string): Promise<boolean> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheetName);
  const headers = Object.keys(rows[0]);
  ws.columns = headers.map(h => ({ header: h, key: h }));
  rows.forEach(r => ws.addRow(r));
  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  return true;
}

export const exportOrdersToExcel = async (
  orders: OrderItem[],
  filenamePrefix: string = 'شيت_أوردرات'
): Promise<boolean> => {
  try {
    if (!orders || orders.length === 0) {
      alert('لا توجد أوردرات لتصديرها وفقاً للفلاتر الحالية');
      return false;
    }

    const dataToExport = orders.map((o, idx) => ({
      م: idx + 1,
      'كود البوليصة': o.waybill,
      'رقم الشيت': o.sheetNumber ? `شيت ${o.sheetNumber}` : 'بدون شيت',
      'اسم العميل': o.customerName,
      'رقم الهاتف': o.phone,
      العنوان: o.address,
      المنطقة: o.zone,
      الراسل: o.senderName,
      'نوع الشحنة': o.packageType,
      'السعر المطلوب (COD)': o.codAmount,
      'المبلغ المحصل': o.collectedAmount || 0,
      الحالة: o.status,
      المندوب: o.courierName || 'غير موزع',
      'ملاحظات / سبب': o.holdReason || '',
      'مؤجل حتى': o.postponedUntil || '',
      'تاريخ الشحن': o.shippingDate || '',
      'تاريخ الإرجاع': o.returnedDate || '',
    }));

    await writeRowsToFile(dataToExport, 'الأوردرات', `${filenamePrefix}_${getTodayDateStr()}.xlsx`);
    playBeep('success');
    return true;
  } catch (err) {
    logger.error('Failed to export Excel file', err);
    alert('حدث خطأ أثناء تصدير ملف الإكسيل');
    return false;
  }
};

// شيت المرتجعات اللي لازم يتسلم للشركات الراسلة
export const exportReturnsToExcel = async (orders: OrderItem[], title: string): Promise<boolean> => {
  try {
    if (!orders || orders.length === 0) {
      alert('لا توجد مرتجعات للتصدير وفقاً للفلاتر الحالية');
      return false;
    }

    const dataToExport = orders.map((o, idx) => ({
      م: idx + 1,
      'كود البوليصة': o.waybill,
      'الشركة الراسلة': o.companyName || o.senderName || '',
      'كود التاجر': o.merchantCode || '',
      'اسم العميل': o.customerName,
      'رقم الهاتف': o.phone,
      العنوان: o.address,
      المنطقة: o.zone,
      'السعر المطلوب (COD)': o.codAmount,
      'المبلغ المحصل': o.collectedAmount ?? 0,
      الحالة: o.status,
      'السبب / الوضع':
        o.status === 'CANCELLED'
          ? o.holdReason || 'إلغاء'
          : o.status === 'CR'
            ? 'رفض استلام الشحنة'
            : o.subStatus === 'PARTIAL'
              ? 'تسليم جزئي — استلام مبلغ + ارتجاع باقي الطرد'
              : o.subStatus === 'SHIPPING_ONLY'
                ? 'دفع الشحن فقط وارتجاع الشحنة'
                : o.subStatus === 'EXCHANGE'
                  ? 'استبدال طرد — استلام طرد وارتجاع القديم'
                  : '',
      الشيت: o.sheetNumber ? `شيت ${o.sheetNumber}` : '',
      المندوب: o.courierName || '',
      'تاريخ الشحن': o.shippingDate || '',
    }));

    await writeRowsToFile(dataToExport, 'المرتجعات', `${title}_${getTodayDateStr()}.xlsx`);
    playBeep('success');
    return true;
  } catch (err) {
    logger.error('Failed to export returns Excel file', err);
    alert('حدث خطأ أثناء تصدير شيت المرتجعات');
    return false;
  }
};

// شيت تقفيل حسابات الشركة — كل القيم من الخدمة المالية المركزية (finance.ts).
// لا clamp للسالب، وCR مولدة للعمولات حسب القواعد النهائية.
// للأوردرات المتقفلة تُفضَّل قيم لقطة التسوية المغلقة (settlements) على الحساب
// الحي حتى لا ينحرف التصدير عن اللقطة بعد تغير الأسعار.
export const exportSettlementToExcel = async (
  orders: OrderItem[],
  companies: CompanyItem[],
  couriers: CourierItem[],
  title: string,
  settlements?: Array<{ id?: unknown; ordersSnapshot?: unknown }>
): Promise<boolean> => {
  try {
    if (!orders || orders.length === 0) {
      alert('لا توجد حسابات متقفلة للتصدير وفقاً للفلاتر الحالية');
      return false;
    }

    const snapshotByOrder = new Map<string, Record<string, unknown>>();
    for (const rec of settlements || []) {
      const rows = (rec as { ordersSnapshot?: unknown }).ordersSnapshot;
      if (!Array.isArray(rows)) continue;
      for (const r of rows) {
        if (r && typeof r === 'object' && typeof (r as { id?: unknown }).id === 'string') {
          const id = (r as { id: string }).id;
          if (!snapshotByOrder.has(id)) snapshotByOrder.set(id, r as Record<string, unknown>);
        }
      }
    }
    const num = (v: unknown, fb: number): number => (typeof v === 'number' ? v : fb);
    const str = (v: unknown, fb: string): string => (typeof v === 'string' ? v : fb);

    const dataToExport = orders.map((o, idx) => {
      const f = computeOrderFinance(o, companies, couriers);
      const snap = o.settlementId ? snapshotByOrder.get(o.id) : undefined;
      const collected = snap ? num(snap.collected, f.collected) : f.collected;
      const companyComm = snap ? num(snap.companyCommission, f.companyCommission) : f.companyCommission;
      const courierComm = snap ? num(snap.courierCommission, f.courierCommission) : f.courierCommission;
      const attributed = snap
        ? str(snap.attributedCourierName, f.attributedCourierName)
        : f.attributedCourierName;

      return {
        م: idx + 1,
        'كود البوليصة': o.waybill,
        'اسم العميل': o.customerName,
        'رقم الهاتف': o.phone,
        المندوب: attributed,
        'السعر المطلوب (COD)': o.codAmount,
        'المبلغ المحصل من العميل': collected,
        'عمولة المندوب': courierComm,
        'عمولة الشركة': companyComm,
        'صافي مستحق الشركة': Math.round((collected - companyComm) * 100) / 100,
        الحالة: o.status,
        النتيجة: snap && typeof snap.outcome === 'string' ? (snap.outcome as string) : f.outcome,
        'سبب الإدراج': f.inclusionReason,
        شيت: o.sheetNumber ? `شيت ${o.sheetNumber}` : '',
        'تاريخ التسليم': o.deliveredAt || o.shippingDate || '',
      };
    });

    await writeRowsToFile(dataToExport, 'تقفيل الحسابات', `${title}_${getTodayDateStr()}.xlsx`);
    playBeep('success');
    return true;
  } catch (err) {
    logger.error('Failed to export settlement Excel file', err);
    alert('حدث خطأ أثناء تصدير شيت الحسابات');
    return false;
  }
};
