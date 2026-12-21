import React, { useState, useMemo, useCallback } from 'react';
import type { SheetItem, CourierItem, OrderItem, CompanyItem, OrderStatus } from '../../types';
import { getSheetOrders, canUpdateStatus } from '../../services/dataRepository';
import { toDateOnly, getCairoTodayDateStr, isSameDayStr, formatArabicDateTime } from '../../utils/dateUtils';
import { SheetDetailPanel } from '../../components/common/SheetDetailPanel';
import { SheetHandoverPanel } from '../../components/finance/SheetHandoverPanel';
import { resolveCancelExplanation } from '../../utils/cancelReason';
import { mergeOrderNotes } from '../../utils/orderNotes';
import { sanitizeInput } from '../../security/sanitizer';
import { playBeep } from '../../services/soundService';

interface CourierReturnPageProps {
  sheets: SheetItem[];
  couriers: CourierItem[];
  companies: CompanyItem[];
  orders: OrderItem[];
  currentUser: string;
  onBatchUpdateOrders: (updatedOrders: OrderItem[]) => void | Promise<void>;
  onViewDetails: (orderId: string) => void;
  onTransferOrders: (orderIds: string[], targetSheetNumber: string, sourceSheetNumber?: string) => void;
}

const RETURN_TARGETS: OrderStatus[] = ['OK', 'CR', 'CANCELLED', 'POSTPONED', 'FOLLOW'];

interface SingleOrderReturnCardProps {
  order: OrderItem;
  currentUser: string;
  onBatchUpdateOrders: (updatedOrders: OrderItem[]) => void | Promise<void>;
  onViewDetails: (orderId: string) => void;
}

/**
 * تحديث أوردر واحد مستقل من عودة المندوب — نفس قواعد التحول والمالية
 * لمسار الشيت الكامل (canUpdateStatus + لقطة المندوب + holdReason)، ويُعلَّم
 * بالأخضر فقط عند نجاح العملية فعلا (لا عند الضغط).
 */
const SingleOrderReturnCard: React.FC<SingleOrderReturnCardProps> = ({
  order,
  currentUser,
  onBatchUpdateOrders,
  onViewDetails,
}) => {
  const [target, setTarget] = useState<OrderStatus | ''>('');
  const [subAction, setSubAction] = useState<'FULL' | 'PARTIAL' | 'SHIPPING_ONLY' | 'EXCHANGE' | ''>('');
  const [amountStr, setAmountStr] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [date, setDate] = useState('');
  const [isWorking, setIsWorking] = useState(false);
  const [done, setDone] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const eligibleTargets = RETURN_TARGETS.filter(t => canUpdateStatus(order.status, t));
  const hasCourier = !!(order.courierId || order.courierName);
  const blockedReason =
    order.settlementId || order.supplyId
      ? 'متقفل حسابها/مورَّدة — خارج عودة المندوب'
      : order.status === 'COLLECTED' || order.status === 'RETURNED_TO_SENDER'
        ? 'بحالة طرفية — خارج عودة المندوب'
        : !order.sheetNumber
          ? 'بلا شيت — تُعالج من صفحتها التشغيلية'
          : !hasCourier && (target === 'OK' || target === 'CR')
            ? 'بلا مندوب مسؤول — أُسندت لمندوب أولا'
            : null;

  const apply = async () => {
    if (!target || isWorking) return;
    setFeedback(null);
    const amount = amountStr.trim() === '' ? NaN : Number(amountStr);
    if (target === 'OK') {
      if (!subAction) {
        setFeedback({ type: 'error', text: 'لـ OK اختر نوع التسليم' });
        return;
      }
      if ((subAction === 'PARTIAL' || subAction === 'SHIPPING_ONLY') && !(amount > 0)) {
        setFeedback({ type: 'error', text: 'اكتب المبلغ المحصل (موجب)' });
        return;
      }
      if (subAction === 'EXCHANGE' && !Number.isFinite(amount)) {
        setFeedback({ type: 'error', text: 'اكتب مبلغ الاستبدال (يقبل السالب والصفر)' });
        return;
      }
    }
    let holdReason: string | undefined;
    if (target === 'CANCELLED') {
      const explanation = resolveCancelExplanation(reason, note);
      if (!explanation.ok) {
        setFeedback({ type: 'error', text: explanation.error });
        return;
      }
      holdReason = sanitizeInput(explanation.reason);
    }
    if (target === 'POSTPONED' && !date) {
      setFeedback({ type: 'error', text: 'للتأجيل اختر التاريخ' });
      return;
    }
    const timeStr = formatArabicDateTime();
    let collected = 0;
    let sub: OrderItem['subStatus'] = undefined;
    let notes = '';
    if (target === 'OK') {
      sub = subAction as OrderItem['subStatus'];
      if (subAction === 'FULL') {
        collected = order.codAmount;
        notes = `تسليم كلي واستلام كامل المبلغ (${order.codAmount} ج.م)`;
      } else if (subAction === 'PARTIAL') {
        collected = amount;
        notes = `تسليم جزئي واستلام مبلغ (${collected} ج.م)`;
      } else if (subAction === 'SHIPPING_ONLY') {
        collected = amount;
        notes = `تحصيل مصاريف الشحن فقط (${collected} ج.م)`;
      } else {
        collected = amount;
        notes = `استبدال طرد — المحصل ${collected} ج.م`;
      }
    } else if (target === 'CR') {
      notes = 'رفض استلام ورفض دفع الشحن (CR)';
    } else if (target === 'CANCELLED') {
      notes = `Cancel Shipment — السبب: ${holdReason}`;
    } else if (target === 'POSTPONED') {
      notes = `تأجيل لتاريخ ${date}`;
    } else {
      notes = 'متابعة — الأوردر بالمكتب والعميل لا يرد';
    }
    const cleanNote = sanitizeInput(note);
    if (cleanNote) {
      notes = notes ? `${notes} — ${cleanNote}` : cleanNote;
    }
    const updated: OrderItem = {
      ...order,
      status: target,
      subStatus: sub,
      collectedAmount: collected,
      notes: mergeOrderNotes(order.notes, cleanNote),
      holdReason: target === 'CANCELLED' ? holdReason : order.holdReason,
      postponedUntil: target === 'POSTPONED' ? date : order.postponedUntil,
      deliveredAt:
        (target === 'OK' || target === 'CR') && order.status !== target
          ? new Date().toISOString()
          : order.deliveredAt,
      timeline: [
        ...(order.timeline || []),
        { title: `تحديث عودة مندوب (${target}${sub ? '/' + sub : ''})`, time: timeStr, user: currentUser, notes },
      ],
    };
    setIsWorking(true);
    try {
      await onBatchUpdateOrders([updated]);
      setDone(true);
      setFeedback({ type: 'success', text: `تم تحديث [${order.waybill}] إلى [${target}] بنجاح` });
      playBeep('success');
    } catch (err) {
      setDone(false);
      setFeedback({ type: 'error', text: `فشل التحديث: ${err instanceof Error ? err.message : 'خطأ غير معروف'}` });
      playBeep('error');
    } finally {
      setIsWorking(false);
    }
  };

  return (
    <div className={`rounded-lg border-2 shadow-sm overflow-hidden ${done ? 'bg-emerald-50/70 border-emerald-400' : 'bg-[#f8f8f6] border-zinc-200'}`}>
      <div className="p-4 flex flex-wrap items-center gap-3 border-b border-zinc-200">
        <button
          type="button"
          onClick={() => onViewDetails(order.id)}
          className="font-mono font-semibold text-blue-600 underline underline-offset-2 decoration-dotted"
        >
          {order.waybill}
        </button>
        <span className="text-xs font-bold text-zinc-600">
          {order.customerName} — {order.companyName} — شيت {order.sheetNumber} — المندوب {order.courierName || '-'}
        </span>
        <span className="text-xs font-bold">الحالية: {order.status}</span>
        {order.notes && (
          <span className="text-[11px] font-normal text-zinc-700 bg-zinc-100 px-2 py-0.5 rounded">
            ملاحظات: {order.notes}
          </span>
        )}
        {done && <span className="px-2.5 py-1 bg-emerald-700 text-white rounded text-[11px] font-bold">تم التحديث ✓</span>}
      </div>
      {blockedReason ? (
        <div className="p-4 text-xs font-bold text-amber-800">{blockedReason}</div>
      ) : (
        <div className="p-4 flex flex-wrap items-end gap-3 text-xs font-bold">
          <div>
            <span className="text-zinc-600 block mb-1">الحالة الجديدة:</span>
            <select
              value={target}
              onChange={e => {
                setTarget(e.target.value as OrderStatus | '');
                setDone(false);
                setFeedback(null);
              }}
              className="border border-zinc-300 rounded-md px-3 py-2 bg-white"
            >
              <option value="">-- اختر --</option>
              {eligibleTargets.map(t => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
          {target === 'OK' && (
            <>
              <div>
                <span className="text-zinc-600 block mb-1">النوع:</span>
                <select
                  value={subAction}
                  onChange={e => setSubAction(e.target.value as typeof subAction)}
                  className="border border-zinc-300 rounded-md px-3 py-2 bg-white"
                >
                  <option value="">-- اختر --</option>
                  <option value="FULL">تسليم كلي</option>
                  <option value="PARTIAL">جزئي</option>
                  <option value="SHIPPING_ONLY">شحن فقط</option>
                  <option value="EXCHANGE">استبدال</option>
                </select>
              </div>
              {subAction !== '' && subAction !== 'FULL' && (
                <div>
                  <span className="text-zinc-600 block mb-1">المبلغ المحصل:</span>
                  <input
                    type="number"
                    step="any"
                    value={amountStr}
                    onChange={e => setAmountStr(e.target.value)}
                    className="border border-zinc-300 rounded-md px-3 py-2 bg-white font-mono w-36"
                  />
                </div>
              )}
            </>
          )}
          {target === 'CANCELLED' && (
            <div>
              <span className="text-zinc-600 block mb-1">سبب الإلغاء:</span>
              <input
                type="text"
                value={reason}
                onChange={e => setReason(e.target.value)}
                placeholder="السبب..."
                className="border border-zinc-300 rounded-md px-3 py-2 bg-white w-52"
              />
            </div>
          )}
          {target === 'POSTPONED' && (
            <div>
              <span className="text-zinc-600 block mb-1">التأجيل لتاريخ:</span>
              <input
                type="date"
                value={date}
                onChange={e => setDate(e.target.value)}
                className="border border-zinc-300 rounded-md px-3 py-2 bg-white"
              />
            </div>
          )}
          <div>
            <span className="text-zinc-600 block mb-1">الملاحظات:</span>
            <input
              type="text"
              value={note}
              onChange={e => setNote(e.target.value)}
              placeholder="ملاحظات تظل محفوظة مع الأوردر..."
              className="border border-zinc-300 rounded-md px-3 py-2 bg-white w-56"
            />
          </div>
          <button
            type="button"
            onClick={() => void apply()}
            disabled={!target || isWorking}
            className="px-6 py-2.5 bg-zinc-800 hover:bg-zinc-900 text-white rounded-md transition-all disabled:opacity-50 mr-auto"
          >
            {isWorking ? 'جاري التحديث...' : 'تطبيق على الأوردر'}
          </button>
        </div>
      )}
      {feedback && (
        <div className={`mx-4 mb-4 p-3 rounded-lg text-xs font-bold border ${feedback.type === 'success' ? 'bg-emerald-50 border-emerald-300 text-emerald-900' : 'bg-rose-50 border-rose-300 text-rose-900'}`}>
          {feedback.text}
        </div>
      )}
    </div>
  );
};

export const CourierReturnPage: React.FC<CourierReturnPageProps> = ({
  sheets,
  couriers,
  companies,
  orders,
  currentUser,
  onBatchUpdateOrders,
  onViewDetails,
  onTransferOrders,
}) => {
  const [selectedSheetNumber, setSelectedSheetNumber] = useState<string | null>(null);
  // مرجع "اليوم" ثابت أثناء الجلسة — الفلتر الافتراضي شيتات اليوم فقط
  const cairoToday = useMemo(() => getCairoTodayDateStr(), []);
  const [filterCourierId, setFilterCourierId] = useState<string>('ALL');
  const [sheetSearchText, setSheetSearchText] = useState<string>('');
  const [searchFeedback, setSearchFeedback] = useState<string>('');
  const [orderSearchText, setOrderSearchText] = useState<string>('');
  const [searchedOrderId, setSearchedOrderId] = useState<string | null>(null);
  const [orderSearchFeedback, setOrderSearchFeedback] = useState<string>('');

  const allSheetsData = useMemo(() => {
    return sheets.map(s => {
      const sheetOrders = getSheetOrders(s, orders);
      const totalCod = sheetOrders.reduce((sum, o) => sum + (Number(o.codAmount) || 0), 0);
      return { sheet: s, totalOrdersCount: sheetOrders.length, totalCod };
    });
  }, [sheets, orders]);

  // القائمة العادية: شيتات اليوم الحالي فقط (بتوقيت مصر) — لا توجد وسيلة
  // لعرض القديم إلا البحث الدقيق برقم الشيت الذي يفتح التفاصيل مباشرة
  const filteredSheets = useMemo(() => {
    return allSheetsData.filter(item => {
      if (filterCourierId !== 'ALL' && item.sheet.courierId !== filterCourierId) return false;
      if (!isSameDayStr(item.sheet.date, cairoToday)) return false;
      return true;
    });
  }, [allSheetsData, filterCourierId, cairoToday]);

  const handleSearchSheet = () => {
    const query = sheetSearchText.trim();
    if (!query) {
      setSearchFeedback('اكتب رقم الشيت أولاً');
      return;
    }
    const found = sheets.find(s => String(s.sheetNumber).trim() === query);
    if (found) {
      setSelectedSheetNumber(found.sheetNumber);
      setSearchFeedback('');
    } else {
      setSearchFeedback(`لا يوجد شيت برقم [${query}]`);
    }
  };

  const activeSheet = selectedSheetNumber
    ? sheets.find(s => String(s.sheetNumber).trim() === String(selectedSheetNumber).trim())
    : null;
  const activeSheetOrders = activeSheet ? getSheetOrders(activeSheet, orders) : [];

  const searchedOrder = searchedOrderId ? orders.find(o => o.id === searchedOrderId) || null : null;

  const handleSearchOrder = () => {
    const query = orderSearchText.trim().toUpperCase();
    if (!query) {
      setOrderSearchFeedback('اكتب رقم البوليصة أولاً');
      return;
    }
    const found = orders.find(o => o.waybill.toUpperCase() === query);
    if (found) {
      setSearchedOrderId(found.id);
      setOrderSearchFeedback('');
    } else {
      setSearchedOrderId(null);
      setOrderSearchFeedback(`لا يوجد أوردر نشط برقم [${orderSearchText.trim()}] في عودة المندوب`);
    }
  };

  const selectableFilter = useCallback(() => true, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-zinc-900">عودة مندوب</h2>
          <p className="text-xs text-zinc-500 mt-0.5">
            شيتات اليوم الحالي ({cairoToday}) — ابحث برقم الشيت للوصول إلى أي شيت قديم
          </p>
        </div>
        {selectedSheetNumber && (
          <button
            onClick={() => setSelectedSheetNumber(null)}
            className="px-4 py-2 bg-zinc-200 hover:bg-zinc-300 text-zinc-800 rounded-lg text-xs font-bold transition-all self-start sm:self-auto"
          >
            ← رجوع لقائمة الشيتات
          </button>
        )}
      </div>

      {selectedSheetNumber && activeSheet ? (
        <div className="space-y-6">
          <SheetDetailPanel
            sheetNumber={activeSheet.sheetNumber}
            courierName={activeSheet.courierName}
            zone={activeSheet.zone}
            date={activeSheet.date}
            orders={activeSheetOrders}
            currentUser={currentUser}
            highlightUpdatedOrders={true}
            selectableFilter={selectableFilter}
            selectAllLabel="تحديد كل الشحنات"
            showPostponed={true}
            accent="blue"
            showTransfer={false}
            allSheets={sheets}
            allCouriers={couriers}
            onBatchUpdateOrders={onBatchUpdateOrders}
            onViewDetails={onViewDetails}
            onTransferOrders={onTransferOrders}
          />
          <SheetHandoverPanel
            key={activeSheet.sheetNumber}
            sheet={activeSheet}
            sheetOrders={activeSheetOrders}
            companies={companies}
            couriers={couriers}
          />
        </div>
      ) : (
        <div className="space-y-6">
          <div className="bg-[#f8f8f6] p-5 rounded-lg border border-zinc-200 shadow-sm flex flex-wrap items-center gap-4 text-xs font-bold">
            <div className="flex items-center gap-2">
              <span className="text-zinc-600">بحث برقم الشيت:</span>
              <input
                type="text"
                value={sheetSearchText}
                onChange={e => {
                  setSheetSearchText(e.target.value);
                  setSearchFeedback('');
                  // مسح البحث يعيد تلقائيا لقائمة شيتات اليوم فقط
                  if (!e.target.value.trim()) setSelectedSheetNumber(null);
                }}
                onKeyDown={e => {
                  if (e.key === 'Enter') handleSearchSheet();
                }}
                placeholder="اكتب رقم الشيت..."
                className="border border-zinc-300 rounded-md px-3.5 py-2.5 bg-[#fbfbfa] text-zinc-800 font-mono font-bold w-40"
              />
              <button
                type="button"
                onClick={handleSearchSheet}
                className="px-4 py-2.5 bg-zinc-800 hover:bg-zinc-900 text-zinc-100 rounded-md transition-all"
              >
                بحث
              </button>
              {searchFeedback && <span className="text-rose-600">{searchFeedback}</span>}
            </div>
            <div className="flex items-center gap-2">
              <span className="text-zinc-600">بحث برقم البوليصة:</span>
              <input
                type="text"
                value={orderSearchText}
                onChange={e => {
                  setOrderSearchText(e.target.value);
                  setOrderSearchFeedback('');
                  if (!e.target.value.trim()) setSearchedOrderId(null);
                }}
                onKeyDown={e => {
                  if (e.key === 'Enter') handleSearchOrder();
                }}
                placeholder="اكتب البوليصة..."
                className="border border-zinc-300 rounded-md px-3.5 py-2.5 bg-[#fbfbfa] text-zinc-800 font-mono font-bold w-40"
              />
              <button
                type="button"
                onClick={handleSearchOrder}
                className="px-4 py-2.5 bg-zinc-800 hover:bg-zinc-900 text-zinc-100 rounded-md transition-all"
              >
                بحث عن الأوردر
              </button>
              {orderSearchFeedback && <span className="text-rose-600">{orderSearchFeedback}</span>}
            </div>
            <div className="flex items-center gap-2">
              <span className="text-zinc-600">فلتر بالمندوب:</span>
              <select
                value={filterCourierId}
                onChange={e => setFilterCourierId(e.target.value)}
                className="border border-zinc-300 rounded-md px-3.5 py-2.5 bg-[#fbfbfa] text-zinc-800 font-bold"
              >
                <option value="ALL">كل المناديب ({couriers.length})</option>
                {couriers.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.zone})
                  </option>
                ))}
              </select>
            </div>
            <div className="mr-auto text-zinc-500 font-normal">
              عدد الشيتات:{' '}
              <strong className="font-mono text-zinc-900 font-bold text-sm">{filteredSheets.length}</strong>
            </div>
          </div>

          {searchedOrder && (
            <SingleOrderReturnCard
              key={searchedOrder.id}
              order={searchedOrder}
              currentUser={currentUser}
              onBatchUpdateOrders={onBatchUpdateOrders}
              onViewDetails={onViewDetails}
            />
          )}

          {filteredSheets.length === 0 ? (
            <div className="bg-[#f8f8f6] p-12 rounded-lg border border-zinc-200 shadow-sm text-center space-y-3">
              <div className="w-16 h-16 bg-zinc-100 text-zinc-400 rounded-full flex items-center justify-center mx-auto text-2xl font-semibold"></div>
              <h3 className="text-base font-semibold text-zinc-900">لا توجد شيتات</h3>
              <p className="text-xs text-zinc-500">لا توجد شيتات مطابقة للفلتر المحدد.</p>
            </div>
          ) : (
            <div className="bg-[#f8f8f6] rounded-lg border border-zinc-200 shadow-sm overflow-hidden text-xs">
              <div className="overflow-x-auto">
                <table className="w-full text-right">
                  <thead className="bg-[#efefec] text-zinc-700 font-bold">
                    <tr>
                      <th className="p-4 text-center">رقم الشيت</th>
                      <th className="p-4">اسم المندوب</th>
                      <th className="p-4">المنطقة</th>
                      <th className="p-4 text-center">عدد الشحنات</th>
                      <th className="p-4 text-center">إجمالي المطلوب</th>
                      <th className="p-4 text-center">تاريخ الشيت</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200 font-bold">
                    {filteredSheets.map(item => (
                      <tr
                        key={item.sheet.id}
                        className="hover:bg-blue-50/50 transition-colors cursor-pointer"
                        onClick={() => setSelectedSheetNumber(item.sheet.sheetNumber)}
                      >
                        <td className="p-4 text-center">
                          <span className="font-mono font-semibold text-blue-600 underline underline-offset-2 decoration-dotted">
                            {item.sheet.sheetNumber}
                          </span>
                        </td>
                        <td className="p-4 text-zinc-800 font-semibold">{item.sheet.courierName}</td>
                        <td className="p-4 text-zinc-700">{item.sheet.zone || '-'}</td>
                        <td className="p-4 text-center">
                          <span className="font-mono text-zinc-700 bg-zinc-100 px-3 py-1 rounded text-xs">
                            {item.totalOrdersCount}
                          </span>
                        </td>
                        <td className="p-4 text-center font-mono font-semibold text-zinc-900">
                          {item.totalCod.toLocaleString()} ج.م
                        </td>
                        <td className="p-4 text-center font-mono text-zinc-500">
                          {toDateOnly(item.sheet.date)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
