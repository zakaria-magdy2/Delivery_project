import React, { useState } from 'react';
import type { SheetItem, CourierItem, OrderItem } from '../../types';
import { getSheetOrders } from '../../services/dataRepository';
import { printCourierSheet } from '../../services/printService';
import { playBeep } from '../../services/soundService';

interface SheetDetailPageProps {
  sheetNumber: string;
  sheets: SheetItem[];
  couriers: CourierItem[];
  orders: OrderItem[];
  onBack: () => void;
  onViewOrder: (orderId: string) => void;
  onTransferOrders?: (
    orderIds: string[],
    targetSheetNumber: string,
    sourceSheetNumber: string
  ) => void | Promise<void>;
}

export const SheetDetailPage: React.FC<SheetDetailPageProps> = ({
  sheetNumber,
  sheets,
  couriers,
  orders,
  onBack,
  onViewOrder,
  onTransferOrders,
}) => {
  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([]);
  const [targetSheetNumber, setTargetSheetNumber] = useState<string>('');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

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
    const amount =
      o.status === 'OK'
        ? (o.collectedAmount ?? (o.subStatus === 'SHIPPING_ONLY' ? o.shippingFee : o.codAmount))
        : o.codAmount;
    return sum + amount;
  }, 0);
  const courier = couriers.find(c => c.id === sheet.courierId);

  const handleToggleSelectAll = () => {
    if (selectedOrderIds.length === sheetOrders.length) {
      setSelectedOrderIds([]);
    } else {
      setSelectedOrderIds(sheetOrders.map(o => o.id));
    }
  };

  const handleToggleOrder = (orderId: string) => {
    setSelectedOrderIds(prev =>
      prev.includes(orderId) ? prev.filter(id => id !== orderId) : [...prev, orderId]
    );
  };

  const handleExecuteTransfer = async () => {
    if (selectedOrderIds.length === 0) {
      setFeedback({ type: 'error', text: 'يرجى تحديد الشحنات المراد نقلها أولاً' });
      playBeep('error');
      return;
    }
    if (!targetSheetNumber) {
      setFeedback({ type: 'error', text: 'يرجى اختيار الشيت الهدف للنقل' });
      playBeep('error');
      return;
    }
    if (targetSheetNumber === sheet.sheetNumber) {
      setFeedback({ type: 'error', text: 'الشيت الهدف هو نفس الشيت الحالي' });
      playBeep('error');
      return;
    }
    if (!onTransferOrders) return;

    try {
      await onTransferOrders(selectedOrderIds, targetSheetNumber, sheet.sheetNumber);
      playBeep('success');
      const count = selectedOrderIds.length;
      setSelectedOrderIds([]);
      setTargetSheetNumber('');
      setFeedback({ type: 'success', text: `تم نقل ${count} شحنة بنجاح إلى الشيت رقم ${targetSheetNumber}` });
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : 'فشل نقل الشحنات';
      setFeedback({ type: 'error', text: message });
      playBeep('error');
    }
  };

  return (
    <div className="space-y-6">
      {feedback && (
        <div
          className={`p-3.5 rounded-lg text-xs font-bold border transition-all ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {feedback.text}
        </div>
      )}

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
            <strong>OD (مع المندوب):</strong>{' '}
            <span className="font-mono">{sheetOrders.filter(o => o.status === 'OD').length}</span>
          </div>
          <div>
            <strong>OK (تم التسليم):</strong>{' '}
            <span className="font-mono">{sheetOrders.filter(o => o.status === 'OK').length}</span>
          </div>
          <div>
            <strong>أخرى:</strong>{' '}
            <span className="font-mono">
              {sheetOrders.filter(o => !['OD', 'OK'].includes(o.status)).length}
            </span>
          </div>
        </div>
      </div>

      {/* وحدة نقل الشحنات لشيت آخر */}
      {onTransferOrders && (
        <div className="bg-[#f8f8f6] p-5 rounded-lg border border-zinc-200 shadow-sm space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-zinc-200 pb-3">
            <div>
              <h3 className="text-xs font-bold text-zinc-900">نقل شحنات من هذا الشيت إلى شيت آخر</h3>
              <p className="text-[11px] text-zinc-500">
                حدد الشحنات من الجدول بالأسفل واختر الشيت المراد النقل إليه
              </p>
            </div>
            <div className="text-xs font-bold text-zinc-700">
              المحدد حالياً:{' '}
              <span className="font-mono text-blue-600 font-bold">{selectedOrderIds.length}</span> شحنة
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs font-bold pt-1">
            <select
              value={targetSheetNumber}
              onChange={e => setTargetSheetNumber(e.target.value)}
              className="bg-[#fbfbfa] border border-zinc-300 px-3.5 py-2 rounded-lg font-bold text-zinc-800 min-w-[240px] focus:outline-none focus:border-zinc-500"
            >
              <option value="">-- اختر الشيت الهدف --</option>
              {sheets
                .filter(s => s.sheetNumber !== sheet.sheetNumber)
                .map(s => (
                  <option key={s.id} value={s.sheetNumber}>
                    شيت {s.sheetNumber} — {s.courierName} ({s.date})
                  </option>
                ))}
            </select>

            <button
              type="button"
              onClick={handleExecuteTransfer}
              disabled={selectedOrderIds.length === 0 || !targetSheetNumber}
              className={`px-5 py-2 rounded-lg font-bold transition-all shadow-sm ${
                selectedOrderIds.length === 0 || !targetSheetNumber
                  ? 'bg-zinc-200 text-zinc-400 cursor-not-allowed'
                  : 'bg-zinc-800 hover:bg-zinc-900 text-white'
              }`}
            >
              نقل ({selectedOrderIds.length}) شحنة
            </button>

            {selectedOrderIds.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedOrderIds([])}
                className="text-zinc-500 hover:text-zinc-800 underline"
              >
                إلغاء التحديد
              </button>
            )}
          </div>
        </div>
      )}

      <div className="bg-[#f8f8f6] rounded-lg border border-zinc-200 shadow-sm overflow-hidden">
        <div className="p-4 bg-[#fbfbfa] border-b border-zinc-200 flex items-center justify-between font-bold text-xs text-zinc-700">
          <span>أوردرات الشيت ({sheetOrders.length} أوردر)</span>
          <button
            onClick={handleToggleSelectAll}
            className="px-3 py-1 bg-zinc-100 hover:bg-zinc-200 border border-zinc-300 rounded text-[11px] font-bold transition-all"
          >
            {selectedOrderIds.length === sheetOrders.length && sheetOrders.length > 0
              ? 'إلغاء تحديد الكل'
              : 'تحديد كل أوردرات الشيت'}
          </button>
        </div>
        <div className="overflow-x-auto max-h-[500px]">
          <table className="w-full text-right text-xs">
            <thead className="bg-[#efefec] text-zinc-700 font-bold sticky top-0">
              <tr>
                <th className="p-3 text-center w-10">
                  <input
                    type="checkbox"
                    checked={selectedOrderIds.length === sheetOrders.length && sheetOrders.length > 0}
                    onChange={handleToggleSelectAll}
                    className="w-4 h-4 rounded cursor-pointer"
                  />
                </th>
                <th className="p-3">#</th>
                <th className="p-3">البوليصة</th>
                <th className="p-3">العميل</th>
                <th className="p-3">الهاتف</th>
                <th className="p-3">العنوان</th>
                <th className="p-3">الشركة</th>
                <th className="p-3 text-center">السعر</th>
                <th className="p-3 text-center">الشحن</th>
                <th className="p-3 text-center">الحالة</th>
                <th className="p-3 text-center">التفاصيل</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200">
              {sheetOrders.length === 0 ? (
                <tr>
                  <td colSpan={11} className="p-8 text-center text-zinc-400 font-bold">
                    لا توجد أوردرات في هذا الشيت.
                  </td>
                </tr>
              ) : (
                sheetOrders.map((o, idx) => {
                  const isChecked = selectedOrderIds.includes(o.id);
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
                      className={`hover:bg-[#fbfbfa] transition-colors ${isChecked ? 'bg-blue-50' : ''}`}
                    >
                      <td className="p-3 text-center">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => handleToggleOrder(o.id)}
                          className="w-4 h-4 rounded cursor-pointer"
                        />
                      </td>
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
                      <td className="p-3 text-center font-mono font-bold text-zinc-900">{o.codAmount}</td>
                      <td className="p-3 text-center font-mono font-bold text-zinc-900">{o.shippingFee}</td>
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
