import React, { useState, useEffect, useMemo, useCallback } from 'react';
import type { CompanyItem } from '../../types';
import type {
  ClosureEligibleResult,
  ClosureCreateResult,
  ClosureStatementView,
  PaymentCreateResult,
} from '../../services/serverCompanyClosures';
import { getCairoTodayDateStr } from '../../utils/dateUtils';
import { playBeep } from '../../services/soundService';

// NOTE: closure account types come from the hook (server account endpoint shape)
export interface ClosureAccountView {
  closures: Array<Record<string, unknown>>;
  totals: {
    openCount: number;
    voidCount: number;
    owedToCompany: number;
    owedByCompany: number;
    paidToCompany: number;
    receivedFromCompany: number;
    suppliedViaOrders: number;
    remainingToCompany: number;
    remainingFromCompany: number;
    commissionTotal: number;
    courierTotal: number;
    officeNetTotal: number;
  };
}

interface CompanyClosureTabProps {
  companies: CompanyItem[];
  onEligibleClosureOrders: (input: { companyId?: string; companyName?: string; from?: string; to?: string }) => Promise<ClosureEligibleResult>;
  onCreateClosure: (input: { orderIds: string[]; from?: string; to?: string; notes?: string }) => Promise<ClosureCreateResult>;
  onVoidClosure: (id: string, reason: string) => Promise<Record<string, unknown>>;
  onCreatePayment: (input: {
    closureId: string;
    direction: 'TO_COMPANY' | 'FROM_COMPANY';
    amount: number;
    paidAt?: string;
    reference?: string;
    idempotencyKey?: string;
    notes?: string;
  }) => Promise<PaymentCreateResult>;
  onVoidPayment: (id: string, reason: string) => Promise<{ payment: Record<string, unknown>; balance: unknown }>;
  onClosureAccount: (filter: { companyId?: string; companyName?: string }) => Promise<ClosureAccountView>;
  onClosureStatement: (filter: { companyId?: string; companyName?: string }) => Promise<ClosureStatementView>;
  onViewDetails: (orderId: string) => void;
}

const fmt = (n: number | unknown): string => `${Number(n) || 0} ج.م`;

function netLabel(net: number): { text: string; cls: string } {
  if (net > 0) return { text: 'مستحق للشركة (المكتب مدين)', cls: 'text-blue-700' };
  if (net < 0) return { text: 'مستحق على الشركة (الشركة مدينة للمكتب)', cls: 'text-rose-700' };
  return { text: 'متعادل', cls: 'text-zinc-500' };
}

export const CompanyClosureTab: React.FC<CompanyClosureTabProps> = ({
  companies,
  onEligibleClosureOrders,
  onCreateClosure,
  onVoidClosure,
  onCreatePayment,
  onVoidPayment,
  onClosureAccount,
  onClosureStatement,
  onViewDetails,
}) => {
  const today = useMemo(() => getCairoTodayDateStr(), []);
  const [companyId, setCompanyId] = useState<string>('');
  const [from, setFrom] = useState<string>(today);
  const [to, setTo] = useState<string>(today);
  const [eligible, setEligible] = useState<ClosureEligibleResult | null>(null);
  const [account, setAccount] = useState<ClosureAccountView | null>(null);
  const [statement, setStatement] = useState<ClosureStatementView | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [isLoading, setIsLoading] = useState(false);
  const [isWorking, setIsWorking] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [notes, setNotes] = useState('');
  const [payFor, setPayFor] = useState<string | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payDirection, setPayDirection] = useState<'TO_COMPANY' | 'FROM_COMPANY'>('TO_COMPANY');
  const [payReference, setPayReference] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const load = useCallback(async () => {
    if (!companyId) {
      setEligible(null);
      setAccount(null);
      setStatement(null);
      setChecked(new Set());
      return;
    }
    setIsLoading(true);
    setFeedback(null);
    try {
      const [elig, acc, stmt] = await Promise.all([
        onEligibleClosureOrders({ companyId, from: from || undefined, to: to || undefined }),
        onClosureAccount({ companyId }),
        onClosureStatement({ companyId }),
      ]);
      setEligible(elig);
      setAccount(acc);
      setStatement(stmt);
      setChecked(new Set());
      setConfirmOpen(false);
      setPayFor(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'خطأ غير معروف';
      if (msg.includes('المسار غير موجود') || msg.includes('NOT_FOUND') || msg.includes('404')) {
        setEligible(null);
        setAccount(null);
        setStatement(null);
        setFeedback({ type: 'error', text: 'إقفال الشركات يتطلب تحديث السيرفر — كشف الفترة يعمل حاليا بلا قيود.' });
      } else {
        setFeedback({ type: 'error', text: `فشل التحميل: ${msg}` });
      }
      playBeep('error');
    } finally {
      setIsLoading(false);
    }
  }, [companyId, from, to, onEligibleClosureOrders, onClosureAccount, onClosureStatement]);

  useEffect(() => {
    void load();
  }, [load]);

  const groups = useMemo(() => {
    const map = new Map<string, ClosureEligibleResult['orders']>();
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
  const selNet = useMemo(
    () => Math.round(selectedLines.reduce((s, l) => s + ((Number(l.proceeds) || 0) - (Number(l.commissionEntitlement) || 0)), 0) * 100) / 100,
    [selectedLines]
  );

  const toggle = (id: string) => {
    setChecked(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleCreate = async () => {
    if (selectedLines.length === 0) return;
    setIsWorking(true);
    setFeedback(null);
    try {
      const result = await onCreateClosure({
        orderIds: selectedLines.map(l => l.id),
        from: from || undefined,
        to: to || undefined,
        notes: notes.trim() || undefined,
      });
      const c = result.closure as Record<string, unknown>;
      playBeep('success');
      setFeedback({ type: 'success', text: `تم الإقفال (${String(c.ordersCount)} أوردر — صافي ${c.companyNet} ج.م) — لا تغيير في الحالات ولا توريد` });
      setNotes('');
      await load();
    } catch (err) {
      playBeep('error');
      setFeedback({ type: 'error', text: `فشل الإقفال: ${err instanceof Error ? err.message : 'خطأ غير معروف'}` });
    } finally {
      setIsWorking(false);
    }
  };

  const openPay = (closureId: string, remaining: number) => {
    setPayFor(closureId);
    setPayDirection(remaining >= 0 ? 'TO_COMPANY' : 'FROM_COMPANY');
    setPayAmount('');
    setPayReference('');
  };

  const handlePay = async (closureId: string) => {
    const amount = Number(payAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setFeedback({ type: 'error', text: 'مبلغ الدفعة يجب أن يكون رقما موجبا' });
      return;
    }
    setIsWorking(true);
    setFeedback(null);
    try {
      const result = await onCreatePayment({
        closureId,
        direction: payDirection,
        amount,
        reference: payReference.trim() || undefined,
        idempotencyKey: `pay-${Date.now()}`,
      });
      const b = result.balance as { remaining: number };
      playBeep('success');
      setFeedback({ type: 'success', text: `تم تسجيل الدفعة (${amount} ج.م) — المتبقي ${b.remaining} ج.م` });
      setPayFor(null);
      await load();
    } catch (err) {
      playBeep('error');
      setFeedback({ type: 'error', text: `فشل الدفعة: ${err instanceof Error ? err.message : 'خطأ غير معروف'}` });
    } finally {
      setIsWorking(false);
    }
  };

  const handleVoidClosure = async (id: string) => {
    const why = prompt('سبب إبطال الإقفال (إلزامي):');
    if (!why || why.trim().length < 2) return;
    try {
      await onVoidClosure(id, why.trim());
      playBeep('success');
      setFeedback({ type: 'success', text: 'تم إبطال الإقفال وأُخرجت أوردراته (الحالات لم تتغير)' });
      await load();
    } catch (err) {
      playBeep('error');
      setFeedback({ type: 'error', text: `فشل الإبطال: ${err instanceof Error ? err.message : 'خطأ غير معروف'}` });
    }
  };

  const handleVoidPayment = async (id: string) => {
    const why = prompt('سبب إبطال الدفعة (إلزامي):');
    if (!why || why.trim().length < 2) return;
    try {
      await onVoidPayment(id, why.trim());
      playBeep('success');
      setFeedback({ type: 'success', text: 'تم إبطال الدفعة وأُخرجت من الأرصدة' });
      await load();
    } catch (err) {
      playBeep('error');
      setFeedback({ type: 'error', text: `فشل الإبطال: ${err instanceof Error ? err.message : 'خطأ غير معروف'}` });
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-zinc-900">إقفال الشركات والتوريدات</h2>
        <p className="text-xs text-zinc-500 mt-0.5">
          الإقفال لقطة مالية ثابتة لا تغيّر الحالات ولا تورّد — المدفوعات حركات نقدية باتجاه صريح،
          والمتحصلات المسلَّمة فعليا تُسجَّل بتوريد مرتبط (اختياري صريح).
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
          <select value={companyId} onChange={e => setCompanyId(e.target.value)} className="border border-zinc-300 rounded-md px-3 py-2 bg-white min-w-[220px]">
            <option value="">-- اختر الشركة --</option>
            {companies.map(c => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </div>
        <div>
          <span className="text-zinc-600 block mb-1">الفترة من (بتاريخ التسليم):</span>
          <input type="date" value={from} onChange={e => setFrom(e.target.value)} className="border border-zinc-300 rounded-md px-2 py-2 bg-white" />
        </div>
        <div>
          <span className="text-zinc-600 block mb-1">إلى:</span>
          <input type="date" value={to} onChange={e => setTo(e.target.value)} className="border border-zinc-300 rounded-md px-2 py-2 bg-white" />
        </div>
        <button type="button" onClick={() => void load()} disabled={!companyId || isLoading} className="px-4 py-2 bg-[#efefec] hover:bg-zinc-200 text-zinc-800 rounded-md transition-all disabled:opacity-50">
          {isLoading ? 'جاري التحميل...' : 'تحديث'}
        </button>
        <button type="button" onClick={() => { setFrom(''); setTo(''); }} disabled={!companyId} title="عرض كل المستحق المعلق بلا قيد تاريخ" className="px-4 py-2 bg-white border border-zinc-300 hover:bg-zinc-100 text-zinc-800 rounded-md transition-all disabled:opacity-50">
          كل المستحق (بلا تاريخ)
        </button>
        <button type="button" onClick={() => { setFrom(today); setTo(today); }} disabled={!companyId} title="مستحق اليوم فقط (بتاريخ التسليم)" className="px-4 py-2 bg-white border border-zinc-300 hover:bg-zinc-100 text-zinc-800 rounded-md transition-all disabled:opacity-50">
          مستحق اليوم
        </button>
      </div>

      {!companyId ? (
        <div className="bg-[#f8f8f6] p-8 rounded-lg border text-center text-zinc-400 text-xs font-bold">
          اختر الشركة لعرض المؤهل للإقفال وحسابها
        </div>
      ) : isLoading && !eligible && !account ? (
        <div className="bg-[#f8f8f6] p-8 rounded-lg border text-center text-zinc-400 text-xs font-bold">جاري التحميل...</div>
      ) : (
        <>
          {account && (
            <div className="space-y-3">
              <div className="text-xs font-bold text-zinc-700">حساب الشركة (الإقفالات السارية فقط للأرصدة):</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs text-center">
                {[
                  { label: 'مستحق للشركة (المكتب مدين)', value: fmt(account.totals.owedToCompany), accent: 'text-blue-700' },
                  { label: 'مستحق على الشركة (مدينة للمكتب)', value: fmt(account.totals.owedByCompany), accent: 'text-rose-700' },
                  { label: 'مدفوع نقدا للشركة', value: fmt(account.totals.paidToCompany), accent: 'text-emerald-700' },
                  { label: 'مستلم نقدا من الشركة', value: fmt(account.totals.receivedFromCompany), accent: 'text-emerald-700' },
                  { label: 'مورَّد متحصلات (مرتبط، إعلامي)', value: fmt(account.totals.suppliedViaOrders), accent: 'text-indigo-700' },
                  { label: 'المتبقي للشركة', value: fmt(account.totals.remainingToCompany), accent: 'text-blue-700' },
                  { label: 'المتبقي على الشركة', value: fmt(account.totals.remainingFromCompany), accent: 'text-rose-700' },
                  { label: 'استحقاق المكتب (عمولة الشركة)', value: fmt(account.totals.commissionTotal), accent: 'text-indigo-700' },
                  { label: 'مستحق المناديب (مصروف المكتب)', value: fmt(account.totals.courierTotal), accent: 'text-amber-700' },
                  { label: 'صافي عمولة المكتب بعد المناديب', value: fmt(account.totals.officeNetTotal), accent: 'text-purple-700' },
                  { label: `إقفالات سارية/ملغاة`, value: `${account.totals.openCount}/${account.totals.voidCount}`, accent: 'text-zinc-800' },
                ].map(c => (
                  <div key={c.label} className="bg-[#f8f8f6] rounded-lg border border-zinc-200 p-3">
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
                المؤهل للإقفال ({eligible?.totals.ordersCount || 0} — متحصلات {fmt(eligible?.totals.proceedsTotal || 0)} — صافي {fmt(eligible?.totals.companyNet || 0)})
              </span>
              {selectedLines.length > 0 && (
                <button type="button" onClick={() => setConfirmOpen(!confirmOpen)} className="px-5 py-2 bg-indigo-700 hover:bg-indigo-800 text-white rounded-md transition-all">
                  مراجعة وإقفال المحدد ({selectedLines.length})
                </button>
              )}
            </div>
            {(eligible?.orders.length || 0) === 0 ? (
              <div className="p-8 text-center text-zinc-400 text-xs font-bold">لا توجد أوردرات مؤهلة للإقفال (OK/CR غير مورَّدة ولا مقفلة)</div>
            ) : (
              (eligible?.sheetGroups?.length ? eligible.sheetGroups : groups.map(([sn, list]) => ({ sheetNumber: sn, ordersCount: list.length, proceedsTotal: 0, commissionTotal: 0, companyNet: 0 }))).map(g => {
                const list = groups.find(([sn]) => sn === g.sheetNumber)?.[1] || [];
                return (
                <div key={g.sheetNumber} className="border-b border-zinc-200 last:border-b-0">
                  <div className="px-4 py-2.5 bg-[#efefec] text-xs font-bold flex flex-wrap gap-x-4">
                    <span>شيت {g.sheetNumber} ({g.ordersCount})</span>
                    <span className="text-blue-700">متحصلات {fmt(g.proceedsTotal)}</span>
                    <span className="text-indigo-700">استحقاق {fmt(g.commissionTotal)}</span>
                    <span className="text-zinc-800">صافي {fmt(g.companyNet)}</span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-right text-xs">
                      <thead className="text-zinc-500">
                        <tr>
                          <th className="p-2 text-center">تحديد</th>
                          <th className="p-2">البوليصة</th>
                          <th className="p-2 text-center">النتيجة</th>
                          <th className="p-2 text-center">المتحصلات</th>
                          <th className="p-2 text-center">استحقاق الشركة</th>
                          <th className="p-2 text-center">التسليم</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100">
                        {list.map(o => (
                          <tr key={o.id} className={`hover:bg-white ${checked.has(o.id) ? 'bg-indigo-50/50' : ''}`}>
                            <td className="p-2 text-center">
                              <input type="checkbox" checked={checked.has(o.id)} onChange={() => toggle(o.id)} className="w-4 h-4 rounded cursor-pointer" />
                            </td>
                            <td className="p-2 font-mono font-semibold">
                              <button type="button" onClick={() => onViewDetails(o.id)} className="hover:text-blue-600 underline underline-offset-2 decoration-dotted">
                                {o.waybill}
                              </button>
                              {o.needsReview && <span className="block text-[10px] text-amber-700 font-bold">مراجعة</span>}
                            </td>
                            <td className="p-2 text-center font-bold">{o.outcome}</td>
                            <td className="p-2 text-center font-mono font-bold text-blue-700">{o.proceeds}</td>
                            <td className="p-2 text-center font-mono text-indigo-700">{o.commissionEntitlement}</td>
                            <td className="p-2 text-center font-mono text-zinc-500">{o.deliveredAt ? String(o.deliveredAt).slice(0, 10) : '—'}</td>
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

          {(eligible?.excluded?.length || 0) > 0 && (
            <div className="bg-[#f8f8f6] rounded-lg border border-amber-300 overflow-hidden">
              <div className="p-4 bg-amber-50 border-b border-amber-200 font-bold text-amber-900 text-xs">
                مستبعد من الإقفال ({eligible?.excluded?.length}) — لا إسقاط صامت: كل ساقط موثّق بسبب ويتطلب تصحيحا مناسبا
              </div>
              <div className="overflow-x-auto max-h-64 overflow-y-auto">
                <table className="w-full text-right text-xs">
                  <thead className="text-zinc-500">
                    <tr>
                      <th className="p-2">البوليصة</th>
                      <th className="p-2 text-center">الحالة</th>
                      <th className="p-2">سبب الاستبعاد</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {(eligible?.excluded || []).map(x => (
                      <tr key={x.id} className="hover:bg-white">
                        <td className="p-2 font-mono font-semibold">
                          <button type="button" onClick={() => onViewDetails(x.id)} className="hover:text-blue-600 underline underline-offset-2 decoration-dotted">
                            {x.waybill}
                          </button>
                        </td>
                        <td className="p-2 text-center font-bold">{x.status}</td>
                        <td className="p-2 text-amber-800 font-bold">{x.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {confirmOpen && selectedLines.length > 0 && (
            <div className="bg-indigo-50/60 p-5 rounded-lg border-2 border-indigo-400 space-y-3 text-xs font-bold">
              <div className="text-sm text-indigo-950">تأكيد الإقفال — لقطة ثابتة لا تغيّر الحالات ولا تورّد (السيرفر يعيد الحساب)</div>
              <div className="font-mono text-indigo-900">
                الأوردرات: {selectedLines.length} — المتحصلات: {selProceeds} ج.م — الصافي: {selNet} ج.م — الفترة {from} → {to}
              </div>
              <div>
                <span className="block mb-1">ملاحظات:</span>
                <input type="text" value={notes} onChange={e => setNotes(e.target.value)} placeholder="اختياري..." className="border border-zinc-300 rounded-md px-3 py-2 bg-white w-64" />
              </div>
              <div className="flex gap-3">
                <button type="button" onClick={() => void handleCreate()} disabled={isWorking} className="px-6 py-2.5 bg-indigo-700 hover:bg-indigo-800 text-white rounded-md transition-all disabled:opacity-50">
                  {isWorking ? 'جاري الإقفال...' : 'تأكيد الإقفال'}
                </button>
                <button type="button" onClick={() => setConfirmOpen(false)} className="px-5 py-2.5 bg-white border border-zinc-300 rounded-md">إلغاء</button>
              </div>
            </div>
          )}

          {(account?.closures.length || 0) > 0 && (
            <div className="space-y-4">
              <div className="text-xs font-bold text-zinc-700">الإقفالات والمدفوعات:</div>
              {(account?.closures || []).map(c => {
                const b = (c.balance || {}) as { remaining?: number; paidToCompany?: number; paidFromCompany?: number; paidViaSupplies?: number; paymentCount?: number };
                const pays = (c.payments || []) as Array<Record<string, unknown>>;
                const sups = (c.linkedSupplies || []) as Array<Record<string, unknown>>;
                const net = Number(c.companyNet) || 0;
                const nl = netLabel(net);
                const remaining = Number(b.remaining ?? 0);
                const rl = netLabel(remaining);
                return (
                  <div key={String(c.id)} className="bg-[#f8f8f6] rounded-lg border border-zinc-200 overflow-hidden text-xs">
                    <div className="p-4 flex flex-wrap items-center gap-x-5 gap-y-1 border-b border-zinc-200">
                      <span className="font-bold text-zinc-900">إقفال {String(c.periodFrom).slice(0, 10)} → {String(c.periodTo).slice(0, 10)}</span>
                      <span className="text-zinc-600 font-bold">{String(c.ordersCount)} أوردر — متحصلات {fmt(c.proceedsTotal)}</span>
                      <span className={`font-bold ${nl.cls}`}>الصافي {fmt(net)} ({nl.text})</span>
                      <span className={`font-bold ${rl.cls}`}>المتبقي {fmt(remaining)} ({rl.text})</span>
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${String(c.status) === 'Open' ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-zinc-100 text-zinc-500 border border-zinc-200'}`}>
                        {String(c.status) === 'Open' ? 'ساري' : 'ملغي'}
                      </span>
                      <span className="mr-auto flex gap-2">
                        {String(c.status) === 'Open' && (
                          <>
                            <button type="button" onClick={() => openPay(String(c.id), remaining)} className="px-4 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-md font-bold">دفعة</button>
                            <button type="button" onClick={() => void handleVoidClosure(String(c.id))} className="px-4 py-1.5 bg-white border border-rose-300 text-rose-800 rounded-md font-bold">إبطال</button>
                          </>
                        )}
                      </span>
                    </div>
                    <div className="p-4 grid sm:grid-cols-3 gap-3 text-center">
                      <div className="bg-white rounded border p-2">
                        <div className="text-zinc-500 font-bold">مدفوع نقدا للشركة</div>
                        <div className="font-mono font-bold">{fmt(b.paidToCompany)}</div>
                      </div>
                      <div className="bg-white rounded border p-2">
                        <div className="text-zinc-500 font-bold">مستلم نقدا من الشركة</div>
                        <div className="font-mono font-bold">{fmt(b.paidFromCompany)}</div>
                      </div>
                      <div className="bg-white rounded border p-2">
                        <div className="text-zinc-500 font-bold">مورَّد متحصلات (مرتبط)</div>
                        <div className="font-mono font-bold">{fmt(b.paidViaSupplies)}</div>
                      </div>
                    </div>
                    {payFor === String(c.id) && (
                      <div className="mx-4 mb-4 p-4 bg-white rounded-lg border border-emerald-300 flex flex-wrap items-end gap-3 font-bold">
                        <div>
                          <span className="block mb-1 text-zinc-600">الاتجاه:</span>
                          <select value={payDirection} onChange={e => setPayDirection(e.target.value as 'TO_COMPANY' | 'FROM_COMPANY')} className="border border-zinc-300 rounded-md px-3 py-2 bg-white">
                            <option value="TO_COMPANY">للمكتب → للشركة (يسدد مستحقها)</option>
                            <option value="FROM_COMPANY">من الشركة → للمكتب (تسدد مديونيتها)</option>
                          </select>
                        </div>
                        <div>
                          <span className="block mb-1 text-zinc-600">المبلغ:</span>
                          <input type="number" min="0" step="any" value={payAmount} onChange={e => setPayAmount(e.target.value)} placeholder={String(Math.abs(remaining))} className="border border-zinc-300 rounded-md px-3 py-2 bg-white font-mono w-40" />
                        </div>
                        <div>
                          <span className="block mb-1 text-zinc-600">مرجع (اختياري):</span>
                          <input type="text" value={payReference} onChange={e => setPayReference(e.target.value)} className="border border-zinc-300 rounded-md px-3 py-2 bg-white w-44" />
                        </div>
                        <button type="button" onClick={() => void handlePay(String(c.id))} disabled={isWorking} className="px-6 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-md disabled:opacity-50">تأكيد الدفعة</button>
                        <button type="button" onClick={() => setPayFor(null)} className="px-4 py-2 bg-zinc-100 rounded-md">إلغاء</button>
                      </div>
                    )}
                    {(pays.length > 0 || sups.length > 0) && (
                      <div className="overflow-x-auto border-t border-zinc-200">
                        <table className="w-full text-right">
                          <thead className="bg-[#efefec] text-zinc-700 font-bold">
                            <tr>
                              <th className="p-2">النوع</th>
                              <th className="p-2">التاريخ</th>
                              <th className="p-2 text-center">المبلغ</th>
                              <th className="p-2 text-center">الاتجاه/الحالة</th>
                              <th className="p-2 text-center">إجراء</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-zinc-200">
                            {pays.map(p => (
                              <tr key={String(p.id)} className="hover:bg-[#fbfbfa]">
                                <td className="p-2 font-bold">دفعة نقدية</td>
                                <td className="p-2 font-mono">{String(p.paidAt).slice(0, 10)}</td>
                                <td className="p-2 text-center font-mono font-bold">{fmt(p.amount)}</td>
                                <td className="p-2 text-center">
                                  <span className="font-bold">{String(p.direction) === 'TO_COMPANY' ? '→ للشركة' : '→ للمكتب'}</span>
                                  {String(p.status) === 'Void' && <span className="block text-[10px] text-zinc-500">ملغاة</span>}
                                </td>
                                <td className="p-2 text-center">
                                  {String(p.status) !== 'Void' && (
                                    <button type="button" onClick={() => void handleVoidPayment(String(p.id))} className="text-rose-700 underline underline-offset-2">إبطال</button>
                                  )}
                                </td>
                              </tr>
                            ))}
                            {sups.map(s => (
                              <tr key={String(s.id)} className="hover:bg-[#fbfbfa]">
                                <td className="p-2 font-bold">توريد متحصلات (مرتبط)</td>
                                <td className="p-2 font-mono">{String(s.supplyDate).slice(0, 10)}</td>
                                <td className="p-2 text-center font-mono font-bold text-blue-700">{fmt(s.amountReceived)}</td>
                                <td className="p-2 text-center font-bold">{String(s.paymentState)} / {String(s.status) === 'Void' ? 'ملغي' : 'ساري'}</td>
                                <td className="p-2 text-center text-zinc-400">—</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {statement && (
            <div className="bg-[#f8f8f6] rounded-lg border border-zinc-200 overflow-hidden">
              <div className="p-4 bg-[#fbfbfa] border-b font-bold text-zinc-700 text-xs flex flex-wrap gap-x-5">
                <span>كشف الحساب الزمني المدقق (موجب = مستحق للشركة)</span>
                <span className="text-zinc-600">افتتاحي: {fmt(statement.opening.balance)} — {statement.opening.note}</span>
                <span className="text-zinc-500 w-full">{statement.orderingNote}</span>
                <span className={statement.closing.balance >= 0 ? 'text-blue-700' : 'text-rose-700'}>
                  ختامي: {fmt(statement.closing.balance)} ({statement.closing.openCount} سارية / {statement.closing.voidCount} ملغاة)
                </span>
              </div>
              {(statement.events.length || 0) === 0 ? (
                <div className="p-8 text-center text-zinc-400 text-xs font-bold">لا أحداث مسجلة لهذه الشركة بعد</div>
              ) : (
                <div className="overflow-x-auto max-h-96 overflow-y-auto">
                  <table className="w-full text-right text-xs">
                    <thead className="bg-[#efefec] text-zinc-700 font-bold sticky top-0">
                      <tr>
                        <th className="p-2 text-center">#</th>
                        <th className="p-2">التاريخ</th>
                        <th className="p-2">الحدث</th>
                        <th className="p-2 text-center">الأثر</th>
                        <th className="p-2 text-center">الرصيد الجاري</th>
                        <th className="p-2">الفاعل/السبب/المرجع</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100">
                      {statement.events.map(e => (
                        <tr key={`${e.kind}-${e.refId}-${e.seq}`} className="hover:bg-white">
                          <td className="p-2 text-center font-mono text-zinc-500">{e.seq}</td>
                          <td className="p-2 font-mono">{String(e.date).slice(0, 16).replace('T', ' ')}</td>
                          <td className="p-2 font-bold">
                            {e.label}
                            {e.kind === 'closure' && (e.detail.commissionSource as string) && (
                              <span className="block text-[10px] text-zinc-500 font-mono">مصدر العمولة: {String(e.detail.commissionSource)}</span>
                            )}
                            {e.reference && <span className="block text-[10px] text-zinc-500 font-mono">مرجع: {e.reference}</span>}
                          </td>
                          <td className={`p-2 text-center font-mono font-bold ${e.amount >= 0 ? 'text-blue-700' : 'text-rose-700'}`}>
                            {e.amount >= 0 ? '+' : ''}{e.amount}
                          </td>
                          <td className={`p-2 text-center font-mono font-bold ${e.running >= 0 ? 'text-blue-800' : 'text-rose-800'}`}>{e.running}</td>
                          <td className="p-2 text-zinc-600">
                            {[e.actor, e.reason].filter(Boolean).join(' — ') || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
};
