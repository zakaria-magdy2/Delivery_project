import React, { useState, useEffect, useCallback } from 'react';
import type { PerformanceSummary, ReportFilter } from '../../services/serverAccounting';
import { resolvePreset, PRESET_LABELS, type DatePreset } from '../../services/serverAccounting';
import { sanitizeInput } from '../../security/sanitizer';

interface PerformancePageProps {
  onFetchPerformance: (filter: ReportFilter) => Promise<PerformanceSummary>;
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
const pct = (v: number | null): string => (v === null || v === undefined ? '—' : `${Math.round(v * 100)}٪`);

const RANK_TITLES: Record<string, string> = {
  successfulDeliveries: 'الأعلى تسليما ناجحا',
  orderVolume: 'الأعلى حجما',
  collected: 'الأعلى تحصيلا',
  companyCommission: 'الأعلى عمولة شركة',
  officeNet: 'الأعلى مكسب مكتب',
  crRate: 'الأعلى معدل CR (للمراجعة — ليس إنجازا)',
  cancelRate: 'الأعلى معدل إلغاء (للمراجعة — ليس إنجازا)',
};

export const PerformancePage: React.FC<PerformancePageProps> = ({ onFetchPerformance }) => {
  const [preset, setPreset] = useState<DatePreset>('last30');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [summary, setSummary] = useState<PerformanceSummary | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [feedback, setFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    setIsLoading(true);
    try {
      const { from, to } = resolvePreset(preset, customFrom, customTo);
      if (!from || !to) {
        setFeedback('حدد تاريخ البداية والنهاية للفترة المخصصة');
        return;
      }
      const data = await onFetchPerformance({ from, to });
      setSummary(data);
      setFeedback(null);
    } catch (err) {
      setFeedback(`فشل تحميل الأداء: ${err instanceof Error ? err.message : 'خطأ غير معروف'}`);
    } finally {
      setIsLoading(false);
    }
  }, [onFetchPerformance, preset, customFrom, customTo]);

  useEffect(() => {
    // تحميل أولي عند فتح الصفحة — كل تحديثات الحالة داخل load تتم بعد await
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-zinc-900">أداء الشركات</h2>
          <p className="text-xs text-zinc-500 mt-0.5">
            تقرير قراءة فقط بتوقيت القاهرة — نفس البيانات المالية الموحدة للمحاسبة والتسويات
          </p>
        </div>
        <span className="px-2.5 py-1 rounded-md text-[11px] font-bold bg-sky-50 text-sky-800 border border-sky-200 self-start">
          تقرير غير نهائي (Preview)
        </span>
      </div>

      {feedback && (
        <div className="p-3.5 rounded-lg text-xs font-bold border bg-rose-50 border-rose-200 text-rose-800">
          {feedback}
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
          جاري تحميل الأداء...
        </div>
      ) : !summary || summary.companies.length === 0 ? (
        <div className="bg-[#f8f8f6] p-8 rounded-lg border text-center text-zinc-400 text-xs font-bold">
          لا توجد أوردرات في هذه الفترة
        </div>
      ) : (
        <>
          {summary.companies.map(c => {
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
                    الأوردرات: {c.totalOrders} (ناجح{' '}
                    {c.fullCount + c.shippingOnlyCount + c.partialCount + c.exchangeCount} — CR {c.crCount} —
                    ملغي {c.cancelledCount})
                  </span>
                  <span className="text-blue-700 font-bold">نجاح {pct(c.successRate)}</span>
                  <span className="text-orange-700 font-bold">CR {pct(c.crRate)}</span>
                  <span className="text-zinc-600 font-bold">إلغاء {pct(c.cancelRate)}</span>
                  <span className="text-emerald-700 font-bold">الصافي {fmt(c.companyDue)}</span>
                  <span className="text-purple-700 font-bold">المكتب {fmt(c.officeNet)}</span>
                  <span className="text-zinc-400 font-bold mr-auto">{isOpen ? '▲' : '▼'}</span>
                </button>
                {isOpen && (
                  <div className="border-t border-zinc-200 p-4 space-y-3">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {[
                        ['FULL', String(c.fullCount)],
                        ['شحن فقط', String(c.shippingOnlyCount)],
                        ['جزئي', String(c.partialCount)],
                        ['استبدال', String(c.exchangeCount)],
                        ['CR', String(c.crCount)],
                        ['ملغي', String(c.cancelledCount)],
                        ['المحصل', fmt(c.collectedTotal)],
                        ['عمولة الشركة', fmt(c.companyCommissionTotal)],
                        ['عمولات المناديب', fmt(c.courierCommissionsTotal)],
                      ].map(([label, value]) => (
                        <div key={label} className="bg-white rounded border border-zinc-200 p-2">
                          <div className="text-zinc-500 font-bold">{label}</div>
                          <div className="font-bold text-zinc-900">{value}</div>
                        </div>
                      ))}
                    </div>
                    {c.couriers.length > 0 && (
                      <table className="w-full text-xs bg-white rounded border border-zinc-200 overflow-hidden">
                        <thead>
                          <tr className="bg-[#f1f1ee] text-zinc-600">
                            <th className="p-2 text-right">المندوب</th>
                            <th className="p-2 text-right">أوردرات مستحقة (CR)</th>
                            <th className="p-2 text-right">المكتسب</th>
                            <th className="p-2 text-right">المدفوع</th>
                            <th className="p-2 text-right">المتبقي</th>
                            <th className="p-2 text-right">الشيتات</th>
                          </tr>
                        </thead>
                        <tbody>
                          {c.couriers.map(s => (
                            <tr
                              key={`${s.courierId || ''}|${s.courierName}`}
                              className="border-t border-zinc-100"
                            >
                              <td className="p-2 font-bold">{s.courierName}</td>
                              <td className="p-2">
                                {s.eligibleOrders} ({s.crCount})
                              </td>
                              <td className="p-2">{fmt(s.earnedTotal)}</td>
                              <td className="p-2">{fmt(s.paidTotal)}</td>
                              <td className="p-2 font-bold">{fmt(s.owedTotal)}</td>
                              <td className="p-2 text-zinc-500">{s.sheetNumbers.join('، ') || '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          <div className="bg-[#f8f8f6] rounded-lg border border-zinc-200 p-4 text-xs">
            <h3 className="font-bold text-zinc-900 mb-3">ترتيب الشركات (نفس الفترة ونفس التعريفات)</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {Object.entries(summary.rankings).map(([metric, rows]) => (
                <div key={metric} className="bg-white rounded border border-zinc-200 p-3">
                  <div className="font-bold text-zinc-800 mb-2">{RANK_TITLES[metric] || metric}</div>
                  <ol className="space-y-1">
                    {rows.slice(0, 5).map(r => (
                      <li
                        key={`${r.companyId || ''}|${r.companyName}`}
                        className="flex justify-between gap-2"
                      >
                        <span className="font-bold text-zinc-700">
                          {r.rank}. {r.companyName}
                        </span>
                        <span className="font-mono text-zinc-600">
                          {metric === 'crRate' || metric === 'cancelRate' ? pct(r.value) : r.value}
                        </span>
                      </li>
                    ))}
                  </ol>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
};

export default PerformancePage;
