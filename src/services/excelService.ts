// خدمة تصدير واستيراد الإكسيل — تستخدم مكتبة exceljs الآمنة
import ExcelJS from 'exceljs';
import type { OrderItem } from '../types';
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
      'البوليصة العكسية': o.reverseWaybill || '',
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

// شيت تقفيل حسابات الشركة (الأوردرات اللي حسابها اتقفل — متسلمة كلي/جزئي/شحن)
export const exportSettlementToExcel = async (
  orders: OrderItem[],
  couriersFees: Map<string, number>,
  title: string,
  companyFees?: Map<string, number>
): Promise<boolean> => {
  try {
    if (!orders || orders.length === 0) {
      alert('لا توجد حسابات متقفلة للتصدير وفقاً للفلاتر الحالية');
      return false;
    }

    const dataToExport = orders.map((o, idx) => {
      const comm = couriersFees.get(o.id) ?? 0;
      const collected = o.collectedAmount ?? 0;
      const companyComm = companyFees?.get(o.id) ?? (Number(o.companyCommission) || 0);
      const merchantPayable = Math.max(0, collected - companyComm);

      return {
        م: idx + 1,
        'كود البوليصة': o.waybill,
        'البوليصة العكسية': o.reverseWaybill || '',
        'اسم العميل': o.customerName,
        'رقم الهاتف': o.phone,
        المندوب: o.courierName || '',
        'السعر المطلوب (COD)': o.codAmount,
        'المبلغ المحصل من العميل': collected,
        'عمولة المندوب': comm,
        'عمولة الشركة': companyComm,
        'صافي مستحق الشركة': merchantPayable,
        الحالة: o.status,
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
