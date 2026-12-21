import React, { useState, useEffect } from 'react';
import type { CompanyItem, CourierItem, OrderItem } from '../../types';
import { formatDisplayDateTime } from '../../utils/dateUtils';
import { computeOrderFinance } from '../../services/finance';
import type { ExchangeLookupResult, ExchangeReturnKind, ExchangeReturnRecord } from '../../services/serverExchanges';

interface OrderDetailsPageProps {
  orderId: string;
  orders: OrderItem[];
  companies?: CompanyItem[];
  couriers?: CourierItem[];
  onBack: () => void;
  onLookupBill?: (bill: string) => Promise<ExchangeLookupResult>;
  onCreateExchange?: (input: {
    originalOrderId?: string;
    waybill?: string;
    kind: ExchangeReturnKind;
    cashCollected?: number;
    returnAmount: number;
    replacementPrice?: number;
    notes?: string;
  }) => Promise<ExchangeReturnRecord>;
  onResolveExchange?: (id: string, to: 'Returned' | 'Cancelled', note?: string) => Promise<ExchangeReturnRecord>;
}

export const OrderDetailsPage: React.FC<OrderDetailsPageProps> = ({
  orderId,
  orders,
  companies = [],
  couriers = [],
  onBack,
  onLookupBill,
  onCreateExchange,
  onResolveExchange,
}) => {
  const order = orders.find(o => o.id === orderId || o.waybill.toUpperCase() === orderId.toUpperCase());

  // المسار الزمني يعرض الأحداث المسجلة فعلا فقط — غياب الأحداث يُذكر صراحة
  // كغياب بيانات (لا يُخترع حدث استلام)، مع عرض بيانات الحالة الحالية أدناه.
  const hasRecordedTimeline = !!order && !!order.timeline && order.timeline.length > 0;
  const timeline = hasRecordedTimeline ? order!.timeline! : [];

  // المالية المحسوبة من القواعد المركزية (تظهر عند توفر بيانات التهيئة)
  let finance: { collected: number; companyCommission: number; courierCommission: number; outcome: string } | null = null;
  try {
    if ((companies.length > 0 || couriers.length > 0) && order) {
      const f = computeOrderFinance(order, companies, couriers);
      finance = { collected: f.collected, companyCommission: f.companyCommission, courierCommission: f.courierCommission, outcome: f.outcome };
    }
  } catch {
    finance = null;
  }

  // بند إرجاع الاستبدال (r): تحميل مرتبط الأوردر + إنشاء/تسوية — السيرفر فقط.
  const [lookup, setLookup] = useState<ExchangeLookupResult | null>(null);
  const [lookupFailed, setLookupFailed] = useState(false);
  const [exKind, setExKind] = useState<ExchangeReturnKind>('PARTIAL_REMAINDER');
  const [exReturnAmount, setExReturnAmount] = useState('');
  const [exReplacement, setExReplacement] = useState('');
  const [exNotes, setExNotes] = useState('');
  const [exWorking, setExWorking] = useState(false);
  const [exFeedback, setExFeedback] = useState<string | null>(null);
  const [exFormOpen, setExFormOpen] = useState(false);
  useEffect(() => {
    setLookup(null);
    setLookupFailed(false);
    setExFeedback(null);
    setExFormOpen(false);
    if (!onLookupBill || !order) return;
    let cancelled = false;
    void onLookupBill(order.waybill).then(
      r => { if (!cancelled) setLookup(r); },
      () => { if (!cancelled) setLookupFailed(true); }
    );
    return () => { cancelled = true; };
  }, [order?.id, order?.waybill, onLookupBill]);
  const exchange = lookup?.exchangeReturn || null;
  const defaultReturn = order
    ? Math.round(((order.codAmount || 0) - ((order.collectedAmount ?? order.codAmount) || 0)) * 100) / 100
    : 0;

  const reloadLookup = async () => {
    if (!onLookupBill || !order) return;
    try {
      setLookup(await onLookupBill(order.waybill));
    } catch {
      setLookup(null);
    }
  };

  const handleCreateExchange = async () => {
    if (!onCreateExchange || !order) return;
    const amt = Number(exReturnAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setExFeedback('مبلغ الإرجاع يجب أن يكون رقما موجبا');
      return;
    }
    setExWorking(true);
    setExFeedback(null);
    try {
      await onCreateExchange({
        originalOrderId: order.id,
        kind: exKind,
        cashCollected: order.collectedAmount ?? order.codAmount,
        returnAmount: amt,
        replacementPrice: exKind === 'EXCHANGE_ITEM' && exReplacement.trim() ? Number(exReplacement) : undefined,
        notes: exNotes.trim() || undefined,
      });
      setExFormOpen(false);
      setExReturnAmount('');
      setExReplacement('');
      setExNotes('');
      await reloadLookup();
    } catch (err) {
      setExFeedback(err instanceof Error ? err.message : 'فشل التسجيل');
    } finally {
      setExWorking(false);
    }
  };

  const handleResolveExchange = async (to: 'Returned' | 'Cancelled') => {
    if (!onResolveExchange || !exchange) return;
    const note = window.prompt(to === 'Returned' ? 'ملاحظة الاستلام (اختياري):' : 'سبب الإلغاء (اختياري):') || '';
    setExWorking(true);
    setExFeedback(null);
    try {
      await onResolveExchange(String(exchange.id), to, note.trim() || undefined);
      await reloadLookup();
    } catch (err) {
      setExFeedback(err instanceof Error ? err.message : 'فشل التسوية');
    } finally {
      setExWorking(false);
    }
  };

  if (!order) {
    return (
      <div className="bg-[#f8f8f6] p-8 rounded-lg border text-center space-y-3">
        <div className="text-sm font-bold text-zinc-800">الأوردر غير موجود — تحقق من الرقم أو من الأرشيف</div>
        <button onClick={onBack} className="px-4 py-2 bg-zinc-800 text-zinc-100 rounded-md text-xs font-bold">
          رجوع
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between bg-[#f8f8f6] p-4 rounded-lg border border-zinc-200 shadow-sm">
        <button
          onClick={onBack}
          className="px-4 py-2 bg-[#efefec] hover:bg-zinc-200 text-zinc-800 rounded-lg text-xs font-bold transition-all"
        >
          ← رجوع للوراء
        </button>
        <div className="flex items-center gap-2">
          <span className="font-mono text-base font-semibold text-zinc-800 bg-zinc-100 px-3 py-1 rounded-md">
            {order.waybill}
          </span>
          <span className="bg-[#efefec] text-zinc-800 font-bold text-xs px-3 py-1 rounded-md">
            الحالة: {order.status}
          </span>
          {order.subStatus && (
            <span className="bg-[#efefec] text-zinc-800 font-bold text-xs px-3 py-1 rounded-md">
              النوع: {order.subStatus}
            </span>
          )}
          {(order.supplyId || order.settlementId) && (
            <span className="bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold text-xs px-3 py-1 rounded-md">
              {order.supplyId ? 'مورَّدة للشركة' : 'متقفلة ماليا'}
            </span>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
        <div className="bg-[#f8f8f6] p-5 rounded-lg border border-zinc-200 shadow-sm space-y-2">
          <strong className="block text-sm text-zinc-900 border-b border-zinc-200 pb-1">
            العميل والتوصيل
          </strong>
          <div>
            <strong>الاسم:</strong> {order.customerName}
          </div>
          <div>
            <strong>الهاتف:</strong> <span className="font-mono font-bold">{order.phone}</span>
          </div>
          <div>
            <strong>العنوان:</strong> {order.address} ({order.zone})
          </div>
          <div>
            <strong>خط السير:</strong> <span className="font-bold text-blue-800">{order.zone || '-'}</span>
          </div>
        </div>

        <div className="bg-[#f8f8f6] p-5 rounded-lg border border-zinc-200 shadow-sm space-y-2">
          <strong className="block text-sm text-zinc-900 border-b border-zinc-200 pb-1">
            الشركة والراسل
          </strong>
          <div>
            <strong>الشركة:</strong>{' '}
            <span className="font-bold text-blue-800">{order.companyName || 'غير محددة'}</span>
          </div>
          {order.merchantCode && (
            <div>
              <strong>كود التاجر الفرعي:</strong>{' '}
              <span className="font-mono font-bold text-purple-700">{order.merchantCode}</span>
            </div>
          )}
          <div>
            <strong>الراسل:</strong> {order.senderName}
          </div>
          <div>
            <strong>النوع:</strong> {order.packageType}
          </div>
          <div>
            <strong>المعاينة:</strong> {order.allowOpen ? 'مسموح الفتح' : 'ممنوع الفتح'}
          </div>
        </div>

        <div className="bg-[#f8f8f6] p-5 rounded-lg border border-zinc-200 shadow-sm space-y-2">
          <strong className="block text-sm text-zinc-900 border-b border-zinc-200 pb-1">
            الماليات والمندوب
          </strong>
          <div>
            <strong>السعر الأساسي:</strong>{' '}
            <span className="font-mono font-semibold text-zinc-900">{order.codAmount}</span>
          </div>
          <div>
            <strong>المحصّل:</strong>{' '}
            <span className="font-mono font-semibold text-zinc-900">
              {order.status === 'OK'
                ? (order.collectedAmount ?? order.codAmount)
                : order.status === 'POSTPONED'
                  ? 'لم يتم التحصيل بعد'
                  : '-'}
            </span>
          </div>
          <div>
            <strong>المندوب:</strong> {order.courierName || 'غير موزع'}
          </div>
          {(order.deliveredByCourierName || order.deliveredAt) && (
            <div>
              <strong>المسلِّم الفعلي:</strong> {order.deliveredByCourierName || order.courierName || '-'}
              {order.deliveredAt && <span className="font-mono"> — {formatDisplayDateTime(order.deliveredAt)}</span>}
            </div>
          )}
          {order.previousStatus && (
            <div>
              <strong>الحالة السابقة:</strong> {order.previousStatus}
            </div>
          )}
          {order.holdReason && (
            <div>
              <strong>سبب الإيقاف/الإلغاء:</strong> {order.holdReason}
            </div>
          )}
          {order.postponedUntil && (
            <div>
              <strong>مؤجل حتى:</strong> {order.postponedUntil}
            </div>
          )}
          {(order.returnedAt || order.returnedBy) && (
            <div>
              <strong>الإرجاع:</strong> {order.returnedAt ? formatDisplayDateTime(order.returnedAt) : ''}
              {order.returnedBy ? ` — بواسطة ${order.returnedBy}` : ''}
            </div>
          )}
          {finance && (
            <div className="pt-1 border-t border-zinc-200 space-y-1">
              <div>
                <strong>المحصل الفعلي:</strong>{' '}
                <span className="font-mono font-bold text-blue-800">{finance.collected} ج.م</span>
                <span className="text-zinc-400"> (النتيجة: {finance.outcome})</span>
              </div>
              <div>
                <strong>استحقاق الشركة:</strong>{' '}
                <span className="font-mono font-bold text-indigo-700">{finance.companyCommission} ج.م</span>
              </div>
              <div>
                <strong>مستحق المندوب:</strong>{' '}
                <span className="font-mono font-bold text-amber-700">{finance.courierCommission} ج.م</span>
              </div>
            </div>
          )}
          {order.supplyId && (
            <div>
              <strong>مرجع التوريد:</strong> <span className="font-mono">{order.supplyId}</span>
            </div>
          )}
          {order.settlementId && (
            <div>
              <strong>مرجع التسوية:</strong> <span className="font-mono">{order.settlementId}</span>
            </div>
          )}
          {order.sheetNumber && (
            <div>
              <strong>الشيت:</strong> رقم {order.sheetNumber}
            </div>
          )}
          {order.partialDetails && (
            <div className="text-zinc-600">
              <strong>تفاصيل الإرجاع:</strong> {order.partialDetails}
            </div>
          )}
          {order.notes && (
            <div className="pt-1 border-t border-zinc-200 text-zinc-800 whitespace-pre-wrap">
              <strong>الملاحظات:</strong> {order.notes}
            </div>
          )}
        </div>
      </div>

      {(onLookupBill || onCreateExchange) && (
        <div className="bg-amber-50/60 p-6 rounded-lg border-2 border-amber-300 shadow-sm space-y-3 text-xs">
          <h3 className="text-sm font-semibold text-amber-950 border-b border-amber-200 pb-2">
            بند إرجاع الاستبدال (r) — بضاعة تعود للشركة، ليس تحصيلا ثانيا ولا عمولة ثانية
          </h3>
          {exFeedback && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold">{exFeedback}</div>
          )}
          {!exchange ? (
            <>
              <div className="text-amber-900 font-bold">
                لا يوجد بند إرجاع مسجل لهذا الأوردر
                {lookupFailed && onLookupBill && <span className="text-zinc-500"> (تعذّر التحقق من السيرفر)</span>}
              </div>
              {order.status === 'OK' && onCreateExchange && (
                <>
                  {!exFormOpen ? (
                    <button type="button" onClick={() => { setExFormOpen(true); setExReturnAmount(String(defaultReturn)); }} className="px-5 py-2 bg-amber-700 hover:bg-amber-800 text-white rounded-md font-bold">
                      تسجيل بند إرجاع ({order.waybill}r)
                    </button>
                  ) : (
                    <div className="bg-white p-4 rounded-lg border border-amber-300 flex flex-wrap items-end gap-3 font-bold">
                      <div>
                        <span className="block mb-1 text-zinc-600">نوع البند (دلالتان منفصلتان):</span>
                        <select
                          value={exKind}
                          onChange={e => {
                            const k = e.target.value as ExchangeReturnKind;
                            setExKind(k);
                            setExReturnAmount(String(k === 'PARTIAL_REMAINDER' ? defaultReturn : (order.codAmount || 0)));
                          }}
                          className="border border-zinc-300 rounded-md px-3 py-2 bg-white"
                        >
                          <option value="PARTIAL_REMAINDER">باقي جزئي — محصل + باقي = الأصلي ({order.codAmount} ج.م)</option>
                          <option value="EXCHANGE_ITEM">بند استبدال — قيمة بضاعة مستقلة عن النقد</option>
                        </select>
                      </div>
                      <div>
                        <span className="block mb-1 text-zinc-600">المحصل من العميل:</span>
                        <span className="font-mono">{order.collectedAmount ?? order.codAmount} ج.م (من الأوردر)</span>
                      </div>
                      <div>
                        <span className="block mb-1 text-zinc-600">{exKind === 'PARTIAL_REMAINDER' ? 'الباقي غير المسلَّم:' : 'قيمة البضاعة العائدة:'}</span>
                        <input type="number" min="0" step="any" value={exReturnAmount} onChange={e => setExReturnAmount(e.target.value)} placeholder={String(exKind === 'PARTIAL_REMAINDER' ? defaultReturn : (order.codAmount || 0))} className="border border-zinc-300 rounded-md px-3 py-2 bg-white font-mono w-40" />
                      </div>
                      {exKind === 'EXCHANGE_ITEM' && (
                        <div>
                          <span className="block mb-1 text-zinc-600">سعر البديل (إن اختلف عن الأصلي):</span>
                          <input type="number" min="0" step="any" value={exReplacement} onChange={e => setExReplacement(e.target.value)} placeholder="بلا = نفس السعر" className="border border-zinc-300 rounded-md px-3 py-2 bg-white font-mono w-40" />
                        </div>
                      )}
                      <div>
                        <span className="block mb-1 text-zinc-600">ملاحظات:</span>
                        <input type="text" value={exNotes} onChange={e => setExNotes(e.target.value)} className="border border-zinc-300 rounded-md px-3 py-2 bg-white w-44" />
                      </div>
                      <button type="button" onClick={() => void handleCreateExchange()} disabled={exWorking} className="px-6 py-2 bg-amber-700 hover:bg-amber-800 text-white rounded-md disabled:opacity-50">
                        {exWorking ? 'جاري التسجيل...' : 'تأكيد التسجيل'}
                      </button>
                      <button type="button" onClick={() => setExFormOpen(false)} className="px-4 py-2 bg-zinc-100 rounded-md">إلغاء</button>
                      <div className="w-full text-[11px] text-zinc-500">
                        {exKind === 'PARTIAL_REMAINDER'
                          ? `الباقي الجزئي: يجب أن يساوي المحصل + الباقي قيمة الأصلي (${order.codAmount} ج.م) — لا مضاعفة للقيم.`
                          : 'بند الاستبدال: قيمة البضاعة مستقلة عن النقد المحصل فعلا — لا تُطبَّق معادلة التقسيم، ولا ينشأ تحصيل أو عمولة ثانية.'}
                      </div>
                    </div>
                  )}
                </>
              )}
              {order.status !== 'OK' && (
                <div className="text-zinc-500">تسجيل بند الإرجاع متاح للأوردرات المسلَّمة (OK) فقط.</div>
              )}
            </>
          ) : (
            <div className="space-y-2 font-bold">
              <div className="flex flex-wrap gap-x-5">
                <span className="font-mono text-base text-amber-950">{String(exchange.rBillNumber)}</span>
                <span className="px-2 py-0.5 rounded text-[10px] bg-amber-200 text-amber-900">
                  {String(exchange.kind) === 'EXCHANGE_ITEM' ? 'بند استبدال' : 'باقي جزئي'}
                </span>
                <span className={`px-2 py-0.5 rounded text-[10px] ${String(exchange.status) === 'Pending' ? 'bg-amber-200 text-amber-900' : String(exchange.status) === 'Returned' ? 'bg-emerald-100 text-emerald-800' : 'bg-zinc-200 text-zinc-600'}`}>
                  {String(exchange.status) === 'Pending' ? 'معلق — بانتظار عودة البضاعة' : String(exchange.status) === 'Returned' ? 'مكتمل — عادت البضاعة' : 'ملغي'}
                </span>
              </div>
              <div className="font-mono text-zinc-700">
                الأصلي: {Number(exchange.originalAmount) || 0} — المحصل: {Number(exchange.cashCollected) || 0} — الإرجاع: {Number(exchange.returnAmount) || 0} ج.م
                {exchange.replacementPrice != null && <span> — سعر استبدال صريح: {Number(exchange.replacementPrice)} ج.م</span>}
              </div>
              <div className="text-zinc-800">
                المبلغ المتبقي إرجاعه: {String(exchange.status) === 'Pending' ? `${Number(exchange.returnAmount) || 0} ج.م` : String(exchange.status) === 'Returned' ? '0 (مكتمل)' : '— (ملغي)'}
              </div>
              {String(exchange.status) === 'Pending' && onResolveExchange && (
                <div className="flex gap-2">
                  <button type="button" onClick={() => void handleResolveExchange('Returned')} disabled={exWorking} className="px-5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-md disabled:opacity-50">تأكيد عودة البضاعة</button>
                  <button type="button" onClick={() => void handleResolveExchange('Cancelled')} disabled={exWorking} className="px-5 py-2 bg-white border border-zinc-300 rounded-md disabled:opacity-50">إلغاء البند</button>
                </div>
              )}
              <div className="text-[11px] text-zinc-500">هذا البند لا يدخل أي إقفال أو توريد أو عمولة — تتبع بضاعة فقط.</div>
            </div>
          )}
        </div>
      )}

      <div className="bg-[#f8f8f6] p-6 rounded-lg border border-zinc-200 shadow-sm space-y-4 text-xs">
        <h3 className="text-sm font-semibold text-zinc-900 border-b pb-2">
          تاريخ الأوردر ورحلته (Audit Trail / مسار الحركات):
        </h3>

        {!hasRecordedTimeline && (
          <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold">
            لا توجد أحداث مسجلة لهذا الأوردر — أدناه بيانات الحالة الحالية فقط (ليست سجلا تاريخيا).
          </div>
        )}

        <div className="border-r-2 border-zinc-200 pr-4 mr-2 space-y-3">
          {timeline.map((item, idx) => (
            <div key={idx} className="bg-[#fbfbfa] p-3.5 rounded-lg border border-zinc-200 space-y-1">
              <div className="flex justify-between items-center">
                <strong className="text-zinc-900 font-bold">{item.title}</strong>
                <span className="font-mono text-zinc-500 text-[11px]">
                  {formatDisplayDateTime(item.time)}
                </span>
              </div>
              <div className="text-zinc-600">
                بواسطة: <strong className="text-blue-900">{item.user}</strong>
                {item.notes && <span className="mr-2 text-zinc-500">({item.notes})</span>}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
