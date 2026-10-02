import React, { useState, useEffect, useCallback } from 'react';
import { sanitizeInput } from '../../security/sanitizer';
import type {
  ReturnEligibleEntry,
  ReturnReason,
  ReturnTransactionRecord,
} from '../../services/serverReturns';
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
  onCancelReturn: (id: string) => Promise<void>;
  onViewDetails: (orderId: string) => void;
}

const REASON_LABELS: Record<ReturnReason, string> = {
  FOLLOW_OVER_3_DAYS: 'متابعة أكثر من 3 أيام',
  SHIPPING_ONLY: 'تحصيل شحن فقط',
  PARTIAL: 'تسليم جزئي',
  EXCHANGE: 'استبدال',
  CR: 'رفض استلام',
  CANCEL_SHIPMENT: 'إلغاء شحنة',
};

const ALL_REASONS = Object.keys(REASON_LABELS) as ReturnReason[];

export const ReturnsPage: React.FC<ReturnsPageProps> = ({
  onFetchEligible,
  onFetchTransactions,
  onCreateReturns,
  onCompleteReturn,
  onCancelReturn,
  onViewDetails,
}) => {
  const [eligible, setEligible] = useState<ReturnEligibleEntry[]>([]);
  const [transactions, setTransactions] = useState<ReturnTransactionRecord[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [reason, setReason] = useState<'' | ReturnReason>('');
  const [notes, setNotes] = useState<string>('');
  const [filterCompany, setFilterCompany] = useState<string>('ALL');
  const [waybillInput, setWaybillInput] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isWorking, setIsWorking] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const reload = useCallback(async () => {
    try {
      const [elig, txs] = await Promise.all([onFetchEligible(), onFetchTransactions()]);
      setEligible(elig);
      setTransactions(txs);
      setSelectedIds([]);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: `فشل تحميل المرتجعات: ${err instanceof Error ? err.message : 'خطأ غير معروف'}`,
      });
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
  const history = transactions.filter(t => t.status !== 'Pending');

  const companies = [...new Set(eligible.map(e => e.order.companyName).filter(Boolean))];
  const filteredEligible = eligible.filter(e => {
    if (filterCompany !== 'ALL' && e.order.companyName !== filterCompany) return false;
    return true;
  });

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

  const handleCreate = async () => {
    if (selectedIds.length === 0) {
      setFeedback({ type: 'error', text: 'حدد أوردرا واحدا على الأقل' });
      playBeep('error');
      return;
    }
    if (!reason) {
      setFeedback({ type: 'error', text: 'اختر سبب الإرجاع أولاً' });
      playBeep('error');
      return;
    }
    setIsWorking(true);
    try {
      const created = await onCreateReturns(selectedIds, reason, sanitizeInput(notes) || undefined);
      playBeep('success');
      setFeedback({ type: 'success', text: `تم إنشاء ${created.length} معاملة إرجاع (بانتظار التنفيذ)` });
      setSelectedIds([]);
      setNotes('');
      await reload();
    } catch (err) {
      playBeep('error');
      setFeedback({
        type: 'error',
        text: `فشل إنشاء المعاملة: ${err instanceof Error ? err.message : 'خطأ غير معروف'}`,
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
      setFeedback({ type: 'success', text: 'تم تنفيذ الإرجاع بنجاح' });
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

  const handleCancel = async (id: string) => {
    if (!confirm('تأكيد إلغاء معاملة الإرجاع؟ ستبقى في السجل ويمكن إنشاء غيرها لاحقا.')) return;
    setIsWorking(true);
    try {
      await onCancelReturn(id);
      playBeep('success');
      setFeedback({ type: 'success', text: 'تم إلغاء المعاملة وبقيت في السجل' });
      await reload();
    } catch (err) {
      playBeep('error');
      setFeedback({
        type: 'error',
        text: `فشل الإلغاء: ${err instanceof Error ? err.message : 'خطأ غير معروف'}`,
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
            الأهلية أولا ثم إنشاء المعاملة ثم التنفيذ — بدون أي أوردر مكرر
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
      ) : (
        <>
          {/* الأوردرات المؤهلة */}
          <div className="bg-[#f8f8f6] rounded-lg border border-zinc-200 shadow-sm overflow-hidden text-xs">
            <div className="p-4 bg-[#fbfbfa] border-b border-zinc-200 flex flex-wrap items-center gap-3">
              <span className="font-bold text-zinc-700">
                أوردرات مؤهلة للإرجاع ({filteredEligible.length})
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
              <select
                value={reason}
                onChange={e => setReason(e.target.value as '' | ReturnReason)}
                className="border border-zinc-300 rounded-md px-3 py-1.5 bg-white text-zinc-800 font-bold"
              >
                <option value="">-- سبب الإرجاع --</option>
                {ALL_REASONS.map(r => (
                  <option key={r} value={r}>
                    {REASON_LABELS[r]}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={notes}
                onChange={e => setNotes(e.target.value)}
                placeholder="ملاحظات (اختياري)"
                className="border border-zinc-300 rounded-md px-3 py-1.5 bg-white text-zinc-800 flex-1 min-w-[160px]"
              />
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
                onClick={handleCreate}
                disabled={isWorking || selectedIds.length === 0}
                className="px-5 py-1.5 bg-zinc-800 hover:bg-zinc-900 text-zinc-100 rounded text-xs font-bold transition-all disabled:opacity-50"
              >
                {isWorking ? 'جاري...' : `إنشاء معاملة (${selectedIds.length})`}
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
                    <th className="p-3 text-center">سبب الإرجاع المقترح</th>
                    <th className="p-3 text-center">معاملة نشطة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200">
                  {filteredEligible.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-zinc-400 font-bold">
                        لا توجد أوردرات مؤهلة للإرجاع حالياً.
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
                          </td>
                          <td className="p-3 text-center text-[11px] font-bold text-zinc-600">
                            {e.reasons.map(r => REASON_LABELS[r]).join('، ')}
                            {e.followOverdue && <span className="text-rose-600"> (متأخرة)</span>}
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

          {/* معاملات بانتظار التنفيذ */}
          <div className="bg-[#f8f8f6] rounded-lg border border-amber-300 shadow-sm overflow-hidden text-xs">
            <div className="p-4 bg-amber-50 border-b border-amber-200 font-bold text-amber-900">
              معاملات بانتظار التنفيذ ({pending.length})
            </div>
            {pending.length === 0 ? (
              <div className="p-6 text-center text-zinc-400 font-bold">لا توجد معاملات معلقة.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-right">
                  <thead className="bg-[#efefec] text-zinc-700 font-bold">
                    <tr>
                      <th className="p-3">البوليصة</th>
                      <th className="p-3">الشركة</th>
                      <th className="p-3 text-center">السبب</th>
                      <th className="p-3 text-center">أنشئت</th>
                      <th className="p-3 text-center">إجراءات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200">
                    {pending.map(t => (
                      <tr key={t.id} className="hover:bg-[#fbfbfa]">
                        <td className="p-3 font-mono font-semibold">{t.orderId.slice(0, 8)}…</td>
                        <td className="p-3 font-bold">{t.companyName}</td>
                        <td className="p-3 text-center font-bold">
                          {REASON_LABELS[t.reason as ReturnReason] || t.reason}
                        </td>
                        <td className="p-3 text-center font-mono text-zinc-500 text-[11px]">
                          {String(t.createdAt).slice(0, 10)}
                        </td>
                        <td className="p-3 text-center">
                          <div className="flex items-center justify-center gap-2">
                            <button
                              onClick={() => void handleComplete(t.id)}
                              disabled={isWorking}
                              className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-md text-[11px] font-bold transition-colors disabled:opacity-50"
                            >
                              تنفيذ
                            </button>
                            <button
                              onClick={() => void handleCancel(t.id)}
                              disabled={isWorking}
                              className="px-3 py-1 bg-zinc-200 hover:bg-zinc-300 text-zinc-800 rounded-md text-[11px] font-bold transition-colors disabled:opacity-50"
                            >
                              إلغاء
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* السجل */}
          <div className="bg-[#f8f8f6] rounded-lg border border-zinc-200 shadow-sm overflow-hidden text-xs">
            <div className="p-4 bg-[#fbfbfa] border-b font-bold text-zinc-700">
              سجل المعاملات (منفذة وملغاة) ({history.length})
            </div>
            {history.length === 0 ? (
              <div className="p-6 text-center text-zinc-400 font-bold">لا يوجد سجل بعد.</div>
            ) : (
              <div className="overflow-x-auto max-h-[300px]">
                <table className="w-full text-right">
                  <thead className="bg-[#efefec] text-zinc-700 font-bold sticky top-0">
                    <tr>
                      <th className="p-3">الشركة</th>
                      <th className="p-3 text-center">السبب</th>
                      <th className="p-3 text-center">الحالة</th>
                      <th className="p-3 text-center">التاريخ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200">
                    {history.map(t => (
                      <tr key={t.id} className="hover:bg-[#fbfbfa]">
                        <td className="p-3 font-bold">{t.companyName}</td>
                        <td className="p-3 text-center font-bold">
                          {REASON_LABELS[t.reason as ReturnReason] || t.reason}
                        </td>
                        <td className="p-3 text-center">
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                              t.status === 'Returned'
                                ? 'bg-emerald-50 text-emerald-800'
                                : 'bg-zinc-100 text-zinc-600'
                            }`}
                          >
                            {t.status === 'Returned' ? 'منفذة' : 'ملغاة'}
                          </span>
                        </td>
                        <td className="p-3 text-center font-mono text-zinc-500 text-[11px]">
                          {String(
                            t.status === 'Returned' ? t.returnedAt : t.cancelledAt || t.createdAt
                          ).slice(0, 10)}
                        </td>
                      </tr>
                    ))}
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
