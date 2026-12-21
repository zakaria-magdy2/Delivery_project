import React, { useState, useEffect, useMemo, useCallback } from 'react';
import type { CompanyItem } from '../../types';
import type {
  SupplyEligibleResult,
  SupplyCreateResult,
} from '../../services/serverCompanySupplies';
import type { FinanceLedger } from '../../services/serverFinanceLedger';
import { getCairoTodayDateStr } from '../../utils/dateUtils';
import { playBeep } from '../../services/soundService';

interface CompanySupplyTabProps {
  companies: CompanyItem[];
  onEligibleSupplyOrders: (input: { companyId?: string; companyName?: string }) => Promise<SupplyEligibleResult>;
  onCreateSupply: (input: {
    orderIds: string[];
    amountReceived?: number;
    discrepancyReason?: string;
    notes?: string;
    closureId?: string;
  }) => Promise<SupplyCreateResult>;
  onVoidSupply: (id: string, reason: string) => Promise<Record<string, unknown>>;
  onListOpenClosures?: (companyId: string) => Promise<Array<Record<string, unknown>>>;
  onFinanceLedger: (filter?: {
    companyId?: string;
    companyName?: string;
    from?: string;
    to?: string;
  }) => Promise<FinanceLedger>;
  onViewDetails: (orderId: string) => void;
}

const fmt = (n: number | unknown): string => `${Number(n) || 0} ج.م`;

const PAYMENT_LABEL: Record<string, { text: string; cls: string }> = {
  FULL: { text: 'مدفوع بالكامل', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  SHORT: { text: 'عجز', cls: 'bg-rose-50 text-rose-800 border-rose-200' },
  OVER: { text: 'زيادة', cls: 'bg-sky-50 text-sky-800 border-sky-200' },
};

export const CompanySupplyTab: React.FC<CompanySupplyTabProps> = ({
  companies,
  onEligibleSupplyOrders,
  onCreateSupply,
  onVoidSupply,
  onListOpenClosures,
  onFinanceLedger,
  onViewDetails,
}) => {
  const today = useMemo(() => getCairoTodayDateStr(), []);
  const [companyId, setCompanyId] = useState<string>('');
  const [from, setFrom] = useState<string>(today);
  const [to, setTo] = useState<string>(today);
  const [eligible, setEligible] = useState<SupplyEligibleResult | null>(null);
  const [ledger, setLedger] = useState<FinanceLedger | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [isLoading, setIsLoading] = useState(false);
  const [isSupplying, setIsSupplying] = useState(false);
  const [unsupported, setUnsupported] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [amountStr, setAmountStr] = useState('');
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [openClosures, setOpenClosures] = useState<Array<Record<string, unknown>>>([]);
  const [linkedClosureId, setLinkedClosureId] = useState<string>('');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const load = useCallback(async () => {
    if (!companyId) {
      setEligible(null);
      setLedger(null);
      setChecked(new Set());
      setUnsupported(false);
      setOpenClosures([]);
      setLinkedClosureId('');
      return;
    }
    setIsLoading(true);
    setFeedback(null);
    setUnsupported(false);
    try {
      const [elig, led, closures] = await Promise.all([
        onEligibleSupplyOrders({ companyId }),
        onFinanceLedger({ companyId, from: from || undefined, to: to || undefined }),
        onListOpenClosures ? onListOpenClosures(companyId).catch(() => []) : Promise.resolve([]),
      ]);
      setEligible(elig);
      setLedger(led);
      setOpenClosures(closures as Array<Record<string, unknown>>);
      setChecked(new Set());
      setLinkedClosureId('');
      setConfirmOpen(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'خطأ غير معروف';
      // توافق مع السيرفر القديم: ميزة التوريد تتطلب تحديث السيرفر — ليست عطلا
      if (msg.includes('المسار غير موجود') || msg.includes('NOT_FOUND') || msg.includes('404')) {
        setUnsupported(true);
        setEligible(null);
        setLedger(null);
      } else {
        setFeedback({ type: 'error', text: `فشل التحميل: ${msg}` });
        playBeep('error');
      }
    } finally {
      setIsLoading(false);
    }
  }, [companyId, from, to, onEligibleSupplyOrders, onFinanceLedger, onListOpenClosures]);

  useEffect(() => {
    void load();
  }, [load]);

  const groups = useMemo(() => {
    const map = new Map<string, SupplyEligibleResult['orders']>();
    for (const o of eligible?.orders || []) {
      const sn = o.sheetNumber || 'بدون شيت';
      const list = map.get(sn) || [];
      list.push(o);
      map.set(sn, list);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0], 'ar'));
  }, [eligible]);

  const selectedLines = useMemo(
    () => (eligible?.orders || []).filter(o => checked.has(o.id)),
    [eligible, checked]
  );
  const selProceeds = useMemo(
    () => Math.round(selectedLines.reduce((s, l) => s + (Number(l.proceeds) || 0), 0) * 100) / 100,
    [selectedLines]
  );
  const selCommission = useMemo(
    () => Math.round(selectedLines.reduce((s, l) => s + (Number(l.commissionEntitlement) || 0), 0) * 100) / 100,
    [selectedLines]
  );
  const amountNum = amountStr.trim() === '' ? null : Number(amountStr);
  const amountDiffers =
    amountNum !== null && Number.isFinite(amountNum) && Math.abs(amountNum - selProceeds) > 0.004;

  const toggle = (id: string) => {
    setChecked(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSheet = (ids: string[], select: boolean) => {
    setChecked(prev => {
      const next = new Set(prev);
      for (const id of ids) {
        if (select) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  };

  const handleConfirmSupply = async () => {
    if (selectedLines.length === 0) return;
    if (amountNum !== null && (!Number.isFinite(amountNum) || amountNum < 0)) {
      setFeedback({ type: 'error', text: 'المبلغ المستلم يجب أن يكون رقما موجبا أو يُترك فارغا' });
      return;
    }
    if (amountDiffers && !reason.trim()) {
      setFeedback({ type: 'error', text: 'المبلغ يختلف عن مجموع المتحصلات — سبب الاختلاف مطلوب' });
      return;
    }
    if (
      !confirm(
        `تأكيد توريد ${selectedLines.length} أوردر ؟\nالمتحصلات: ${selProceeds} ج.م\nالمستلم: ${amountNum === null ? selProceeds : amountNum} ج.م\nالأوردرات غير المختارة تبقى معلقة.`
      )
    )
      return;
    setIsSupplying(true);
    setFeedback(null);
    try {
      const result = await onCreateSupply({
        orderIds: selectedLines.map(l => l.id),
        amountReceived: amountNum === null ? undefined : amountNum,
        discrepancyReason: amountDiffers ? reason.trim() : undefined,
        notes: notes.trim() || undefined,
        closureId: linkedClosureId || undefined,
      });
      const s = result.supply as Record<string, unknown>;
      playBeep('success');
      setFeedback({
        type: 'success',
        text: `تم التوريد (${String(s.ordersCount)} أوردر — متحصلات ${s.proceedsTotal} — مستلم ${s.amountReceived} — ${String(s.paymentState)})`,
      });
      setAmountStr('');
      setReason('');
      setNotes('');
      await load();
    } catch (err) {
      playBeep('error');
      setFeedback({ type: 'error', text: `فشل التوريد: ${err instanceof Error ? err.message : 'خطأ غير معروف'}` });
    } finally {
      setIsSupplying(false);
    }
  };

  const handleVoid = async (id: string) => {
    const why = prompt('سبب إلغاء التوريد (إلزامي):');
    if (!why || why.trim().length < 2) return;
    try {
      await onVoidSupply(id, why.trim());
      playBeep('success');
      setFeedback({ type: 'success', text: 'تم إلغاء التوريد وأُعيدت الأوردرات للتشغيل' });
      await load();
    } catch (err) {
      playBeep('error');
      setFeedback({ type: 'error', text: `فشل الإلغاء: ${err instanceof Error ? err.message : 'خطأ غير معروف'}` });
    }
  };

  const supplies = useMemo(
    () => (ledger?.entries || []).filter(e => e.kind === 'COMPANY_SUPPLY'),
    [ledger]
  );

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-zinc-900">توريد الشركات</h2>
        <p className="text-xs text-zinc-500 mt-0.5">
          اختر الأوردرات المسلَّمة (OK) من شيتات متعددة وورّدها في عملية واحدة ذرية — CR ليست متحصلات
          (استحقاقاتها في التقفيل والدفتر). الأوردرات غير المختارة تبقى معلقة.
        </p>
      </div>

      {feedback && (
        <div className={`p-3.5 rounded-lg text-xs font-bold border ${feedback.type === 'success' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'}`}>
          {feedback.text}
        </div>
      )}

      <div className="bg-[#f8f8f6] p-4 rounded-lg border border-zinc-200 flex flex-wrap items-end gap-3 text-xs font-bold">
        <div>
          <span className="text-zinc-600 block mb-1">الشركة:</span>
          <select
            value={companyId}
            onChange={e => setCompanyId(e.target.value)}
            className="border border-zinc-300 rounded-md px-3 py-2 bg-white min-w-[220px]"
          >
            <option value="">-- اختر الشركة --</option>
            {companies.map(c => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <span className="text-zinc-600 block mb-1">نشاط الفترة من:</span>
          <input type="date" value={from} onChange={e => setFrom(e.target.value)} className="border border-zinc-300 rounded-md px-2 py-2 bg-white" />
        </div>
        <div>
          <span className="text-zinc-600 block mb-1">إلى:</span>
          <input type="date" value={to} onChange={e => setTo(e.target.value)} className="border border-zinc-300 rounded-md px-2 py-2 bg-white" />
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={!companyId || isLoading}
          className="px-4 py-2 bg-[#efefec] hover:bg-zinc-200 text-zinc-800 rounded-md transition-all disabled:opacity-50"
        >
          {isLoading ? 'جاري التحميل...' : 'تحديث'}
        </button>
      </div>

      {!companyId ? (
        <div className="bg-[#f8f8f6] p-8 rounded-lg border text-center text-zinc-400 text-xs font-bold">
          اختر الشركة لعرض المؤهل للتوريد والدفتر
        </div>
      ) : unsupported ? (
        <div className="bg-sky-50 p-8 rounded-lg border border-sky-200 text-center text-xs font-bold text-sky-900 space-y-2">
          <div>توريد الشركات بتحديد الأوردرات والدفتر المالي متاح بعد تحديث السيرفر.</div>
          <div className="text-sky-700">كشف الفترة (التبويب المجاور) يعمل حاليا بلا قيود.</div>
        </div>
      ) : isLoading && !eligible ? (
        <div className="bg-[#f8f8f6] p-8 rounded-lg border text-center text-zinc-400 text-xs font-bold">
          جاري التحميل...
        </div>
      ) : (
        <>
          {ledger && (
            <div className="space-y-3">
              <div className="text-xs font-bold text-zinc-700">
                الرصيد الحالي (كل الأوقات — لا يتأثر بفلتر الفترة):
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs text-center">
                {[
                  { label: 'متحصلات معلقة الآن', value: fmt(ledger.current.outstandingProceeds), accent: 'text-blue-700' },
                  { label: 'استحقاق عمولات معلق', value: fmt(ledger.current.outstandingCommission), accent: 'text-indigo-700' },
                  { label: 'أوردرات بانتظار التوريد', value: String(ledger.current.awaitingSupplyCount), accent: 'text-zinc-800' },
                  { label: 'معلق نقدي تراكمي (موجب = الشركة مدينة)', value: fmt(ledger.current.cashOutstandingTotal), accent: 'text-rose-700' },
                  { label: 'عمولات مستحقة تراكمية (مرجعية)', value: fmt(ledger.current.commissionAccruedTotal), accent: 'text-purple-700' },
                ].map(c => (
                  <div key={c.label} className="bg-[#f8f8f6] rounded-lg border border-zinc-200 p-3">
                    <div className="text-zinc-500 font-bold">{c.label}</div>
                    <div className={`text-base font-bold mt-1 font-mono ${c.accent}`}>{c.value}</div>
                  </div>
                ))}
              </div>
              <div className="text-xs font-bold text-zinc-700">
                نشاط الفترة {ledger.period.from || '…'} → {ledger.period.to || '…'} (ليس رصيدا):
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs text-center">
                {[
                  { label: 'متحصلات مورَّدة', value: fmt(ledger.period.proceedsSupplied), accent: 'text-blue-700' },
                  { label: 'نقد مستلم', value: fmt(ledger.period.cashReceived), accent: 'text-emerald-700' },
                  { label: 'معلق الفترة', value: fmt(ledger.period.cashOutstanding), accent: 'text-rose-700' },
                  { label: 'تسويات قديمة (صافي تاريخي)', value: fmt(ledger.period.legacySettledNet), accent: 'text-zinc-600' },
                ].map(c => (
                  <div key={c.label} className="bg-white rounded-lg border border-zinc-200 p-3">
                    <div className="text-zinc-500 font-bold">{c.label}</div>
                    <div className={`text-base font-bold mt-1 font-mono ${c.accent}`}>{c.value}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="bg-[#f8f8f6] rounded-lg border border-zinc-200 overflow-hidden">
            <div className="p-4 bg-[#fbfbfa] border-b font-bold text-zinc-700 text-xs flex flex-wrap items-center justify-between gap-3">
              <span>
                المؤهل للتوريد ({eligible?.totals.ordersCount || 0} أوردر — متحصلات {fmt(eligible?.totals.proceedsTotal || 0)} — استحقاق عمولات {fmt(eligible?.totals.commissionAccruedTotal || 0)} (مرجعي))
              </span>
              {selectedLines.length > 0 && (
                <button
                  type="button"
                  onClick={() => setConfirmOpen(!confirmOpen)}
                  className="px-5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-md transition-all"
                >
                  مراجعة وتوريد المحدد ({selectedLines.length})
                </button>
              )}
            </div>
            {(eligible?.orders.length || 0) === 0 ? (
              <div className="p-8 text-center text-zinc-400 text-xs font-bold">لا توجد أوردرات مؤهلة للتوريد لهذه الشركة</div>
            ) : (
              groups.map(([sn, list]) => {
                const ids = list.map(o => o.id);
                const allChecked = ids.every(id => checked.has(id));
                const sub = list.filter(o => checked.has(o.id)).reduce((s, o) => s + (Number(o.proceeds) || 0), 0);
                return (
                  <div key={sn} className="border-b border-zinc-200 last:border-b-0">
                    <div className="px-4 py-2.5 bg-[#efefec] flex items-center gap-3 text-xs font-bold">
                      <input
                        type="checkbox"
                        checked={allChecked}
                        onChange={() => toggleSheet(ids, !allChecked)}
                        className="w-4 h-4 rounded cursor-pointer"
                      />
                      <span>شيت {sn}</span>
                      <span className="text-zinc-500">({list.length} أوردر — المحدد: {fmt(Math.round(sub * 100) / 100)})</span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-right text-xs">
                        <thead className="text-zinc-500">
                          <tr>
                            <th className="p-2 text-center">تحديد</th>
                            <th className="p-2">البوليصة</th>
                            <th className="p-2">العميل</th>
                            <th className="p-2">المندوب</th>
                            <th className="p-2 text-center">النتيجة</th>
                            <th className="p-2 text-center">قيمة الأوردر</th>
                            <th className="p-2 text-center">المحصل (يُورَّد)</th>
                            <th className="p-2 text-center">استحقاق الشركة</th>
                            <th className="p-2 text-center">مستحق المندوب</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-100">
                          {list.map(o => (
                            <tr key={o.id} className={`hover:bg-white ${checked.has(o.id) ? 'bg-emerald-50/50' : ''}`}>
                              <td className="p-2 text-center">
                                <input type="checkbox" checked={checked.has(o.id)} onChange={() => toggle(o.id)} className="w-4 h-4 rounded cursor-pointer" />
                              </td>
                              <td className="p-2 font-mono font-semibold">
                                <button type="button" onClick={() => onViewDetails(o.id)} className="hover:text-blue-600 underline underline-offset-2 decoration-dotted">
                                  {o.waybill}
                                </button>
                              </td>
                              <td className="p-2">{o.customerName}</td>
                              <td className="p-2">{o.attributedCourierName}</td>
                              <td className="p-2 text-center font-bold">{o.outcome}</td>
                              <td className="p-2 text-center font-mono text-zinc-500">{o.codAmount}</td>
                              <td className="p-2 text-center font-mono font-bold text-blue-700">{o.proceeds}</td>
                              <td className="p-2 text-center font-mono text-indigo-700">{o.commissionEntitlement}</td>
                              <td className="p-2 text-center font-mono text-amber-700">{o.courierPayable}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {confirmOpen && selectedLines.length > 0 && (
            <div className="bg-emerald-50/60 p-5 rounded-lg border-2 border-emerald-400 space-y-3 text-xs font-bold">
              <div className="text-sm text-emerald-950">تأكيد التوريد — راجع قبل الاعتماد (السيرفر يعيد الحساب والحسم له)</div>
              <div className="font-mono text-emerald-900">
                الأوردرات: {selectedLines.length} — المتحصلات: {selProceeds} ج.م — استحقاق العمولات (مرجعي): {selCommission} ج.م
              </div>
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <span className="block mb-1 text-emerald-900">المبلغ المستلم فعليا (اتركه فارغا = المتحصلات):</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={amountStr}
                    onChange={e => setAmountStr(e.target.value)}
                    placeholder={String(selProceeds)}
                    className="border border-zinc-300 rounded-md px-3 py-2 bg-white font-mono w-44"
                  />
                </div>
                {amountDiffers && (
                  <div>
                    <span className="block mb-1 text-rose-800">سبب الاختلاف (إلزامي — الفرق لا يُخفى):</span>
                    <input
                      type="text"
                      value={reason}
                      onChange={e => setReason(e.target.value)}
                      placeholder="سبب الفرق..."
                      className="border border-rose-300 rounded-md px-3 py-2 bg-white w-64"
                    />
                  </div>
                )}
                <div>
                  <span className="block mb-1 text-emerald-900">ملاحظات:</span>
                  <input
                    type="text"
                    value={notes}
                    onChange={e => setNotes(e.target.value)}
                    placeholder="اختياري..."
                    className="border border-zinc-300 rounded-md px-3 py-2 bg-white w-56"
                  />
                </div>
                {openClosures.length > 0 && (
                  <div>
                    <span className="block mb-1 text-emerald-900">ربط بإقفال ساري (اختياري — كل المختار يجب أن يكون أعضاء فيه):</span>
                    <select
                      value={linkedClosureId}
                      onChange={e => setLinkedClosureId(e.target.value)}
                      className="border border-zinc-300 rounded-md px-3 py-2 bg-white min-w-[220px]"
                    >
                      <option value="">— بدون ربط —</option>
                      {openClosures.map(c => (
                        <option key={String(c.id)} value={String(c.id)}>
                          {String(c.periodFrom).slice(0, 10)} → {String(c.periodTo).slice(0, 10)} — صافي {Number(c.companyNet) || 0} ج.م
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
              {amountDiffers && (
                <div className="text-rose-800">
                  الفرق: {Math.round(((amountNum || 0) - selProceeds) * 100) / 100} ج.م — سيُسجَّل بندا مستقلا والرصيد المعلق يبقى ظاهرا
                </div>
              )}
              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => void handleConfirmSupply()}
                  disabled={isSupplying}
                  className="px-6 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-md transition-all disabled:opacity-50"
                >
                  {isSupplying ? 'جاري التوريد...' : 'تأكيد التوريد'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmOpen(false)}
                  className="px-5 py-2.5 bg-white border border-zinc-300 rounded-md"
                >
                  إلغاء
                </button>
              </div>
            </div>
          )}

          {supplies.length > 0 && (
            <div className="bg-[#f8f8f6] rounded-lg border border-zinc-200 overflow-hidden text-xs">
              <div className="p-4 bg-[#fbfbfa] border-b font-bold text-zinc-700">سجل التوريدات (الفترة المختارة)</div>
              <div className="overflow-x-auto">
                <table className="w-full text-right">
                  <thead className="bg-[#efefec] text-zinc-700 font-bold">
                    <tr>
                      <th className="p-3">التاريخ</th>
                      <th className="p-3 text-center">الأوردرات</th>
                      <th className="p-3 text-center">المتحصلات</th>
                      <th className="p-3 text-center">المستلم</th>
                      <th className="p-3 text-center">الفرق</th>
                      <th className="p-3 text-center">الدفع</th>
                      <th className="p-3 text-center">الحالة</th>
                      <th className="p-3 text-center">إجراء</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200">
                    {supplies.map(s => {
                      const d = s.detail as Record<string, unknown>;
                      const pay = PAYMENT_LABEL[String(d.paymentState)] || PAYMENT_LABEL.FULL;
                      return (
                        <tr key={s.id} className="hover:bg-[#fbfbfa]">
                          <td className="p-3 font-mono">{String(s.date).slice(0, 10)}</td>
                          <td className="p-3 text-center font-mono">{String(d.ordersCount)}</td>
                          <td className="p-3 text-center font-mono font-bold text-blue-700">{fmt(d.proceedsTotal)}</td>
                          <td className="p-3 text-center font-mono font-bold">{fmt(d.amountReceived)}</td>
                          <td className="p-3 text-center font-mono font-bold text-rose-700">{fmt(d.difference)}</td>
                          <td className="p-3 text-center">
                            <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${pay.cls}`}>{pay.text}</span>
                            {d.discrepancyReason ? <span className="block text-[10px] text-zinc-500 mt-1">{String(d.discrepancyReason)}</span> : null}
                          </td>
                          <td className="p-3 text-center font-bold">{s.status === 'Void' ? 'ملغي' : 'ساري'}</td>
                          <td className="p-3 text-center">
                            {s.status !== 'Void' && (
                              <button type="button" onClick={() => void handleVoid(s.id)} className="text-rose-700 underline underline-offset-2">
                                إلغاء
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
