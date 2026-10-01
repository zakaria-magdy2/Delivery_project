import React from 'react';
import type { SheetItem, CourierItem, OrderItem } from '../../types';
import { getSheetOrders } from '../../services/dataRepository';
import { printCourierSheet } from '../../services/printService';

interface SheetDetailPageProps {
  sheetNumber: string;
  sheets: SheetItem[];
  couriers: CourierItem[];
  orders: OrderItem[];
  onBack: () => void;
  onViewOrder: (orderId: string) => void;
}

export const SheetDetailPage: React.FC<SheetDetailPageProps> = ({
  sheetNumber,
  sheets,
  couriers,
  orders,
  onBack,
  onViewOrder,
}) => {
  const sheet = sheets.find(s => s.sheetNumber === sheetNumber);

  if (!sheet) {
    return (
      <div className="bg-[#f8f8f6] p-8 rounded-lg border border-zinc-200 text-center space-y-3">
        <div className="text-sm font-bold text-zinc-800">الشيت غير موجود</div>
        <button onClick={onBack} className="px-4 py-2 bg-zinc-800 text-zinc-100 rounded-md text-xs font-bold">
          رجوع
        </button>
      </div>
    );
  }

  const sheetOrders = getSheetOrders(sheet, orders);
  const totalCOD = sheetOrders.reduce((sum, o) => sum + (Number(o.codAmount) || 0), 0);
  const totalCollected = sheetOrders.reduce((sum, o) => {
    const amount = o.status === 'OK' ? (o.collectedAmount ?? o.codAmount) : o.codAmount;
    return sum + amount;
  }, 0);
  const courier = couriers.find(c => c.id === sheet.courierId);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between bg-[#f8f8f6] p-4 rounded-lg border border-zinc-200 shadow-sm">
        <button
          onClick={onBack}
          className="px-4 py-2 bg-[#efefec] hover:bg-zinc-200 text-zinc-800 rounded-lg text-xs font-bold transition-all"
        >
          ← رجوع
        </button>
        <div className="flex items-center gap-3">
          <span className="font-mono text-base font-semibold text-zinc-800 bg-zinc-100 px-3 py-1 rounded-md">
            شيت رقم {sheet.sheetNumber}
          </span>
          <button
            onClick={() => printCourierSheet(sheet, orders, couriers)}
            className="px-4 py-2 bg-zinc-800 hover:bg-zinc-900 text-white rounded-md font-bold text-[11px] transition-all"
          >
            طباعة شيت المندوب
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4 text-xs">
        <div className="bg-[#f8f8f6] p-5 rounded-lg border border-zinc-200 shadow-sm space-y-2">
          <strong className="block text-sm text-zinc-900 border-b border-zinc-200 pb-1">المندوب</strong>
          <div>
            <strong>الاسم:</strong> {courier?.name || sheet.courierName}
          </div>
          <div>
            <strong>الهاتف:</strong> <span className="font-mono">{courier?.phone || '-'}</span>
          </div>
          <div>
            <strong>المنطقة:</strong> {sheet.zone}
          </div>
        </div>

        <div className="bg-[#f8f8f6] p-5 rounded-lg border border-zinc-200 shadow-sm space-y-2">
          <strong className="block text-sm text-zinc-900 border-b border-zinc-200 pb-1">معلومات الشيت</strong>
          <div>
            <strong>رقم الشيت:</strong> <span className="font-mono">{sheet.sheetNumber}</span>
          </div>
          <div>
            <strong>التاريخ:</strong> <span className="font-mono">{sheet.date}</span>
          </div>
          <div>
            <strong>عدد الأوردرات:</strong> <span className="font-mono">{sheetOrders.length}</span>
          </div>
        </div>

        <div className="bg-[#f8f8f6] p-5 rounded-lg border border-zinc-200 shadow-sm space-y-2">
          <strong className="block text-sm text-zinc-900 border-b border-zinc-200 pb-1">الماليات</strong>
          <div>
            <strong>إجمالي المطلوب:</strong>{' '}
            <span className="font-mono font-semibold text-zinc-900">{totalCOD}</span>
          </div>
          <div>
            <strong>إجمالي السعر:</strong>{' '}
            <span className="font-mono font-semibold text-zinc-900">{totalCollected}</span>
          </div>
          <div>
            <strong>متبقي:</strong>{' '}
            <span className="font-mono font-semibold text-zinc-900">{totalCOD - totalCollected}</span>
          </div>
        </div>

        <div className="bg-[#f8f8f6] p-5 rounded-lg border border-zinc-200 shadow-sm space-y-2">
          <strong className="block text-sm text-zinc-900 border-b border-zinc-200 pb-1">الحالة</strong>
          <div>
            <strong>OD:</strong>{' '}
            <span className="font-mono">{sheetOrders.filter(o => o.status === 'OD').length}</span>
          </div>
          <div>
            <strong>OK:</strong>{' '}
            <span className="font-mono">{sheetOrders.filter(o => o.status === 'OK').length}</span>
          </div>
          <div>
            <strong>FOLLOW:</strong>{' '}
            <span className="font-mono">{sheetOrders.filter(o => o.status === 'FOLLOW').length}</span>
          </div>
          <div>
            <strong>أخرى:</strong>{' '}
            <span className="font-mono">
              {sheetOrders.filter(o => !['OD', 'OK'].includes(o.status)).length}
            </span>
          </div>
        </div>
      </div>

      <div className="bg-[#f8f8f6] rounded-lg border border-zinc-200 shadow-sm overflow-hidden">
        <div className="p-4 bg-[#fbfbfa] border-b border-zinc-200 flex items-center justify-between font-bold text-xs text-zinc-700">
          <span>أوردرات الشيت ({sheetOrders.length} أوردر)</span>
        </div>
        <div className="overflow-x-auto max-h-[500px]">
          <table className="w-full text-right text-xs">
            <thead className="bg-[#efefec] text-zinc-700 font-bold sticky top-0">
              <tr>
                <th className="p-3">#</th>
                <th className="p-3">البوليصة</th>
                <th className="p-3">العميل</th>
                <th className="p-3">الهاتف</th>
                <th className="p-3">العنوان</th>
                <th className="p-3">الشركة</th>
                <th className="p-3 text-center">السعر</th>
                <th className="p-3 text-center">الحالة</th>
                <th className="p-3 text-center">التفاصيل</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200">
              {sheetOrders.length === 0 ? (
                <tr>
                  <td colSpan={9} className="p-8 text-center text-zinc-400 font-bold">
                    لا توجد أوردرات في هذا الشيت.
                  </td>
                </tr>
              ) : (
                sheetOrders.map((o, idx) => {
                  // أي أوردر له سجل تحديثات يعتبر محدثا مهما كانت حالته
                  const isUpdated = (o.timeline?.length || 0) > 1;
                  const subDetail =
                    o.status === 'OK' && o.subStatus === 'PARTIAL'
                      ? 'تسليم جزئي'
                      : o.status === 'OK' && o.subStatus === 'SHIPPING_ONLY'
                        ? 'دفع شحن فقط'
                        : o.status === 'OK' && o.subStatus === 'FULL'
                          ? 'تسليم كلي'
                          : o.status === 'CANCELLED'
                            ? 'إلغاء شحنة'
                            : o.status === 'POSTPONED'
                              ? `مؤجل${o.postponedUntil ? ` (${o.postponedUntil})` : ''}`
                              : o.status === 'CR'
                                ? 'رفض استلام'
                                : '-';
                  return (
                    <tr
                      key={o.id}
                      className={`transition-colors ${
                        isUpdated ? 'bg-emerald-200 text-emerald-950 font-bold' : 'hover:bg-[#fbfbfa]'
                      }`}
                    >
                      <td className="p-3 text-zinc-400 font-mono">{idx + 1}</td>
                      <td className="p-3">
                        <button
                          onClick={() => onViewOrder(o.id)}
                          className="font-mono font-semibold text-zinc-800 hover:text-zinc-600 underline underline-offset-2 decoration-dotted cursor-pointer"
                        >
                          {o.waybill}
                        </button>
                      </td>
                      <td className="p-3 font-bold text-zinc-800">{o.customerName}</td>
                      <td className="p-3 font-mono text-zinc-600">{o.phone}</td>
                      <td className="p-3 text-zinc-600 truncate max-w-xs">
                        {o.address} ({o.zone})
                      </td>
                      <td className="p-3 text-zinc-700">{o.companyName || o.senderName || '-'}</td>
                      <td className="p-3 text-center font-mono font-bold text-zinc-900">
                        {o.status === 'OK' ? (o.collectedAmount ?? o.codAmount) : o.codAmount}
                      </td>
                      <td className="p-3 text-center">
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                            o.status === 'OD'
                              ? 'bg-amber-50 text-amber-800'
                              : o.status === 'OK'
                                ? 'bg-emerald-50 text-emerald-800'
                                : o.status === 'POSTPONED'
                                  ? 'bg-purple-50 text-purple-800'
                                  : o.status === 'CANCELLED'
                                    ? 'bg-rose-50 text-rose-800'
                                    : o.status === 'CR'
                                      ? 'bg-orange-50 text-orange-800'
                                      : 'bg-zinc-100 text-zinc-700'
                          }`}
                        >
                          {o.status === 'POSTPONED' ? 'مؤجل' : o.status}
                        </span>
                      </td>
                      <td className="p-3 text-center text-[11px] text-zinc-600">{subDetail}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export default SheetDetailPage;
