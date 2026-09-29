// خدمة تصدير واستيراد الإكسيل المتقدمة - تستخدم مكتبة SheetJS الحقيقية
import * as XLSX from 'xlsx';
import type { OrderItem } from '../types';
import { getTodayDateStr } from '../utils/dateUtils';
import { playBeep } from './soundService';
import { logger } from '../utils/logger';

export const exportOrdersToExcel = (orders: OrderItem[], filenamePrefix: string = 'شيت_أوردرات'): boolean => {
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

    const ws = XLSX.utils.json_to_sheet(dataToExport);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'الأوردرات');
    XLSX.writeFile(wb, `${filenamePrefix}_${getTodayDateStr()}.xlsx`);
    playBeep('success');
    return true;
  } catch (err) {
    logger.error('Failed to export Excel file', err);
    alert('حدث خطأ أثناء تصدير ملف الإكسيل');
    return false;
  }
};

// شيت المرتجعات اللي لازم يتسلم للشركات الراسلة
export const exportReturnsToExcel = (orders: OrderItem[], title: string): boolean => {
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
      'مصاريف الشحن المحصلة (من العميل)':
        o.subStatus === 'SHIPPING_ONLY' ? o.collectedAmount || o.shippingFee : 0,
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

    const ws = XLSX.utils.json_to_sheet(dataToExport);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'المرتجعات');
    XLSX.writeFile(wb, `${title}_${getTodayDateStr()}.xlsx`);
    playBeep('success');
    return true;
  } catch (err) {
    logger.error('Failed to export returns Excel file', err);
    alert('حدث خطأ أثناء تصدير شيت المرتجعات');
    return false;
  }
};

// شيت تقفيل حسابات الشركة (الأوردرات اللي حسابها اتقفل — متسلمة كلي/جزئي/شحن)
export const exportSettlementToExcel = (
  orders: OrderItem[],
  couriersFees: Map<string, number>,
  title: string,
  companyFees?: Map<string, number>
): boolean => {
  try {
    if (!orders || orders.length === 0) {
      alert('لا توجد حسابات متقفلة للتصدير وفقاً للفلاتر الحالية');
      return false;
    }

    const dataToExport = orders.map((o, idx) => {
      const comm = couriersFees.get(o.id) ?? 0;
      const collected =
        o.collectedAmount ??
        (o.status === 'OK' ? (o.subStatus === 'SHIPPING_ONLY' ? o.shippingFee : o.codAmount) : 0);
      const companyComm = companyFees?.get(o.id) ?? (Number(o.companyCommission) || 0);
      const isShippingOnly = o.subStatus === 'SHIPPING_ONLY';
      const merchantPayable = isShippingOnly
        ? 0
        : Math.max(0, collected - (o.shippingFee || 0) - companyComm);

      return {
        م: idx + 1,
        'كود البوليصة': o.waybill,
        'البوليصة العكسية': o.reverseWaybill || '',
        'اسم العميل': o.customerName,
        'رقم الهاتف': o.phone,
        المندوب: o.courierName || '',
        'السعر المطلوب (COD)': o.codAmount,
        'المبلغ المحصل من العميل': collected,
        'مصاريف الشحن (للمكتب)': o.status === 'OK' ? o.shippingFee || 0 : 0,
        'عمولة المندوب': comm,
        'عمولة الشركة': companyComm,
        'صافي مستحق الشركة': merchantPayable,
        الحالة: o.status,
        شيت: o.sheetNumber ? `شيت ${o.sheetNumber}` : '',
        'تاريخ التسليم': o.deliveredAt || o.shippingDate || '',
      };
    });

    const ws = XLSX.utils.json_to_sheet(dataToExport);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'تقفيل الحسابات');
    XLSX.writeFile(wb, `${title}_${getTodayDateStr()}.xlsx`);
    playBeep('success');
    return true;
  } catch (err) {
    logger.error('Failed to export settlement Excel file', err);
    alert('حدث خطأ أثناء تصدير شيت الحسابات');
    return false;
  }
};
