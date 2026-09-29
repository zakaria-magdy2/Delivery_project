// خدمة طباعة شيت المندوب - تفتح نافذة طباعة منسقة (تعمل في المتصفح وفي Electron)
import type { SheetItem, OrderItem, CourierItem } from '../types';
import { getTodayDateStr } from '../utils/dateUtils';
import { escapeHtml } from '../security/sanitizer';

export const printCourierSheet = (sheet: SheetItem, orders: OrderItem[], couriers: CourierItem[]): void => {
  const sheetOrders = orders.filter(
    o => (sheet.orderIds || []).includes(o.id) || o.sheetNumber === sheet.sheetNumber
  );
  const courier = couriers.find(c => c.id === sheet.courierId || c.name === sheet.courierName);
  const totalCOD = sheetOrders.reduce((sum, o) => sum + (Number(o.codAmount) || 0), 0);

  const rowsHtml = sheetOrders
    .map((o, i) => {
      const detailsParts = [
        o.notes,
        o.description,
        o.partialDetails,
        o.postponedUntil ? `مؤجل لتاريخ: ${o.postponedUntil}` : '',
        o.holdReason ? `سبب التعليق: ${o.holdReason}` : '',
      ].filter(Boolean);
      const detailsText = detailsParts.length > 0 ? detailsParts.join(' | ') : '-';

      return `
      <tr>
        <td class="center">${i + 1}</td>
        <td class="mono">${escapeHtml(o.waybill)}</td>
        <td>${escapeHtml(o.customerName)}</td>
        <td class="mono">${escapeHtml(o.phone)}</td>
        <td>${escapeHtml(o.address)} (${escapeHtml(o.zone)})</td>
        <td class="center mono">${o.codAmount}</td>
        <td class="center">${o.status === 'OK' ? 'OK' : escapeHtml(o.status)}</td>
        <td class="details">${escapeHtml(detailsText)}</td>
      </tr>`;
    })
    .join('');

  const html = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="UTF-8" />
<title>شيت المندوب رقم ${escapeHtml(sheet.sheetNumber)}</title>
<style>
  * { box-sizing: border-box; }
  body { font-family: 'Segoe UI', Tahoma, Arial, sans-serif; margin: 24px; color: #111; }
  h1 { font-size: 20px; margin: 0 0 4px; text-align: center; }
  .sub { text-align: center; font-size: 12px; color: #444; margin-bottom: 18px; }
  .meta { display: flex; justify-content: space-between; border: 1px solid #aaa; border-radius: 8px; padding: 10px 14px; font-size: 13px; margin-bottom: 16px; flex-wrap: wrap; gap: 8px; }
  table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
  th, td { border: 1px solid #666; padding: 6px 8px; text-align: right; }
  th { background: #eee; font-size: 12px; }
  .center { text-align: center; }
  .mono { font-family: Consolas, monospace; }
  .total-row td { background: #f5f5f5; font-weight: bold; }
  .details { min-width: 120px; font-size: 11px; color: #222; }
  .footer { margin-top: 30px; display: flex; justify-content: space-between; font-size: 13px; }
  .footer .box { width: 45%; }
  .footer .line { border-top: 1px solid #333; margin-top: 34px; padding-top: 4px; text-align: center; font-size: 11px; color: #333; }
  @media print { body { margin: 10mm; } }
</style>
</head>
<body>
  <h1>شيت تسليم الأوردرات — شيت رقم ${escapeHtml(sheet.sheetNumber)}</h1>
  <div class="sub">إكسبريس لوجستيك — نظام إدارة الشحن</div>

  <div class="meta">
    <span><strong>المندوب:</strong> ${escapeHtml(sheet.courierName)}</span>
    <span><strong>الهاتف:</strong> ${escapeHtml(courier?.phone || '-')}</span>
    <span><strong>المنطقة / خط السير:</strong> ${escapeHtml(sheet.zone)}</span>
    <span><strong>العمولة:</strong> ${courier?.commission ?? 0} ج.م / شحنة</span>
    <span><strong>التاريخ:</strong> ${getTodayDateStr()}</span>
  </div>

  <table>
    <thead>
      <tr>
        <th class="center">م</th>
        <th>البوليصة</th>
        <th>اسم العميل</th>
        <th>الهاتف</th>
        <th>العنوان (المنطقة)</th>
        <th class="center">السعر (COD)</th>
        <th>الحالة</th>
        <th>التفاصيل</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
      <tr class="total-row">
        <td colspan="5" class="center">إجمالي ${sheetOrders.length} شحنة</td>
        <td class="center mono">${totalCOD}</td>
        <td colspan="2"></td>
      </tr>
    </tbody>
  </table>

  <div class="footer">
    <div class="box"><div class="line">توقيع المرسل ِللبيك أب (الفرع)</div></div>
    <div class="box"><div class="line">توقيع المندوب بالاستلام</div></div>
  </div>
</body>
</html>`;

  const win = window.open('', '_blank', 'width=1000,height=800');
  if (!win) {
    alert(
      'الرجاء السماح بالنوافذ المنبثقة لطباعة الشيت.\nافتح إعدادات المتصفح > محتوى الموقع > النوافذ المنبثقة.'
    );
    return;
  }
  win.document.write(html);
  win.document.close();
  win.focus();
  // Wait for content to render before printing
  const tryPrint = (attempts = 0) => {
    try {
      if (win.document.readyState === 'complete' || attempts > 10) {
        win.print();
      } else {
        setTimeout(() => tryPrint(attempts + 1), 200);
      }
    } catch {
      // window closed by user
    }
  };
  setTimeout(() => tryPrint(), 350);
};
