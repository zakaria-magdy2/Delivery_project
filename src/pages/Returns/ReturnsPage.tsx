import React, { useState, useEffect, useCallback } from 'react';
import { sanitizeInput } from '../../security/sanitizer';
import type {
  BatchCompleteResult,
  ReturnEligibleEntry,
  ReturnReason,
  ReturnTransactionRecord,
} from '../../services/serverReturns';
import { formatReturnStateLabel } from '../../services/returnArchive';
import { playBeep } from '../../services/soundService';

interface ReturnsPageProps {
  onFetchEligible: () => Promise<ReturnEligibleEntry[]>;
  onFetchTransactions: () => Promise<ReturnTransactionRecord[]>;
  onCreateReturns: (
    orderIds: string[],
    reason: ReturnReason,
    notes?: string
  ) => Promise<ReturnTransactionRecord[]>;
  onCompleteReturn: (id: string) => Promise<void>;
  onCompleteReturns: (ids: string[]) => Promise<BatchCompleteResult>;
  onCancelReturn: (id: string) => Promise<void>;
  onViewDetails: (orderId: string) => void;
}

export const ReturnsPage: React.FC<ReturnsPageProps> = ({
  onFetchEligible,
  onFetchTransactions,
  onCreateReturns,
  onCompleteReturn,
  onCompleteReturns,
  onCancelReturn,
  onViewDetails,
}) => {
  const [eligible, setEligible] = useState<ReturnEligibleEntry[]>([]);
  const [transactions, setTransactions] = useState<ReturnTransactionRecord[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [pendingSelected, setPendingSelected] = useState<string[]>([]);
  const [filterCompany, setFilterCompany] = useState<string>('ALL');
  const [waybillInput, setWaybillInput] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isWorking, setIsWorking] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const reload = useCallback(async () => {
    try {
      const [elig, txs] = await Promise.all([onFetchEligible(), onFetchTransactions()]);
      setEligible(elig);
      setTransactions(txs);
      setSelectedIds([]);
      // خطأ الاتصال لا يُفسَّر كقائمة فارغة — يُعرض بحالة خطأ منفصلة
      setLoadError(null);
      // إسقاط أي تحديد لمعاملات لم تعد معلقة — الباقي يُحفظ لإعادة المحاولة
      const stillPending = new Set(txs.filter(t => t.status === 'Pending').map(t => t.id));
      setPendingSelected(prev => prev.filter(id => stillPending.has(id)));
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'خطأ غير معروف');
    } finally {
      setIsLoading(false);
    }
  }, [onFetchEligible, onFetchTransactions]);

  useEffect(() => {
    // تحميل أولي عند فتح الصفحة — كل تحديثات الحالة داخل reload تتم بعد await
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
  }, [reload]);

  const pending = transactions.filter(t => t.status === 'Pending');

  const companies = [...new Set(eligible.map(e => e.order.companyName).filter(Boolean))];
  const filteredEligible = eligible.filter(e => {
    if (filterCompany !== 'ALL' && e.order.companyName !== filterCompany) return false;
    return true;
  });

  const orderById = new Map(eligible.map(e => [e.order.id, e.order]));
  const pendingOf = (txId: string) => pending.find(t => t.id === txId);
  const waybillOfTx = (t: ReturnTransactionRecord): string =>
    orderById.get(t.orderId)?.waybill || `${t.orderId.slice(0, 8)}…`;
  const statusOfTx = (t: ReturnTransactionRecord): string =>
    orderById.get(t.orderId)?.status || '—';

  const handleToggle = (id: string) => {
    setSelectedIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  };

  const handleSelectAll = () => {
    if (selectedIds.length === filteredEligible.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filteredEligible.map(e => e.order.id));
    }
  };

  const handleTogglePending = (id: string) => {
    setPendingSelected(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  };

  const handleSelectAllPending = () => {
    if (pendingSelected.length === pending.length) {
      setPendingSelected([]);
    } else {
      setPendingSelected(pending.map(t => t.id));
    }
  };

  const handleInsertWaybills = () => {
    const lines = waybillInput
      .split('\n')
      .map(l => sanitizeInput(l).trim())
      .filter(Boolean);
    if (lines.length === 0) {
      setFeedback({ type: 'error', text: 'برجاء كتابة رقم بوليصة واحد على الأقل' });
      return;
    }
    let added = 0;
    let notFound = 0;
    const newIds: string[] = [];
    lines.forEach(code => {
      const found = eligible.find(o => o.order.waybill.toLowerCase() === code.toLowerCase());
      if (found) {
        if (!selectedIds.includes(found.order.id) && !newIds.includes(found.order.id)) {
          newIds.push(found.order.id);
          added++;
        }
      } else {
        notFound++;
      }
    });
    if (newIds.length > 0) setSelectedIds(prev => [...prev, ...newIds]);
    const parts: string[] = [];
    if (added > 0) parts.push(`تمت إضافة ${added} بوليصة`);
    if (notFound > 0) parts.push(`${notFound} غير مؤهلة للإرجاع`);
    setFeedback({ type: added > 0 ? 'success' : 'error', text: parts.join(' — ') });
    setWaybillInput('');
  };

  // السبب يُشتق من حالة الأوردر نفسها (أول سبب منطبق من السيرفر) — لا اختيار يدوي.
  const reasonOf = (orderId: string): ReturnReason | null => {
    const entry = eligible.find(e => e.order.id === orderId);
    return entry && entry.reasons.length > 0 ? entry.reasons[0] : null;
  };

  const handleConfirm = async () => {
    if (selectedIds.length === 0) {
      setFeedback({ type: 'error', text: 'حدد أوردرا واحدا على الأقل' });
      playBeep('error');
      return;
    }
    // استبعاد ما له معاملة نشطة بالفعل — لا تكرار في قائمة الانتظار
    const alreadyPending = selectedIds.filter(id =>
      pending.some(t => t.orderId === id)
    );
    const fresh = selectedIds.filter(id => !alreadyPending.includes(id));
    if (fresh.length === 0) {
      setFeedback({ type: 'error', text: 'كل الأوردرات المحددة بانتظار التنفيذ بالفعل' });
      playBeep('error');
      return;
    }
    // تجميع حسب السبب المشتق — الـAPI يستقبل سببا واحدا لكل استدعاء
    const groups = new Map<ReturnReason, string[]>();
    const withoutReason: string[] = [];
    for (const id of fresh) {
      const r = reasonOf(id);
      if (!r) {
        withoutReason.push(orderById.get(id)?.waybill || id);
        continue;
      }
      const g = groups.get(r) || [];
      g.push(id);
      groups.set(r, g);
    }
    setIsWorking(true);
    try {
      let createdCount = 0;
      const failed: string[] = [...withoutReason];
      const succeededIds = new Set<string>();
      for (const [reason, ids] of groups) {
        try {
          const created = await onCreateReturns(ids, reason);
          createdCount += created.length;
          // الاستدعاء ذري (معاملة واحدة) — المجموعة كلها نجحت أو كلها فشلت
          for (const id of ids) succeededIds.add(id);
        } catch {
          failed.push(...ids.map(id => orderById.get(id)?.waybill || id));
        }
      }
      if (createdCount === 0) {
        playBeep('error');
        setFeedback({
          type: 'error',
          text: `فشل الحفظ — لم تتم إضافة أي أوردر للانتظار${failed.length > 0 ? `: ${failed.join('، ')}` : ''}. اختياراتك محفوظة، حاول مرة أخرى.`,
        });
        return;
      }
      playBeep('success');
      const parts = [`تمت الإضافة إلى معاملات التنفيذ بالانتظار (${createdCount})`];
      if (alreadyPending.length > 0) parts.push(`تم تخطي ${alreadyPending.length} (بانتظار التنفيذ بالفعل)`);
      if (failed.length > 0) parts.push(`فشل: ${failed.join('، ')}`);
      setFeedback({ type: failed.length > 0 ? 'error' : 'success', text: parts.join(' — ') });
      // إبقاء الفاشل محددا لإعادة المحاولة، وإسقاط الناجح فقط
      setSelectedIds(prev => prev.filter(id => !succeededIds.has(id)));
      await reload();
    } catch (err) {
      playBeep('error');
      setFeedback({
        type: 'error',
        text: `فشل الحفظ: ${err instanceof Error ? err.message : 'خطأ غير معروف'}. اختياراتك محفوظة، حاول مرة أخرى.`,
      });
    } finally {
      setIsWorking(false);
    }
  };

  const handleComplete = async (id: string) => {
    if (!confirm('تأكيد تنفيذ الإرجاع؟ سيتم تحويل الأوردر الأصلي إلى مرتجع بدون إنشاء أوردر آخر.')) return;
    setIsWorking(true);
    try {
      await onCompleteReturn(id);
      playBeep('success');
      setFeedback({ type: 'success', text: 'تم الإرجاع بنجاح' });
      await reload();
    } catch (err) {
      playBeep('error');
      setFeedback({
        type: 'error',
        text: `فشل التنفيذ: ${err instanceof Error ? err.message : 'خطأ غير معروف'}`,
      });
    } finally {
      setIsWorking(false);
    }
  };

  const handleCompleteBatch = async () => {
    const ids = [...new Set(pendingSelected)];
    if (ids.length === 0) {
      setFeedback({ type: 'error', text: 'حدد معاملة واحدة على الأقل للتنفيذ' });
      playBeep('error');
      return;
    }
    if (!confirm(`تأكيد تنفيذ ${ids.length} مرتجع دفعة واحدة؟ سيتم تحويل كل أوردر ناجح إلى مرتجع وأرشفته.`)) return;
    setIsWorking(true);
    try {
      const result = await onCompleteReturns(ids);
      const okCount = result.succeeded.length;
      const failCount = result.failed.length;
      if (okCount > 0) playBeep('success');
      else playBeep('error');
      const parts: string[] = [];
      if (okCount > 0) parts.push(`تم الإرجاع بنجاح (${okCount})`);
      if (failCount > 0) {
        const names = result.failed.map(f => {
          const t = pendingOf(f.id);
          return t ? waybillOfTx(t) : f.id.slice(0, 8);
        });
        parts.push(`فشل (${failCount}): ${names.join('، ')} — بقيت في الانتظار لإعادة المحاولة`);
      }
      setFeedback({ type: failCount > 0 ? 'error' : 'success', text: parts.join(' — ') });
      // إبقاء الفاشل محددا لإعادة المحاولة
      const failedSet = new Set(result.failed.map(f => f.id));
      setPendingSelected(prev => prev.filter(id => failedSet.has(id)));
      await reload();
    } catch (err) {
      playBeep('error');
      setFeedback({
        type: 'error',
        text: `فشل التنفيذ الجماعي: ${err instanceof Error ? err.message : 'خطأ غير معروف'}. اختياراتك محفوظة.`,
      });
    } finally {
      setIsWorking(false);
    }
  };

  // X: إزالة من قائمة الانتظار فقط — الأوردر الأصلي لا يُحذف ولا يُؤرشف
  const handleRemove = async (id: string) => {
    if (!confirm('إزالة هذه المعاملة من قائمة الانتظار؟ الأوردر الأصلي سيبقى في النظام ويمكن إرجاعه لاحقا.')) return;
    setIsWorking(true);
    try {
      await onCancelReturn(id);
      playBeep('success');
      setFeedback({ type: 'success', text: 'تمت الإزالة من قائمة الانتظار — الأوردر الأصلي باقٍ في النظام' });
      await reload();
    } catch (err) {
      playBeep('error');
      setFeedback({
        type: 'error',
        text: `فشل الإزالة: ${err instanceof Error ? err.message : 'خطأ غير معروف'}`,
      });
    } finally {
      setIsWorking(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-zinc-900">المرتجعات</h2>
          <p className="text-xs text-zinc-500 mt-0.5">
            الأهلية أولا ثم التأكيد للانتظار ثم التنفيذ — بدون أي أوردر مكرر
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setIsLoading(true);
            void reload();
          }}
          className="px-4 py-2 bg-[#efefec] hover:bg-zinc-200 text-zinc-800 rounded-md text-xs font-bold transition-all self-start sm:self-auto"
        >
          تحديث القوائم
        </button>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-lg text-xs font-bold border ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {isLoading ? (
        <div className="bg-[#f8f8f6] p-8 rounded-lg border text-center text-zinc-400 text-xs font-bold">
          جاري تحميل المرتجعات...
        </div>
      ) : loadError ? (
        <div className="bg-rose-50 border border-rose-200 p-8 rounded-lg text-center">
          <p className="text-rose-800 text-sm font-bold mb-1">تعذر تحميل المرتجعات</p>
          <p className="text-rose-700 text-xs mb-4">{loadError}</p>
          <button
            type="button"
            onClick={() => {
              setIsLoading(true);
              void reload();
            }}
            className="px-5 py-2 bg-rose-700 hover:bg-rose-800 text-white rounded text-xs font-bold transition-colors"
          >
            إعادة المحاولة
          </button>
        </div>
      ) : (
        <>
          {/* الأوردرات التي تحتاج إلى إرجاع */}
          <div className="bg-[#f8f8f6] rounded-lg border border-zinc-200 shadow-sm overflow-hidden text-xs">
            <div className="p-4 bg-[#fbfbfa] border-b border-zinc-200 flex flex-wrap items-center gap-3">
              <span className="font-bold text-zinc-700">
                أوردرات تحتاج إلى إرجاع ({filteredEligible.length})
              </span>
              <select
                value={filterCompany}
                onChange={e => setFilterCompany(e.target.value)}
                className="border border-zinc-300 rounded-md px-3 py-1.5 bg-white text-zinc-800 font-bold"
              >
                <option value="ALL">كل الشركات</option>
                {companies.map(c => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleSelectAll}
                disabled={filteredEligible.length === 0}
                className="px-3 py-1.5 bg-[#efefec] hover:bg-zinc-200 text-zinc-800 rounded text-xs font-bold transition-colors disabled:opacity-50"
              >
                {selectedIds.length > 0 && selectedIds.length === filteredEligible.length
                  ? 'إلغاء تحديد الكل'
                  : 'تحديد الكل'}
              </button>
              <button
                type="button"
                onClick={handleConfirm}
                disabled={isWorking || selectedIds.length === 0}
                className="px-5 py-1.5 bg-zinc-800 hover:bg-zinc-900 text-zinc-100 rounded text-xs font-bold transition-all disabled:opacity-50"
              >
                {isWorking ? 'جاري...' : `تأكيد (${selectedIds.length})`}
              </button>
            </div>

            <div className="p-4 border-b border-zinc-200">
              <label className="block text-xs font-bold text-zinc-700 mb-2">
                إدراج بوالص (بوليصة في كل سطر)
              </label>
              <textarea
                rows={2}
                value={waybillInput}
                onChange={e => setWaybillInput(e.target.value)}
                placeholder={'اكتب أو الصق أرقام البوالص — كل بوليصة في سطر'}
                className="w-full bg-white border border-zinc-300 px-4 py-3 rounded-lg text-xs font-mono resize-none focus:outline-none focus:ring-2 focus:ring-zinc-400"
              />
              <button
                type="button"
                onClick={handleInsertWaybills}
                disabled={!waybillInput.trim()}
                className="mt-2 px-6 py-2 bg-zinc-800 hover:bg-zinc-900 disabled:bg-zinc-400 text-zinc-100 rounded font-medium text-xs transition-colors"
              >
                إدراج
              </button>
            </div>

            <div className="overflow-x-auto max-h-[380px]">
              <table className="w-full text-right">
                <thead className="bg-[#efefec] text-zinc-700 font-bold sticky top-0">
                  <tr>
                    <th className="p-3 text-center w-10">تحديد</th>
                    <th className="p-3">البوليصة</th>
                    <th className="p-3">العميل</th>
                    <th className="p-3">الشركة</th>
                    <th className="p-3 text-center">الحالة</th>
                    <th className="p-3 text-center">حالة الأوردر ونوع التسليم</th>
                    <th className="p-3 text-center">معاملة نشطة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200">
                  {filteredEligible.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-zinc-400 font-bold">
                        لا توجد أوردرات تحتاج إلى إرجاع حالياً.
                      </td>
                    </tr>
                  ) : (
                    filteredEligible.map(e => {
                      const isChecked = selectedIds.includes(e.order.id);
                      return (
                        <tr
                          key={e.order.id}
                          className={`transition-colors cursor-pointer ${isChecked ? 'bg-rose-50' : 'hover:bg-[#fbfbfa]'}`}
                          onClick={() => handleToggle(e.order.id)}
                        >
                          <td className="p-3 text-center" onClick={ev => ev.stopPropagation()}>
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => handleToggle(e.order.id)}
                              className="w-4 h-4 rounded cursor-pointer accent-rose-600"
                            />
                          </td>
                          <td className="p-3">
                            <button
                              onClick={ev => {
                                ev.stopPropagation();
                                onViewDetails(e.order.id);
                              }}
                              className="font-mono font-semibold text-zinc-800 hover:text-zinc-600 underline underline-offset-2 decoration-dotted cursor-pointer"
                            >
                              {e.order.waybill}
                            </button>
                          </td>
                          <td className="p-3">
                            <div className="font-bold text-zinc-800">{e.order.customerName}</div>
                            <div className="font-mono text-[11px] text-zinc-400">{e.order.phone}</div>
                          </td>
                          <td className="p-3 font-bold text-zinc-800">{e.order.companyName}</td>
                          <td className="p-3 text-center">
                            <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-zinc-100 text-zinc-700">
                              {e.order.status}
                            </span>
                            {e.followOverdue && (
                              <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-rose-50 text-rose-700 mr-1">
                                متأخرة +72 ساعة
                              </span>
                            )}
                          </td>
                          <td className="p-3 text-center text-[11px] font-bold text-zinc-600">
                            {formatReturnStateLabel(e.order.status, e.order.subStatus)}
                            {e.followOverdue && <span className="text-rose-600"> (متأخرة +72 ساعة)</span>}
                          </td>
                          <td className="p-3 text-center text-[11px] font-bold">
                            {e.hasActiveReturn ? (
                              <span className="text-amber-700">بانتظار التنفيذ</span>
                            ) : (
                              <span className="text-zinc-400">-</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* معاملات التنفيذ بالانتظار */}
          <div className="bg-[#f8f8f6] rounded-lg border border-amber-300 shadow-sm overflow-hidden text-xs">
            <div className="p-4 bg-amber-50 border-b border-amber-200 flex flex-wrap items-center gap-3">
              <span className="font-bold text-amber-900">
                معاملات التنفيذ بالانتظار ({pending.length})
              </span>
              <button
                type="button"
                onClick={handleSelectAllPending}
                disabled={pending.length === 0}
                className="px-3 py-1.5 bg-[#efefec] hover:bg-zinc-200 text-zinc-800 rounded text-xs font-bold transition-colors disabled:opacity-50"
              >
                {pendingSelected.length > 0 && pendingSelected.length === pending.length
                  ? 'إلغاء تحديد الكل'
                  : 'تحديد الكل'}
              </button>
              <button
                type="button"
                onClick={handleCompleteBatch}
                disabled={isWorking || pendingSelected.length === 0}
                className="px-5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-xs font-bold transition-all disabled:opacity-50"
              >
                {isWorking ? 'جاري...' : `تنفيذ المحدد (${pendingSelected.length})`}
              </button>
            </div>
            {pending.length === 0 ? (
              <div className="p-6 text-center text-zinc-400 font-bold">لا توجد معاملات معلقة.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-right">
                  <thead className="bg-[#efefec] text-zinc-700 font-bold">
                    <tr>
                      <th className="p-3 text-center w-10">تحديد</th>
                      <th className="p-3">البوليصة</th>
                      <th className="p-3">الشركة</th>
                      <th className="p-3 text-center">الحالة</th>
                      <th className="p-3 text-center">أنشئت</th>
                      <th className="p-3 text-center">إجراءات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200">
                    {pending.map(t => {
                      const isChecked = pendingSelected.includes(t.id);
                      return (
                        <tr
                          key={t.id}
                          className={`transition-colors cursor-pointer ${isChecked ? 'bg-amber-50' : 'hover:bg-[#fbfbfa]'}`}
                          onClick={() => handleTogglePending(t.id)}
                        >
                          <td className="p-3 text-center" onClick={ev => ev.stopPropagation()}>
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => handleTogglePending(t.id)}
                              className="w-4 h-4 rounded cursor-pointer accent-amber-600"
                            />
                          </td>
                          <td className="p-3 font-mono font-semibold">{waybillOfTx(t)}</td>
                          <td className="p-3 font-bold">{t.companyName}</td>
                          <td className="p-3 text-center">
                            <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-zinc-100 text-zinc-700">
                              {statusOfTx(t)}
                            </span>
                          </td>
                          <td className="p-3 text-center font-mono text-zinc-500 text-[11px]">
                            {String(t.createdAt).slice(0, 10)}
                          </td>
                          <td className="p-3 text-center">
                            <div className="flex items-center justify-center gap-2">
                              <button
                                onClick={ev => {
                                  ev.stopPropagation();
                                  void handleComplete(t.id);
                                }}
                                disabled={isWorking}
                                className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-md text-[11px] font-bold transition-colors disabled:opacity-50"
                              >
                                تنفيذ
                              </button>
                              <button
                                onClick={ev => {
                                  ev.stopPropagation();
                                  void handleRemove(t.id);
                                }}
                                disabled={isWorking}
                                title="إزالة من قائمة الانتظار فقط"
                                className="w-7 h-7 flex items-center justify-center bg-zinc-200 hover:bg-rose-200 hover:text-rose-700 text-zinc-600 rounded-md text-sm font-bold transition-colors disabled:opacity-50"
                              >
                                X
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
