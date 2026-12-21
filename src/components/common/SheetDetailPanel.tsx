import React, { useState, useMemo, useCallback } from 'react';
import type { OrderItem, SheetItem, CourierItem } from '../../types';
import {
  canUpdateStatus,
  getOkCourierBlockReason,
  getCrCourierBlockReason,
  hasUpdateHistory,
} from '../../services/dataRepository';
import { QUICK_NOTES } from '../../utils/constants';
import { STATUS_COLORS, STATUS_LETTERS } from '../../utils/orderStatus';
import { formatArabicDateTime, toDateOnly } from '../../utils/dateUtils';
import { playBeep } from '../../services/soundService';
import { sanitizeInput } from '../../security/sanitizer';
import { resolveCancelExplanation } from '../../utils/cancelReason';
import { mergeOrderNotes } from '../../utils/orderNotes';

export type SheetDetailAction = {
  mainAction: string;
  subAction: string;
  amount: number;
  cancelReason: string;
  postponeDate: string;
  notes: string;
  quickNote: string;
};

export interface SheetDetailPanelProps {
  sheetNumber: string;
  courierName: string;
  zone: string;
  date: string;
  orders: OrderItem[];
  currentUser: string;
  /** which orders can be checked — default: all */
  selectableFilter?: (o: OrderItem) => boolean;
  /** label for select-all button */
  selectAllLabel?: string;
  /** show POSTPONED option in dropdown */
  showPostponed?: boolean;
  /** accent color: 'amber' | 'blue' */
  accent?: 'amber' | 'blue';
  /** show transfer button */
  showTransfer?: boolean;
  /** transfer target input: 'select' = choose existing sheet, 'input' = type sheet number (auto-created if missing) */
  transferTargetMode?: 'select' | 'input';
  /** all sheets for transfer dropdown */
  allSheets?: SheetItem[];
  /** all couriers for transfer info */
  allCouriers?: CourierItem[];
  /** highlight orders that have been updated with green background */
  highlightUpdatedOrders?: boolean;
  onBatchUpdateOrders: (updatedOrders: OrderItem[]) => void | Promise<void>;
  onViewDetails: (orderId: string) => void;
  onTransferOrders?: (
    orderIds: string[],
    targetSheetNumber: string,
    sourceSheetNumber: string
  ) => void | Promise<void>;
}

const initialBulkAction: SheetDetailAction = {
  mainAction: '',
  subAction: '',
  amount: 0,
  cancelReason: '',
  postponeDate: '',
  notes: '',
  quickNote: '',
};

export const SheetDetailPanel: React.FC<SheetDetailPanelProps> = ({
  sheetNumber,
  courierName,
  zone,
  date,
  orders,
  currentUser,
  selectableFilter = () => true,
  selectAllLabel = 'تحديد الكل',
  showPostponed = false,
  accent = 'blue',
  showTransfer = false,
  transferTargetMode = 'select',
  allSheets = [],
  allCouriers = [],
  highlightUpdatedOrders = true,
  onBatchUpdateOrders,
  onViewDetails,
  onTransferOrders,
}) => {
  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([]);
  const [bulkAction, setBulkAction] = useState<SheetDetailAction>(initialBulkAction);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [transferSheetNumber, setTransferSheetNumber] = useState<string>('');

  const selectableFilterFn = useCallback(selectableFilter, [selectableFilter]);

  const selectableIds = useMemo(
    () => orders.filter(selectableFilterFn).map(o => o.id),
    [orders, selectableFilterFn]
  );

  const totalCod = useMemo(() => orders.reduce((s, o) => s + (Number(o.codAmount) || 0), 0), [orders]);

  const handleToggleOrder = (id: string) => {
    setSelectedOrderIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  };

  const handleSelectAll = () => {
    setSelectedOrderIds(prev => (prev.length === selectableIds.length ? [] : [...selectableIds]));
  };

  const handleApplyAction = async () => {
    if (selectedOrderIds.length === 0) {
      setFeedback({ type: 'error', text: 'يرجى تحديد شحنة واحدة على الأقل أولاً' });
      playBeep('error');
      return;
    }
    if (!bulkAction.mainAction) {
      setFeedback({ type: 'error', text: 'يرجى اختيار حالة التحديث' });
      playBeep('error');
      return;
    }
    if (bulkAction.mainAction === 'OK' && !bulkAction.subAction) {
      setFeedback({ type: 'error', text: 'لـ OK اختر نوع التسليم (كلي/جزئي/شحن فقط)' });
      playBeep('error');
      return;
    }
    if (bulkAction.mainAction === 'OK' && bulkAction.subAction === 'PARTIAL' && bulkAction.amount <= 0) {
      setFeedback({ type: 'error', text: 'لتسليم الجزئي اكتب المبلغ المحصل' });
      playBeep('error');
      return;
    }
    if (
      bulkAction.mainAction === 'OK' &&
      bulkAction.subAction === 'SHIPPING_ONLY' &&
      bulkAction.amount <= 0
    ) {
      setFeedback({ type: 'error', text: 'لتحصيل الشحن فقط اكتب مبلغ الشحن المحصل' });
      playBeep('error');
      return;
    }
    if (bulkAction.mainAction === 'CANCELLED') {
      const explanation = resolveCancelExplanation(bulkAction.cancelReason, bulkAction.quickNote);
      if (!explanation.ok) {
        setFeedback({ type: 'error', text: explanation.error });
        playBeep('error');
        return;
      }
    }
    if (bulkAction.mainAction === 'POSTPONED' && !bulkAction.postponeDate) {
      setFeedback({ type: 'error', text: 'للتأجيل اختر التاريخ' });
      playBeep('error');
      return;
    }

    const targetStatus = (): OrderItem['status'] => {
      if (bulkAction.mainAction === 'CR') return 'CR';
      if (bulkAction.mainAction === 'CANCELLED') return 'CANCELLED';
      if (bulkAction.mainAction === 'POSTPONED') return 'POSTPONED';
      if (bulkAction.mainAction === 'FOLLOW') return 'FOLLOW';
      return 'OK';
    };
    const selectedList = orders.filter(o => selectedOrderIds.includes(o.id));
    if (targetStatus() === 'OK') {
      const missingCourier = selectedList.find(o => getOkCourierBlockReason(o));
      if (missingCourier) {
        setFeedback({
          type: 'error',
          text: getOkCourierBlockReason(missingCourier) || 'الأوكيه يشترط وجود مندوب على الأوردر',
        });
        playBeep('error');
        return;
      }
    }
    if (targetStatus() === 'CR') {
      const missingCourier = selectedList.find(o => getCrCourierBlockReason(o));
      if (missingCourier) {
        setFeedback({
          type: 'error',
          text: getCrCourierBlockReason(missingCourier) || 'الـCR يشترط وجود مندوب مسؤول على الأوردر',
        });
        playBeep('error');
        return;
      }
    }
    const hasInvalid = selectedList.some(o => !canUpdateStatus(o.status, targetStatus()));
    if (hasInvalid) {
      setFeedback({
        type: 'error',
        text: 'لا يمكن تطبيق هذا التحديث على إحدى الشحنات المحددة — حالة غير مسموحة',
      });
      playBeep('error');
      return;
    }

    const timeStr = formatArabicDateTime();

    const updatedList: OrderItem[] = orders
      .filter(o => selectedOrderIds.includes(o.id))
      .map(o => {
        let newStatus: OrderItem['status'] = o.status;
        let subStatus: OrderItem['subStatus'] = undefined;
        let finalCollected = 0;
        let holdReason: string | undefined = undefined;
        let postponedUntil: string | undefined = undefined;
        let notes = '';

        if (bulkAction.mainAction === 'OK') {
          newStatus = 'OK';
          subStatus = bulkAction.subAction as OrderItem['subStatus'];
          if (bulkAction.subAction === 'FULL') {
            finalCollected = o.codAmount;
            notes = `تسليم كلي واستلام كامل المبلغ (${o.codAmount} ج.م)`;
          } else if (bulkAction.subAction === 'PARTIAL') {
            finalCollected = bulkAction.amount;
            notes = `تسليم جزئي واستلام مبلغ (${finalCollected} ج.م) — الجزء المرتجع يعالج عبر معاملة إرجاع منفصلة`;
          } else if (bulkAction.subAction === 'SHIPPING_ONLY') {
            finalCollected = bulkAction.amount;
            notes = `تحصيل مصاريف الشحن فقط (${finalCollected} ج.م) وارتجاع الشحنة — تعالج عبر معاملة إرجاع منفصلة`;
          } else if (bulkAction.subAction === 'EXCHANGE') {
            // الاستبدال يقبل السالب (المندوب يدفع للعميل) والصفر — قاعدة معتمدة
            finalCollected = Number.isFinite(bulkAction.amount) ? bulkAction.amount : 0;
            notes =
              `استبدال طرد` +
              (finalCollected > 0
                ? ` واستلام مبلغ (${finalCollected} ج.م)`
                : finalCollected < 0
                  ? ` ودفع المندوب للعميل (${Math.abs(finalCollected)} ج.م)`
                  : '') +
              ` — يعالج عبر معاملة إرجاع منفصلة`;
          }
        } else if (bulkAction.mainAction === 'CR') {
          newStatus = 'CR';
          notes = 'رفض استلام ورفض دفع الشحن (CR)';
        } else if (bulkAction.mainAction === 'CANCELLED') {
          newStatus = 'CANCELLED';
          const explanation = resolveCancelExplanation(bulkAction.cancelReason, bulkAction.quickNote);
          holdReason = sanitizeInput(explanation.reason);
          notes = `Cancel Shipment — السبب: ${explanation.reason}`;
        } else if (bulkAction.mainAction === 'POSTPONED') {
          newStatus = 'POSTPONED';
          postponedUntil = bulkAction.postponeDate;
          notes = `تأجيل لتاريخ ${bulkAction.postponeDate}`;
        } else if (bulkAction.mainAction === 'FOLLOW') {
          newStatus = 'FOLLOW';
          notes = 'متابعة — الأوردر بالمكتب والعميل لا يرد';
        }

        // إلحاق الملاحظات اليدوية والسريعة بسجل العملية وحفظها في حقل notes الدائم للأوردر
        const userNotes = sanitizeInput(bulkAction.notes || '');
        const quickNote = bulkAction.quickNote || '';
        const extraNotes = [userNotes, quickNote].filter(Boolean).join(' — ');
        if (extraNotes) notes = notes ? `${notes} — ${extraNotes}` : extraNotes;
        const mergedNotes = mergeOrderNotes(o.notes, extraNotes);

        const isPartialReturn =
          newStatus === 'OK' &&
          (subStatus === 'PARTIAL' || subStatus === 'SHIPPING_ONLY' || subStatus === 'EXCHANGE');

        return {
          ...o,
          status: newStatus,
          subStatus,
          collectedAmount: finalCollected,
          notes: mergedNotes,
          holdReason: bulkAction.mainAction === 'CANCELLED' ? holdReason : o.holdReason,
          postponedUntil: postponedUntil ?? o.postponedUntil,
          partialDetails: isPartialReturn
            ? subStatus === 'PARTIAL'
              ? `استلام جزء وارتجاع الجزء المتبقي — المحصل ${finalCollected} ج.م`
              : subStatus === 'EXCHANGE'
                ? `استبدال طرد — المحصل ${finalCollected} ج.م`
                : 'رفض العميل استلام الطرد ودفع مصاريف الشحن فقط'
            : o.partialDetails,
          // السيرفر يقبل تاريخا بصيغة قياسية فقط — نص العرض العربي يرفضه التحقق.
          // تاريخ التسليم الفعلي عند OK وCR (أساس محاسبة التسليم).
          deliveredAt:
            (newStatus === 'OK' || newStatus === 'CR') && o.status !== newStatus
              ? new Date().toISOString()
              : o.deliveredAt,
          timeline: [
            ...(o.timeline || []),
            {
              title: `تحديث من شيت ${o.sheetNumber || ''} (${bulkAction.mainAction}${bulkAction.subAction ? '/' + bulkAction.subAction : ''})`,
              time: timeStr,
              user: currentUser,
              notes,
            },
          ],
        };
      });

    try {
      await onBatchUpdateOrders(updatedList);
      playBeep('success');
      const count = selectedOrderIds.length;
      setSelectedOrderIds([]);
      setBulkAction(initialBulkAction);
      setFeedback({
        type: 'success',
        text: `تم بنجاح تحديث ${count} شحنة إلى [${bulkAction.mainAction}${bulkAction.subAction ? '/' + bulkAction.subAction : ''}]`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: `فشل تحديث الشحنات: ${err instanceof Error ? err.message : 'خطأ غير معروف'}`,
      });
      playBeep('error');
    }
  };

  const handleTransfer = async () => {
    if (selectedOrderIds.length === 0) {
      setFeedback({ type: 'error', text: 'يرجى تحديد شحنة واحدة على الأقل أولاً' });
      playBeep('error');
      return;
    }
    if (!transferSheetNumber) {
      setFeedback({ type: 'error', text: 'يرجى اختيار الشيت الهدف للنقل' });
      playBeep('error');
      return;
    }
    if (transferSheetNumber === sheetNumber) {
      setFeedback({ type: 'error', text: 'الشيت الهدف مختلف عن الشيت الحالي' });
      playBeep('error');
      return;
    }
    if (!onTransferOrders) return;
    await onTransferOrders(selectedOrderIds, transferSheetNumber, sheetNumber);
    playBeep('success');
    const count = selectedOrderIds.length;
    setSelectedOrderIds([]);
    setTransferSheetNumber('');
    setFeedback({ type: 'success', text: `تم نقل ${count} شحنة إلى الشيت ${transferSheetNumber}` });
  };

  const accentBg = accent === 'amber' ? 'bg-amber-500' : 'bg-blue-600';
  const accentCheck = accent === 'amber' ? 'accent-amber-600' : 'accent-blue-600';
  const accentRow = accent === 'amber' ? 'bg-amber-50' : 'bg-blue-50';

  return (
    <div className="space-y-6">
      {feedback && (
        <div
          className={`p-4 rounded-lg text-xs font-bold ${feedback.type === 'success' ? 'bg-emerald-50 text-emerald-900 border border-emerald-300' : 'bg-rose-50 text-rose-900 border border-rose-300'}`}
        >
          {feedback.text}
        </div>
      )}

      {/* شريط معلومات الشيت */}
      <div className="bg-[#f8f8f6] p-5 rounded-lg border border-zinc-200 shadow-sm flex flex-wrap items-center justify-between gap-4 text-xs font-bold">
        <div className="flex items-center gap-3">
          <div
            className={`w-11 h-11 rounded-lg ${accentBg} text-white flex items-center justify-center font-semibold text-base shadow-md`}
          >
            {sheetNumber}
          </div>
          <div>
            <div className="text-base font-semibold text-zinc-900">
              شيت رقم: <span className="font-mono text-blue-600">{sheetNumber}</span>
            </div>
            <div className="text-zinc-500 mt-0.5">
              المندوب: <strong className="text-blue-900">{courierName}</strong> | المنطقة: {zone || '-'} |
              التاريخ: <span className="font-mono">{toDateOnly(date)}</span>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-4 bg-[#fbfbfa] p-3 rounded-lg border border-zinc-200">
          <div>
            <span className="text-zinc-500 block text-[11px]">إجمالي الشحنات:</span>
            <span className="font-mono text-base font-semibold text-blue-600">{orders.length}</span>
          </div>
          <div className="border-r pr-4">
            <span className="text-zinc-500 block text-[11px]">إجمالي المطلوب:</span>
            <span className="font-mono text-base font-semibold text-zinc-900">
              {totalCod.toLocaleString()} ج.م
            </span>
          </div>
        </div>
      </div>

      {/* جدول الأوردرات */}
      <div className="bg-[#f8f8f6] rounded-lg border border-zinc-200 shadow-sm overflow-hidden text-xs">
        <div className="p-4 bg-[#fbfbfa] border-b border-zinc-200 flex items-center justify-between">
          <div className="flex items-center gap-3 font-bold">
            <button
              onClick={handleSelectAll}
              className="px-3.5 py-1.5 bg-[#f8f8f6] border border-zinc-300 hover:bg-[#efefec] text-zinc-800 rounded-md transition-all shadow-sm text-xs"
            >
              {selectedOrderIds.length > 0 && selectedOrderIds.length === selectableIds.length
                ? 'إلغاء تحديد الكل'
                : selectAllLabel}
            </button>
            <span className="text-zinc-600">
              تم تحديد: <strong className="font-mono text-blue-600 text-sm">{selectedOrderIds.length}</strong>{' '}
              شحنة
            </span>
          </div>
          <span className="text-zinc-400 font-normal">حدد الشحنات ثم اختر الإجراء من الأسفل</span>
        </div>

        <div className="overflow-x-auto max-h-[500px]">
          <table className="w-full text-right">
            <thead className="bg-[#efefec] text-zinc-700 font-bold sticky top-0">
              <tr>
                <th className="p-3 text-center">تحديد</th>
                <th className="p-3">البوليصة</th>
                <th className="p-3">الشركة</th>
                <th className="p-3">العميل والهاتف</th>
                <th className="p-3">العنوان</th>
                <th className="p-3 text-center">السعر</th>
                <th className="p-3 text-center">الحالة</th>
                <th className="p-3">الملاحظات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200 font-bold">
              {orders.map(o => {
                const isChecked = selectedOrderIds.includes(o.id);
                const isSelectable = selectableFilterFn(o);
                // الأخضر فقط للأوردرات المحدثة فعلا — حسب الحالة وسجل الرحلة معا
                const isUpdated = hasUpdateHistory(o);

                // الأوردرات المحدثة سابقا: صف أخضر كامل دائما بدون نظام الشطرنج
                // والمحدد منها يأخذ درجة أغمق حتى يظهر التحديد فوق الأخضر
                let rowClass = isSelectable ? 'hover:bg-[#fbfbfa]' : 'bg-[#fbfbfa]/50 opacity-60';
                if (isChecked) {
                  rowClass =
                    highlightUpdatedOrders && isUpdated
                      ? 'bg-emerald-300 text-emerald-950 font-bold'
                      : accentRow;
                } else if (highlightUpdatedOrders && isUpdated) {
                  rowClass = 'bg-emerald-200 text-emerald-950 font-bold';
                }

                return (
                  <tr key={o.id} className={`transition-colors ${rowClass}`}>
                    <td className="p-3 text-center">
                      {isSelectable ? (
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => handleToggleOrder(o.id)}
                          className={`w-4 h-4 rounded cursor-pointer ${accentCheck}`}
                        />
                      ) : (
                        <span className="text-zinc-300"></span>
                      )}
                    </td>
                    <td className="p-3 font-mono font-semibold text-zinc-800">
                      <button
                        onClick={() => onViewDetails(o.id)}
                        className="hover:text-zinc-600 underline underline-offset-2 decoration-dotted cursor-pointer"
                      >
                        {o.waybill}
                      </button>
                    </td>
                    <td className="p-3">
                      <span className="text-zinc-900">{o.companyName || o.senderName || '-'}</span>
                      {o.merchantCode && (
                        <span className="block text-[10px] font-mono text-purple-700">{o.merchantCode}</span>
                      )}
                    </td>
                    <td className="p-3">
                      <div>{o.customerName}</div>
                      <div className="font-mono text-[11px] text-zinc-500 font-normal">{o.phone}</div>
                    </td>
                    <td className="p-3 text-zinc-600 font-normal">
                      {o.address} ({o.zone})
                    </td>
                    <td className="p-3 text-center font-mono font-semibold text-zinc-900">
                      {o.status === 'OK' ? (o.collectedAmount ?? o.codAmount) : o.codAmount}
                    </td>
                    <td className="p-3 text-center">
                      <div className="inline-flex items-center gap-1.5 justify-center">
                        <StatusBadge status={o.status} subStatus={o.subStatus} />
                      </div>
                    </td>
                    <td className="p-3 text-[11px] font-normal text-zinc-700 max-w-[200px]">
                      {[
                        o.notes,
                        o.holdReason && o.holdReason !== o.notes ? `السبب: ${o.holdReason}` : '',
                        o.status === 'POSTPONED' && o.postponedUntil
                          ? `مؤجل لـ ${toDateOnly(o.postponedUntil)}`
                          : '',
                      ]
                        .filter(Boolean)
                        .join(' | ') || '-'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* وحدة التحديث */}
      <div className="bg-[#f8f8f6] p-6 rounded-lg border border-zinc-200 shadow-sm space-y-4">
        <div className="border-b pb-3">
          <h3 className="text-sm font-semibold text-zinc-900">
            إجراء الأبديت للشحنات المحددة ({selectedOrderIds.length} شحنة)
          </h3>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end text-xs font-bold">
          <div className="space-y-1.5">
            <label className="block text-zinc-700">اختر نوع التحديث:</label>
            <select
              value={bulkAction.mainAction}
              onChange={e =>
                setBulkAction(prev => ({ ...prev, mainAction: e.target.value, subAction: '', amount: 0 }))
              }
              className="w-full bg-[#fbfbfa] border border-zinc-300 p-3 rounded-lg font-bold text-zinc-900 focus:outline-none focus:border-zinc-500"
            >
              <option value="">-- اختر الإجراء --</option>
              <option value="OK">تسليم (OK)</option>
              <option value="CR">رفض استلام (CR)</option>
              <option value="CANCELLED">إلغاء شحنة (Cancel)</option>
              {showPostponed && <option value="POSTPONED">تأجيل</option>}
              <option value="FOLLOW">متابعة (FOLLOW)</option>
            </select>
          </div>

          {bulkAction.mainAction === 'OK' && (
            <div className="space-y-1.5">
              <label className="block text-zinc-700">نوع التسليم:</label>
              <select
                value={bulkAction.subAction}
                onChange={e => setBulkAction(prev => ({ ...prev, subAction: e.target.value, amount: 0 }))}
                className="w-full bg-[#fbfbfa] border border-zinc-300 p-3 rounded-lg font-bold text-zinc-900 focus:outline-none focus:border-zinc-500"
              >
                <option value="">-- اختر --</option>
                <option value="FULL">تسليم كلي (OK)</option>
                <option value="PARTIAL">تسليم جزئي</option>
                <option value="SHIPPING_ONLY">دفع شحن فقط</option>
                <option value="EXCHANGE">استبدال</option>
              </select>
            </div>
          )}

          {bulkAction.mainAction === 'OK' && bulkAction.subAction === 'PARTIAL' && (
            <div className="space-y-1.5">
              <label className="block text-zinc-700">المبلغ المحصل (ج.م):</label>
              <input
                type="number"
                value={bulkAction.amount || ''}
                onChange={e => setBulkAction(prev => ({ ...prev, amount: Number(e.target.value) }))}
                placeholder="اكتب المبلغ..."
                className="w-full bg-[#fbfbfa] border border-zinc-300 p-3 rounded-lg font-mono text-sm font-bold text-zinc-900 focus:outline-none"
              />
            </div>
          )}

          {bulkAction.mainAction === 'OK' && bulkAction.subAction === 'SHIPPING_ONLY' && (
            <div className="space-y-1.5">
              <label className="block text-zinc-700">المبلغ المحصل (ج.م):</label>
              <input
                type="number"
                value={bulkAction.amount || ''}
                onChange={e => setBulkAction(prev => ({ ...prev, amount: Number(e.target.value) }))}
                placeholder="اكتب المبلغ..."
                className="w-full bg-[#fbfbfa] border border-zinc-300 p-3 rounded-lg font-mono text-sm font-bold text-zinc-900 focus:outline-none"
              />
            </div>
          )}

          {bulkAction.mainAction === 'OK' && bulkAction.subAction === 'EXCHANGE' && (
            <div className="space-y-1.5">
              <label className="block text-zinc-700">المبلغ المحصل / فرق السعر (ج.م - اختياري):</label>
              <input
                type="number"
                value={bulkAction.amount || ''}
                onChange={e => setBulkAction(prev => ({ ...prev, amount: Number(e.target.value) }))}
                placeholder="0 أو اكتب المبلغ إن وجد..."
                className="w-full bg-[#fbfbfa] border border-zinc-300 p-3 rounded-lg font-mono text-sm font-bold text-zinc-900 focus:outline-none"
              />
            </div>
          )}

          {bulkAction.mainAction === 'CANCELLED' && (
            <div className="space-y-1.5">
              <label className="block text-zinc-700">سبب الإلغاء:</label>
              <input
                type="text"
                value={bulkAction.cancelReason}
                onChange={e => setBulkAction(prev => ({ ...prev, cancelReason: e.target.value }))}
                placeholder="اكتب سبب الإلغاء..."
                className="w-full bg-[#fbfbfa] border border-zinc-300 p-3 rounded-lg text-xs font-bold text-zinc-900 focus:outline-none"
              />
            </div>
          )}

          {bulkAction.mainAction === 'POSTPONED' && (
            <div className="space-y-1.5">
              <label className="block text-zinc-700">تاريخ التأجيل:</label>
              <input
                type="date"
                value={bulkAction.postponeDate}
                onChange={e => setBulkAction(prev => ({ ...prev, postponeDate: e.target.value }))}
                className="w-full bg-[#fbfbfa] border border-zinc-300 p-3 rounded-lg font-mono text-xs font-bold text-zinc-900 focus:outline-none"
              />
            </div>
          )}

          <div className="space-y-1.5">
            <label className="block text-zinc-700">ملاحظات سريعة:</label>
            <select
              value={bulkAction.quickNote || ''}
              onChange={e => setBulkAction(prev => ({ ...prev, quickNote: e.target.value }))}
              className="w-full bg-[#fbfbfa] border border-zinc-300 p-3 rounded-lg font-bold text-zinc-900 focus:outline-none focus:border-zinc-500"
            >
              <option value="">-- اختر ملاحظة سريعة --</option>
              {QUICK_NOTES.map(q => (
                <option key={q} value={q}>
                  {q}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="block text-zinc-700">الملاحظات:</label>
            <textarea
              value={bulkAction.notes || ''}
              onChange={e => setBulkAction(prev => ({ ...prev, notes: e.target.value }))}
              placeholder="اكتب الملاحظات هنا (تُحفظ مع الأوردر وتظل ظاهرة في كل الصفحات)..."
              rows={2}
              className="w-full bg-[#fbfbfa] border border-zinc-300 p-3 rounded-lg text-xs font-bold text-zinc-900 focus:outline-none focus:border-zinc-500"
            />
          </div>

          <div>
            <button
              type="button"
              onClick={handleApplyAction}
              disabled={selectedOrderIds.length === 0 || !bulkAction.mainAction}
              className={`w-full py-3.5 px-6 rounded-lg font-semibold text-xs shadow-md transition-all ${
                selectedOrderIds.length === 0 || !bulkAction.mainAction
                  ? 'bg-zinc-200 text-zinc-400 cursor-not-allowed'
                  : 'bg-zinc-800 hover:bg-zinc-900 text-zinc-100'
              }`}
            >
              تأكيد التحديث ({selectedOrderIds.length} شحنة)
            </button>
          </div>
        </div>
      </div>

      {/* وحدة النقل لشيت آخر */}
      {showTransfer && onTransferOrders && (
        <div className="bg-[#f8f8f6] p-6 rounded-lg border border-zinc-200 shadow-sm space-y-4">
          <div className="border-b pb-3">
            <h3 className="text-sm font-semibold text-zinc-900">
              نقل شحنات محددة لشيت آخر ({selectedOrderIds.length} شحنة)
            </h3>
          </div>
          <div className="flex items-end gap-4 text-xs font-bold">
            <div className="flex-1 space-y-1.5">
              <label className="block text-zinc-700">
                {transferTargetMode === 'input' ? 'اكتب رقم الشيت الهدف:' : 'اختر الشيت الهدف:'}
              </label>
              {transferTargetMode === 'input' ? (
                <input
                  type="text"
                  value={transferSheetNumber}
                  onChange={e => setTransferSheetNumber(e.target.value)}
                  placeholder="مثال: 15 — ينشأ تلقائيا لو غير موجود"
                  className="w-full bg-[#fbfbfa] border border-zinc-300 p-3 rounded-lg font-mono font-bold text-zinc-900 focus:outline-none focus:border-zinc-500"
                />
              ) : (
                <select
                  value={transferSheetNumber}
                  onChange={e => setTransferSheetNumber(e.target.value)}
                  className="w-full bg-[#fbfbfa] border border-zinc-300 p-3 rounded-lg font-bold text-zinc-900 focus:outline-none focus:border-zinc-500"
                >
                  <option value="">-- اختر شيت --</option>
                  {allSheets
                    .filter(s => s.sheetNumber !== sheetNumber)
                    .map(s => {
                      const courier = allCouriers.find(c => c.id === s.courierId);
                      return (
                        <option key={s.id} value={s.sheetNumber}>
                          شيت {s.sheetNumber} — {s.courierName || courier?.name || ''} ({s.date})
                        </option>
                      );
                    })}
                </select>
              )}
            </div>
            <div>
              <button
                type="button"
                onClick={handleTransfer}
                disabled={selectedOrderIds.length === 0 || !transferSheetNumber}
                className={`py-3.5 px-6 rounded-lg font-semibold text-xs shadow-md transition-all ${
                  selectedOrderIds.length === 0 || !transferSheetNumber
                    ? 'bg-zinc-200 text-zinc-400 cursor-not-allowed'
                    : 'bg-amber-600 hover:bg-amber-700 text-white'
                }`}
              >
                نقل ({selectedOrderIds.length}) شحنة
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const StatusBadge: React.FC<{ status: string; subStatus?: string }> = ({ status }) => {
  const color = STATUS_COLORS[status] || 'bg-zinc-100 text-zinc-700';

  return (
    <span className={`px-2.5 py-1 rounded text-[11px] font-semibold ${color}`}>
      {STATUS_LETTERS[status] || status}
    </span>
  );
};
