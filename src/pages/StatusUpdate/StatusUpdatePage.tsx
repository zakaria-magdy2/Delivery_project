import React, { useState, useCallback, useRef } from 'react';
import type { OrderItem, CourierItem } from '../../types';
import {
  canUpdateStatus,
  getOkCourierBlockReason,
  getCrCourierBlockReason,
} from '../../services/dataRepository';
import { QUICK_NOTES } from '../../utils/constants';
import { sanitizeWaybill, sanitizeInput } from '../../security/sanitizer';
import { resolveCancelExplanation } from '../../utils/cancelReason';
import { mergeOrderNotes } from '../../utils/orderNotes';
import { formatArabicDateTime, toDateOnly } from '../../utils/dateUtils';
import { playBeep } from '../../services/soundService';

type MainAction = 'OK' | 'OD' | 'CR' | 'CANCELLED' | 'POSTPONED' | 'FOLLOW' | '';
type SubAction = 'FULL' | 'PARTIAL' | 'SHIPPING_ONLY' | 'EXCHANGE' | '';

interface StatusRow {
  order: OrderItem;
}

interface BulkActionState {
  mainAction: MainAction;
  subAction: SubAction;
  amount: number;
  cancelReason: string;
  postponeDate: string;
  selectedCourierId: string;
  selectedSheetNumber: string;
  notes: string;
  quickNote: string;
}

interface StatusUpdatePageProps {
  orders: OrderItem[];
  couriers: CourierItem[];
  currentUser: string;
  onSaveOrders: (updatedOrders: OrderItem[]) => void | Promise<void>;
  onViewDetails: (orderId: string) => void;
}

const MAIN_ACTIONS: { value: MainAction; label: string }[] = [
  { value: '', label: '-- اختر الحالة للكل --' },
  { value: 'OK', label: 'OK' },
  { value: 'OD', label: 'OD' },
  { value: 'CR', label: 'CR' },
  { value: 'CANCELLED', label: 'CANCEL' },
  { value: 'POSTPONED', label: 'تأجيل' },
  { value: 'FOLLOW', label: 'FOLLOW' },
];

const SUB_ACTIONS: { value: SubAction; label: string }[] = [
  { value: '', label: '-- اختر نوع التسليم --' },
  { value: 'FULL', label: 'تسليم كلي' },
  { value: 'PARTIAL', label: 'تسليم جزئي' },
  { value: 'SHIPPING_ONLY', label: 'دفع شحن فقط' },
  { value: 'EXCHANGE', label: 'استبدال' },
];

export const StatusUpdatePage: React.FC<StatusUpdatePageProps> = ({
  orders,
  couriers,
  currentUser,
  onSaveOrders,
  onViewDetails,
}) => {
  const [waybillInput, setWaybillInput] = useState<string>('');
  const [rows, setRows] = useState<StatusRow[]>([]);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [bulkAction, setBulkAction] = useState<BulkActionState>({
    mainAction: '',
    subAction: '',
    amount: 0,
    cancelReason: '',
    postponeDate: '',
    selectedCourierId: couriers[0]?.id || '',
    selectedSheetNumber: '1',
    notes: '',
    quickNote: '',
  });
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const handleAddWaybills = useCallback(() => {
    const lines = waybillInput
      .split('\n')
      .map(l => sanitizeWaybill(l.trim()))
      .filter(Boolean);

    if (lines.length === 0) {
      setFeedback({ type: 'error', text: 'برجاء كتابة أو مسح كود بوليصة واحد على الأقل' });
      playBeep('error');
      return;
    }

    const foundList: StatusRow[] = [];
    const notFound: string[] = [];
    const alreadyAdded: string[] = [];

    lines.forEach(code => {
      if (rows.some(r => r.order.waybill.toUpperCase() === code)) {
        alreadyAdded.push(code);
        return;
      }
      const found = orders.find(o => o.waybill.toUpperCase() === code);
      if (found) {
        foundList.push({ order: found });
      } else {
        notFound.push(code);
      }
    });

    if (notFound.length > 0) {
      setFeedback({ type: 'error', text: `البوالص التالية غير مسجلة: ${notFound.join('، ')}` });
      playBeep('error');
    } else if (alreadyAdded.length > 0 && foundList.length === 0) {
      setFeedback({ type: 'error', text: 'كل البوالص مضافة بالفعل' });
      playBeep('error');
    } else {
      setRows(prev => [...prev, ...foundList]);
      setWaybillInput('');
      if (foundList.length > 0) {
        playBeep('success');
      }
    }
    textareaRef.current?.focus();
  }, [orders, rows, waybillInput]);

  const handleBulkUpdate = useCallback(async () => {
    if (!bulkAction.mainAction || rows.length === 0) {
      setFeedback({ type: 'error', text: 'اختر حالة وهناك بوالص في الجدول' });
      playBeep('error');
      return;
    }

    // إعادة التفعيل (ملغي/CR) تمت إزالتها من التحديث العادي: إعادة توزيع الملغي
    // عبر شيت جديد، ومسار CR عبر الإرجاع. نقطة نهاية السيرفر محفوظة للمسارات الصريحة.

    if (bulkAction.mainAction === 'OK' && !bulkAction.subAction) {
      setFeedback({ type: 'error', text: 'لـ OK اختر نوع التسليم (كلي/جزئي/شحن فقط/استبدال)' });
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

    const timeStr = formatArabicDateTime();

    try {
      const processedRows = rows.map(row => {
        const order = row.order;
        const courier = couriers.find(c => c.id === bulkAction.selectedCourierId);

        let newStatus: OrderItem['status'] = order.status;
        let subStatus: OrderItem['subStatus'] = undefined;
        let finalCollected = order.collectedAmount ?? 0;
        let actionTitle = '';
        let notes = '';
        let holdReason: string | undefined = undefined;
        let partialDetails: string | undefined = undefined;
        let postponedUntil: string | undefined = undefined;

        if (bulkAction.mainAction === 'OK') {
          newStatus = 'OK';
          subStatus = bulkAction.subAction as OrderItem['subStatus'];
          if (bulkAction.subAction === 'FULL') {
            finalCollected = order.codAmount;
            actionTitle = 'تم التسليم كلي (OK)';
            notes = `استلام كامل المبلغ (${order.codAmount} ج.م)`;
          } else if (bulkAction.subAction === 'PARTIAL') {
            finalCollected = bulkAction.amount > 0 ? bulkAction.amount : 0;
            actionTitle = 'تسليم جزئي';
            partialDetails = `استلام جزء وارتجاع الجزء المتبقي — المحصل ${finalCollected} ج.م`;
            notes = `استلام مبلغ تجزئة (${finalCollected} ج.م) — الجزء المرتجع يعالج عبر معاملة إرجاع منفصلة`;
          } else if (bulkAction.subAction === 'SHIPPING_ONLY') {
            finalCollected = bulkAction.amount > 0 ? bulkAction.amount : 0;
            actionTitle = 'تحصيل مصاريف الشحن فقط';
            partialDetails = 'رفض العميل استلام الطرد ودفع مصاريف الشحن فقط';
            notes = `تحصيل الشحن فقط (${finalCollected} ج.م) وارتجاع الشحنة — تعالج عبر معاملة إرجاع منفصلة`;
          } else if (bulkAction.subAction === 'EXCHANGE') {
            // الاستبدال يقبل السالب (المندوب يدفع للعميل) والصفر — قاعدة معتمدة
            finalCollected = Number.isFinite(bulkAction.amount) ? bulkAction.amount : 0;
            actionTitle = 'استبدال طرد';
            partialDetails = `استبدال طرد — المحصل ${finalCollected} ج.م`;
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
          actionTitle = 'رفض استلام ورفض دفع الشحن (CR)';
          notes = 'رفض الاستلام من العميل';
        } else if (bulkAction.mainAction === 'CANCELLED') {
          newStatus = 'CANCELLED';
          // سبب الإلغاء الصريح أولا، ثم الملاحظة السريعة ذات المعنى — لا يُخترع سبب
          const explanation = resolveCancelExplanation(bulkAction.cancelReason, bulkAction.quickNote);
          holdReason = sanitizeInput(explanation.reason);
          actionTitle = 'Cancel Shipment';
          notes = `Cancel Shipment — السبب: ${explanation.reason}`;
        } else if (bulkAction.mainAction === 'OD') {
          newStatus = 'OD';
          actionTitle = `ضرب على المندوب (${courier?.name || 'مندوب'})`;
          notes = `شيت رقم ${bulkAction.selectedSheetNumber}`;
        } else if (bulkAction.mainAction === 'POSTPONED') {
          newStatus = 'POSTPONED';
          postponedUntil = bulkAction.postponeDate;
          actionTitle = 'تأجيل الشحنة';
          notes = `تأجيل لتاريخ ${bulkAction.postponeDate}`;
        } else if (bulkAction.mainAction === 'FOLLOW') {
          newStatus = 'FOLLOW';
          actionTitle = 'متابعة (FOLLOW)';
          notes = 'متابعة';
        }

        // إضافة ملاحظات المستخدم والملاحظات السريعة إن وجدت
        const userNotes = bulkAction.notes?.trim();
        const quickNote = bulkAction.quickNote?.trim();
        const extraNotes = [userNotes, quickNote].filter(Boolean).join(' — ');
        const finalNotes = extraNotes ? `${notes}${extraNotes ? ` — ${extraNotes}` : ''}` : notes;

        // الأوكيه والـCR (نتائج مالية) يشترطان مندوبا مسؤولا مسجلا لإسناد العمولة
        if (bulkAction.mainAction === 'OK') {
          const blockReason = getOkCourierBlockReason(order);
          if (blockReason) throw new Error(blockReason);
        }
        if (bulkAction.mainAction === 'CR') {
          const blockReason = getCrCourierBlockReason(order);
          if (blockReason) throw new Error(blockReason);
        }

        if (!canUpdateStatus(order.status, newStatus)) {
          throw new Error(
            `لا يمكن تحويل بوليصة [${row.order.waybill}] من [${row.order.status}] إلى [${newStatus}]`
          );
        }

        const updatedOrder = {
          ...order,
          status: newStatus,
          subStatus,
          collectedAmount: finalCollected,
          notes: mergeOrderNotes(order.notes, extraNotes),
          holdReason: holdReason || order.holdReason,
          postponedUntil,
          courierId: bulkAction.mainAction === 'OD' ? bulkAction.selectedCourierId : order.courierId,
          courierName: bulkAction.mainAction === 'OD' ? courier?.name : order.courierName,
          sheetNumber:
            bulkAction.mainAction === 'OD'
              ? sanitizeInput(bulkAction.selectedSheetNumber)
              : order.sheetNumber,
          partialDetails: partialDetails || order.partialDetails,
          // السيرفر يقبل تاريخا بصيغة قياسية فقط — نص العرض العربي يرفضه التحقق.
          // تاريخ التسليم الفعلي يُسجل عند OK وCR (أساس محاسبة التسليم) — السيرفر
          // يثبّته أيضا، وهنا للوضع المحلي والتزامن الفوري.
          deliveredAt:
            newStatus === 'OK' || newStatus === 'CR' ? new Date().toISOString() : order.deliveredAt,
          timeline: [
            ...(order.timeline || []),
            {
              title: actionTitle,
              time: timeStr,
              user: currentUser,
              notes: finalNotes,
            },
          ],
        };

        return updatedOrder;
      });

      await onSaveOrders(processedRows);
      setRows(prev => prev.map((row, i) => ({ order: processedRows[i] })));
      setBulkAction({
        mainAction: '',
        subAction: '',
        amount: 0,
        cancelReason: '',
        postponeDate: '',
        selectedCourierId: couriers[0]?.id || '',
        selectedSheetNumber: '1',
        notes: '',
        quickNote: '',
      });
      setFeedback({ type: 'success', text: `تم تحديث ${processedRows.length} بوليصة بنجاح` });
      playBeep('success');
    } catch (e) {
      setFeedback({ type: 'error', text: String(e) });
      playBeep('error');
    }
  }, [rows, couriers, currentUser, onSaveOrders, bulkAction]);

  const formatDate = (dateStr?: string) => {
    if (!dateStr) return '-';
    const d = dateStr.slice(0, 10);
    const t = dateStr.length > 11 ? dateStr.slice(11, 16) : '';
    return t ? `${d} ${t}` : d;
  };

  const getLastActivityDate = (order: OrderItem) => {
    if (order.deliveredAt) return formatDate(order.deliveredAt);
    if (order.timeline && order.timeline.length > 0) {
      const last = order.timeline[order.timeline.length - 1];
      return formatDate(last.time);
    }
    return formatDate(order.shippingDate);
  };

  const courierOptions = couriers.map(c => (
    <option key={c.id} value={c.id}>
      {c.name}
    </option>
  ));

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-zinc-900">تحديث حالات البوالص</h2>
      </div>

      {feedback && (
        <div
          className={`p-3 rounded text-xs font-medium ${
            feedback.type === 'success' ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* مربع البوالص */}
      <div className="bg-[#fafafa] p-4 rounded border border-zinc-100">
        <label className="block text-zinc-600 font-medium text-xs mb-1">البوالص (كل بوليصة في سطر):</label>
        <textarea
          ref={textareaRef}
          value={waybillInput}
          onChange={e => setWaybillInput(e.target.value)}
          placeholder="مثال:&#10;EGY-8401&#10;EGY-8402&#10;EGY-8403"
          rows={4}
          className="w-full bg-white border border-zinc-200 p-2 rounded text-xs font-mono resize-y min-h-[100px] max-h-[250px] focus:border-zinc-300 focus:outline-none transition-colors"
        />
        <button
          type="button"
          onClick={handleAddWaybills}
          className="mt-2 w-full sm:w-auto px-6 py-2 bg-zinc-800 hover:bg-zinc-900 text-zinc-100 rounded font-medium text-xs transition-colors"
        >
          إضافة
        </button>
      </div>

      {/* جدول البوالص */}
      <div className="bg-white rounded border border-zinc-100 overflow-hidden">
        {rows.length === 0 ? (
          <div className="p-6 text-center text-zinc-400 text-xs font-medium">
            لم يتم إضافة أي بوليصة بعد. اكتب البوالص أعلاه واضغط إضافة.
          </div>
        ) : (
          <>
            <div className="overflow-x-auto max-h-[380px]">
              <table className="w-full text-right text-xs">
                <thead className="bg-[#fafafa] text-zinc-600 font-medium sticky top-0">
                  <tr>
                    <th className="p-2 text-zinc-500 font-medium">البوليصة</th>
                    <th className="p-2">العميل / الهاتف</th>
                    <th className="p-2 text-center text-zinc-500 font-medium">الحالة</th>
                    <th className="p-2 text-center text-zinc-500 font-medium">السعر</th>
                    <th className="p-2 text-center text-zinc-500 font-medium">تاريخ البيك أب</th>
                    <th className="p-2 text-zinc-500 font-medium">التفاصيل</th>
                    <th className="p-2 text-center text-zinc-500 font-medium">آخر عملية</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {rows.map(row => {
                    const order = row.order;
                    const lastActivity = getLastActivityDate(order);
                    let details = '';
                    if (order.subStatus === 'PARTIAL') {
                      details = `تسليم جزئي — ${order.partialDetails || ''}`;
                    } else if (order.subStatus === 'SHIPPING_ONLY') {
                      details = 'دفع شحن فقط';
                    } else if (order.subStatus === 'EXCHANGE') {
                      details = `استبدال — ${order.partialDetails || ''}`;
                    } else if (order.status === 'POSTPONED') {
                      const postDate = toDateOnly(order.postponedUntil);
                      details = postDate ? `مؤجل لـ ${postDate}` : 'مؤجل';
                    } else if (order.status === 'FOLLOW') {
                      // فولو: نعرض الملاحظات المضافة فقط (من القائمة السريعة + ملاحظات يدوية)
                    } else if (order.holdReason) {
                      details = order.holdReason;
                    }
                    // لو مفيش تفاصيل من الحالات، ناخد آخر ملاحظة من التايم لاين
                    if (!details && order.timeline?.length) {
                      const lastNote = order.timeline[order.timeline.length - 1]?.notes;
                      if (lastNote) details = lastNote;
                    }
                    if (order.notes && !details.includes(order.notes)) {
                      details = details ? `${details} | ${order.notes}` : order.notes;
                    }

                    return (
                      <tr key={order.id} className="hover:bg-[#fbfbfa] cursor-pointer">
                        <td className="p-3">
                          <button
                            onClick={() => onViewDetails(order.id)}
                            className="font-mono font-semibold text-zinc-700 hover:text-zinc-900"
                          >
                            {order.waybill}
                          </button>
                        </td>
                        <td className="p-3">
                          <div className="font-medium text-zinc-800">{order.customerName}</div>
                          <div className="font-mono text-[11px] text-zinc-400">{order.phone}</div>
                        </td>
                        <td className="p-3 text-center font-medium text-zinc-700">
                          {order.status === 'POSTPONED' ? 'مؤجل' : order.status}
                        </td>
                        <td className="p-3 text-center font-mono font-medium text-zinc-800">
                          {order.status === 'OK'
                            ? (order.collectedAmount ?? order.codAmount)
                            : order.codAmount}
                        </td>
                        <td className="p-3 text-center text-[11px] font-mono text-zinc-500">
                          {formatDate(order.shippingDate)}
                        </td>
                        <td className="p-3 text-zinc-500 text-[11px] truncate max-w-xs">{details || '-'}</td>
                        <td className="p-3 text-center text-[11px] font-mono text-zinc-400">
                          {lastActivity}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* إجراءات مجمعة للكل */}
            <div className="p-3 bg-[#fafafa] border-t border-zinc-100 space-y-3">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-zinc-600 font-medium text-xs">تحديث الكل للحالة:</span>
                <select
                  value={bulkAction.mainAction}
                  onChange={e =>
                    setBulkAction(prev => ({
                      ...prev,
                      mainAction: e.target.value as MainAction,
                      subAction: '',
                    }))
                  }
                  className="w-44 bg-white border border-zinc-200 p-1.5 rounded text-zinc-800 text-[11px] focus:border-zinc-300 focus:outline-none"
                >
                  {MAIN_ACTIONS.map(opt => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* ملاحظات سريعة - تظهر دائماً */}
              <div>
                <label className="block text-zinc-600 text-[10px] mb-0.5">ملاحظات سريعة:</label>
                <select
                  value={bulkAction.quickNote || ''}
                  onChange={e => setBulkAction(prev => ({ ...prev, quickNote: e.target.value }))}
                  className="w-full bg-white border border-zinc-200 p-1.5 rounded text-[11px] text-zinc-800 focus:border-zinc-300 focus:outline-none"
                >
                  <option value="">-- اختر ملاحظة سريعة --</option>
                  {QUICK_NOTES.map(q => (
                    <option key={q} value={q}>
                      {q}
                    </option>
                  ))}
                </select>
              </div>

              {/* ملاحظات - تظهر دائماً */}
              <div>
                <label className="block text-zinc-600 text-[10px] mb-0.5">ملاحظات:</label>
                <textarea
                  value={bulkAction.notes || ''}
                  onChange={e => setBulkAction(prev => ({ ...prev, notes: e.target.value }))}
                  placeholder="أي ملاحظات تضاف للتفاصيل..."
                  rows={2}
                  className="w-full bg-white border border-zinc-200 p-1.5 rounded text-[11px] text-zinc-800 focus:border-zinc-300 focus:outline-none"
                />
              </div>

              {bulkAction.mainAction === 'OK' && (
                <div className="flex items-center gap-2 flex-wrap">
                  <label className="text-zinc-600 font-medium text-xs">نوع التسليم:</label>
                  <select
                    value={bulkAction.subAction}
                    onChange={e =>
                      setBulkAction(prev => ({ ...prev, subAction: e.target.value as SubAction }))
                    }
                    className="w-44 bg-white border border-zinc-200 p-1.5 rounded text-zinc-800 text-[11px] focus:border-zinc-300 focus:outline-none"
                  >
                    {SUB_ACTIONS.map(opt => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  {(bulkAction.subAction === 'PARTIAL' ||
                    bulkAction.subAction === 'SHIPPING_ONLY' ||
                    bulkAction.subAction === 'EXCHANGE') && (
                    <div>
                      <label className="block text-zinc-600 text-[10px] mb-0.5">
                        {bulkAction.subAction === 'EXCHANGE' ? 'المحصل / فرق السعر (ج.م):' : 'السعر (ج.م):'}
                      </label>
                      <input
                        type="number"
                        value={bulkAction.amount}
                        onChange={e => setBulkAction(prev => ({ ...prev, amount: Number(e.target.value) }))}
                        placeholder="المبلغ"
                        className="w-28 bg-white border border-zinc-200 p-1.5 rounded text-sm font-mono text-zinc-800 focus:border-zinc-300 focus:outline-none"
                      />
                    </div>
                  )}
                </div>
              )}

              {bulkAction.mainAction === 'CANCELLED' && (
                <div>
                  <label className="block text-zinc-600 text-[10px] mb-0.5">سبب الإلغاء:</label>
                  <input
                    type="text"
                    value={bulkAction.cancelReason}
                    onChange={e => setBulkAction(prev => ({ ...prev, cancelReason: e.target.value }))}
                    placeholder="سبب Cancel Shipment"
                    className="w-full bg-white border border-zinc-200 p-1.5 rounded text-[11px] text-zinc-800 focus:border-zinc-300 focus:outline-none"
                  />
                </div>
              )}

              {bulkAction.mainAction === 'POSTPONED' && (
                <div>
                  <label className="block text-zinc-600 text-[10px] mb-0.5">تأجيل لتاريخ:</label>
                  <input
                    type="date"
                    value={bulkAction.postponeDate}
                    onChange={e => setBulkAction(prev => ({ ...prev, postponeDate: e.target.value }))}
                    className="w-44 bg-white border border-zinc-200 p-1.5 rounded text-sm font-mono text-zinc-800 focus:border-zinc-300 focus:outline-none"
                  />
                </div>
              )}

              {bulkAction.mainAction === 'OD' && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-zinc-600 text-[10px] mb-0.5">المندوب:</label>
                    <select
                      value={bulkAction.selectedCourierId}
                      onChange={e => setBulkAction(prev => ({ ...prev, selectedCourierId: e.target.value }))}
                      className="w-full bg-white border border-zinc-200 p-1.5 rounded text-zinc-800 text-[11px] focus:border-zinc-300 focus:outline-none"
                    >
                      {courierOptions}
                    </select>
                  </div>
                  <div>
                    <label className="block text-zinc-600 text-[10px] mb-0.5">رقم الشيت:</label>
                    <input
                      type="text"
                      value={bulkAction.selectedSheetNumber}
                      onChange={e =>
                        setBulkAction(prev => ({ ...prev, selectedSheetNumber: e.target.value }))
                      }
                      className="w-full bg-white border border-zinc-200 p-1.5 rounded font-mono text-[11px] text-zinc-800 focus:border-zinc-300 focus:outline-none"
                    />
                  </div>
                </div>
              )}

              <div className="pt-1">
                <button
                  onClick={handleBulkUpdate}
                  disabled={!bulkAction.mainAction || rows.length === 0}
                  className={`w-full sm:w-auto px-6 py-2 rounded font-medium text-xs transition-colors ${
                    !bulkAction.mainAction || rows.length === 0
                      ? 'bg-zinc-100 text-zinc-400 cursor-not-allowed'
                      : 'bg-zinc-800 hover:bg-zinc-900 text-white'
                  }`}
                >
                  تحديث ({rows.length} بوليصة)
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default StatusUpdatePage;
