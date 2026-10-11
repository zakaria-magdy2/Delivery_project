import React, { useState, useEffect, useCallback } from 'react';
import type { AccountingSummary, ReportFilter } from '../../services/serverAccounting';
import { resolvePreset, PRESET_LABELS, type DatePreset } from '../../services/serverAccounting';
import { sanitizeInput } from '../../security/sanitizer';

interface AccountingPageProps {
  onFetchAccounting: (filter: ReportFilter) => Promise<AccountingSummary>;
  onViewDetails: (orderId: string) => void;
}

const PRESETS: DatePreset[] = [
  'today',
  'yesterday',
  'last7',
  'last30',
  'month',
  'prevMonth',
  'year',
  'custom',
];

const fmt = (n: number): string => `${Number(n) || 0} ج.م`;

export const AccountingPage: React.FC<AccountingPageProps> = ({ onFetchAccounting, onViewDetails }) => {
  const [preset, setPreset] = useState<DatePreset>('today');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [companyFilter, setCompanyFilter] = useState('ALL');
  const [summary, setSummary] = useState<AccountingSummary | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const load = useCallback(async () => {
    setIsLoading(true);
    try {
      const { from, to } = resolvePreset(preset, customFrom, customTo);
      if (!from || !to) {
        setFeedback({ type: 'error', text: 'حدد تاريخ البداية والنهاية للفترة المخصصة' });
        return;
      }
      const data = await onFetchAccounting({ from, to });
      setSummary(data);
      setFeedback(null);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: `فشل تحميل الكشف: ${err instanceof Error ? err.message : 'خطأ غير معروف'}`,
      });
    } finally {
      setIsLoading(false);
    }
  }, [onFetchAccounting, preset, customFrom, customTo]);

  useEffect(() => {
    // تحميل أولي عند فتح الصفحة — كل تحديثات الحالة داخل load تتم بعد await
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const companies = (summary?.companies || []).filter(
    c => companyFilter === 'ALL' || c.companyName === companyFilter
  );
  const companyNames = [...new Set((summary?.companies || []).map(c => c.companyName))];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-zinc-900">كشف حساب الشركات</h2>
          <p className="text-xs text-zinc-500 mt-0.5">
            تقرير قراءة فقط بتوقيت القاهرة — لا ينشئ أي قيد مالي ولا يعدل التسويات المغلقة
          </p>
        </div>
        <span className="px-2.5 py-1 rounded-md text-[11px] font-bold bg-sky-50 text-sky-800 border border-sky-200 self-start">
          تقرير غير نهائي (Preview)
        </span>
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

      <div className="bg-[#f8f8f6] rounded-lg border border-zinc-200 p-4 flex flex-wrap items-center gap-2 text-xs">
        {PRESETS.map(p => (
          <button
            key={p}
            type="button"
            onClick={() => setPreset(p)}
            className={`px-3 py-1.5 rounded-md font-bold border transition-all ${
              preset === p
                ? 'bg-zinc-800 text-zinc-100 border-zinc-800'
                : 'bg-white text-zinc-700 border-zinc-300 hover:bg-zinc-100'
            }`}
          >
            {p === 'custom' ? 'فترة مخصصة' : PRESET_LABELS[p]}
          </button>
        ))}
        {preset === 'custom' && (
          <>
            <input
              type="date"
              value={customFrom}
              onChange={e => setCustomFrom(e.target.value)}
              className="border border-zinc-300 rounded-md px-2 py-1.5 bg-white"
            />
            <input
              type="date"
              value={customTo}
              onChange={e => setCustomTo(e.target.value)}
              className="border border-zinc-300 rounded-md px-2 py-1.5 bg-white"
            />
          </>
        )}
        <select
          value={companyFilter}
          onChange={e => setCompanyFilter(e.target.value)}
          className="border border-zinc-300 rounded-md px-3 py-1.5 bg-white font-bold"
        >
          <option value="ALL">كل الشركات</option>
          {companyNames.map(c => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => void load()}
          className="px-4 py-1.5 bg-[#efefec] hover:bg-zinc-200 text-zinc-800 rounded-md font-bold transition-all"
        >
          تحديث
        </button>
        {summary && (
          <span className="text-zinc-500 font-bold">
            الفترة: {sanitizeInput(summary.range.from)} → {sanitizeInput(summary.range.to)} (القاهرة)
          </span>
        )}
      </div>

      {isLoading ? (
        <div className="bg-[#f8f8f6] p-8 rounded-lg border text-center text-zinc-400 text-xs font-bold">
          جاري تحميل الكشف...
        </div>
      ) : !summary || companies.length === 0 ? (
        <div className="bg-[#f8f8f6] p-8 rounded-lg border text-center text-zinc-400 text-xs font-bold">
          لا توجد أوردرات في هذه الفترة
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            {[
              { label: 'إجمالي الأوردرات', value: String(summary.totals.ordersCount) },
              { label: 'المولدة للعمولة', value: String(summary.totals.commissionableCount) },
              { label: 'إجمالي المحصل', value: fmt(summary.totals.collectedTotal), accent: 'text-blue-700' },
              {
                label: 'عمولة الشركات',
                value: fmt(summary.totals.companyCommissionTotal),
                accent: 'text-amber-700',
              },
              {
                label: 'مستحقات المناديب',
                value: fmt(summary.totals.courierPayoutsTotal),
                accent: 'text-amber-700',
              },
              { label: 'صافي الشركات', value: fmt(summary.totals.companyDue), accent: 'text-emerald-700' },
              { label: 'مكسب المكتب', value: fmt(summary.totals.officeNet), accent: 'text-purple-700' },
              { label: 'أوردرات CR', value: String(summary.totals.crCount), accent: 'text-orange-700' },
            ].map(s => (
              <div key={s.label} className="bg-[#f8f8f6] rounded-lg border border-zinc-200 p-3">
                <div className="text-zinc-500 font-bold">{s.label}</div>
                <div className={`text-base font-bold mt-1 ${s.accent || 'text-zinc-900'}`}>{s.value}</div>
              </div>
            ))}
          </div>

          {summary.totals.reviewCount > 0 && (
            <div className="p-3 rounded-lg text-xs font-bold border bg-amber-50 border-amber-200 text-amber-800">
              {summary.totals.reviewCount} أوردر بحاجة مراجعة (إسناد مندوب مفقود أو تصنيف غير محدد)
            </div>
          )}

          {companies.map(c => {
            const key = `${c.companyId || ''}|${c.companyName}`;
            const isOpen = expanded === key;
            return (
              <div
                key={key}
                className="bg-[#f8f8f6] rounded-lg border border-zinc-200 overflow-hidden text-xs"
              >
                <button
                  type="button"
                  onClick={() => setExpanded(isOpen ? null : key)}
                  className="w-full p-4 flex flex-wrap items-center gap-x-5 gap-y-1 text-right hover:bg-[#f1f1ee] transition-colors"
                >
                  <span className="font-bold text-zinc-900 text-sm">{c.companyName}</span>
                  <span className="text-zinc-600 font-bold">
                    الأوردرات: {c.ordersCount} (FULL {c.fullCount} — شحن {c.shippingOnlyCount} — جزئي{' '}
                    {c.partialCount} — استبدال {c.exchangeCount} — CR {c.crCount} — ملغي {c.cancelledCount})
                  </span>
                  <span className="text-blue-700 font-bold">المحصل {fmt(c.collectedTotal)}</span>
                  <span className="text-emerald-700 font-bold">الصافي {fmt(c.companyDue)}</span>
                  <span className="text-purple-700 font-bold">المكتب {fmt(c.officeNet)}</span>
                  {c.reviewCount > 0 && (
                    <span className="text-amber-700 font-bold">مراجعة ({c.reviewCount})</span>
                  )}
                  <span className="text-zinc-400 font-bold mr-auto">{isOpen ? '▲' : '▼'}</span>
                </button>
                {isOpen && (
                  <div className="border-t border-zinc-200 overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="bg-[#f1f1ee] text-zinc-600">
                          <th className="p-2 text-right">البوليصة</th>
                          <th className="p-2 text-right">الشيت</th>
                          <th className="p-2 text-right">النتيجة</th>
                          <th className="p-2 text-right">المحصل</th>
                          <th className="p-2 text-right">عمولة الشركة</th>
                          <th className="p-2 text-right">عمولة المندوب</th>
                          <th className="p-2 text-right">المندوب المستحق</th>
                          <th className="p-2 text-right">التسوية</th>
                          <th className="p-2 text-right">سبب الإدراج</th>
                        </tr>
                      </thead>
                      <tbody>
                        {c.orders.map(o => (
                          <tr key={o.id} className="border-t border-zinc-100 hover:bg-white">
                            <td className="p-2 font-mono font-semibold">
                              <button
                                type="button"
                                onClick={() => onViewDetails(o.id)}
                                className="hover:text-blue-600 underline underline-offset-2 decoration-dotted"
                              >
                                {o.waybill}
                              </button>
                              {o.needsReview && (
                                <span className="block text-[10px] text-amber-700 font-bold">
                                  بحاجة مراجعة
                                </span>
                              )}
                            </td>
                            <td className="p-2">{o.sheetNumber || '—'}</td>
                            <td className="p-2 font-bold">
                              {o.outcome}
                              {o.isReturned && <span className="text-rose-600"> (مرتجع)</span>}
                            </td>
                            <td className="p-2">{fmt(o.collected)}</td>
                            <td className="p-2">{fmt(o.companyCommission)}</td>
                            <td className="p-2">{fmt(o.courierCommission)}</td>
                            <td className="p-2">
                              {o.attributedCourierName}
                              {o.attributionSource === 'none' && (
                                <span className="block text-[10px] text-amber-700 font-bold">غير مُسند</span>
                              )}
                            </td>
                            <td className="p-2">
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                  o.settlementStatus === 'settled'
                                    ? 'bg-sky-50 text-sky-800 border border-sky-200'
                                    : 'bg-zinc-100 text-zinc-600 border border-zinc-200'
                                }`}
                              >
                                {o.settlementStatus === 'settled' ? 'متقفلة' : 'مفتوحة'}
                              </span>
                            </td>
                            <td className="p-2 text-zinc-500 max-w-[220px]">{o.inclusionReason}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {c.couriers.length > 0 && (
                      <div className="p-3 border-t border-zinc-200 text-zinc-600 font-bold">
                        مستحقات المناديب:{' '}
                        {c.couriers
                          .map(
                            s =>
                              `${s.courierName} (${fmt(s.payout)}${s.crCount > 0 ? ` — CR ${s.crCount}` : ''}${s.needsReview ? ' — مراجعة' : ''})`
                          )
                          .join(' — ')}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </>
      )}
    </div>
  );
};

export default AccountingPage;
