import React, { useState, useEffect } from 'react';
import type { CompanyItem } from '../../types';
import type { CompanyCommissionHistoryEntry } from '../../services/serverData';

interface CompanyDetailsProps {
  company: CompanyItem;
  onFetchHistory: (companyId: string) => Promise<CompanyCommissionHistoryEntry[] | Record<string, unknown>[]>;
  onBack: () => void;
}

const num = (v: unknown): number => (typeof v === 'number' ? v : Number(v) || 0);
const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));

export const CompanyDetails: React.FC<CompanyDetailsProps> = ({ company, onFetchHistory, onBack }) => {
  const [history, setHistory] = useState<Record<string, unknown>[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setHistory(null);
    setError(null);
    void onFetchHistory(company.id).then(
      rows => {
        if (!cancelled) setHistory((rows as Record<string, unknown>[]) || []);
      },
      err => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'خطأ غير معروف');
      }
    );
    return () => {
      cancelled = true;
    };
  }, [company.id, onFetchHistory]);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <button
          onClick={onBack}
          className="px-4 py-2 bg-zinc-200 hover:bg-zinc-300 text-zinc-800 rounded-lg text-xs font-bold transition-all"
        >
          ← رجوع للشركات
        </button>
        <h2 className="text-xl font-semibold text-zinc-900">{company.name}</h2>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs text-center">
        {[
          { label: 'الكود', value: company.code || '—' },
          { label: 'الهاتف', value: company.phone || '—' },
          { label: 'العمولة الحالية', value: `${num(company.commission)} ج.م` },
          { label: 'تاريخ الإنشاء', value: str(company.createdAt).slice(0, 10) || '—' },
        ].map(c => (
          <div key={c.label} className="bg-[#f8f8f6] rounded-lg border border-zinc-200 p-3">
            <div className="text-zinc-500 font-bold">{c.label}</div>
            <div className="text-base font-bold mt-1 text-zinc-900 font-mono">{c.value}</div>
          </div>
        ))}
      </div>
      {company.notes && (
        <div className="bg-[#f8f8f6] p-4 rounded-lg border border-zinc-200 text-xs">
          <span className="font-bold text-zinc-700">ملاحظات: </span>
          <span className="text-zinc-600">{company.notes}</span>
        </div>
      )}

      <div className="bg-[#f8f8f6] rounded-lg border border-zinc-200 overflow-hidden">
        <div className="p-4 bg-[#fbfbfa] border-b font-bold text-zinc-700 text-xs">
          سجل العمولات زمنيا (الأحدث أولا) — تغيير العمولة لا يعيد حساب أي إقفال أو لقطة تاريخية
        </div>
        {error ? (
          <div className="p-6 text-center text-rose-700 text-xs font-bold">فشل تحميل السجل: {error}</div>
        ) : history === null ? (
          <div className="p-6 text-center text-zinc-400 text-xs font-bold">جاري تحميل السجل...</div>
        ) : history.length === 0 ? (
          <div className="p-6 text-center text-zinc-400 text-xs font-bold">
            لا توجد تغييرات مسجلة — العمولة الحالية سارية منذ الإنشاء
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-[#efefec] text-zinc-700 font-bold">
                <tr>
                  <th className="p-3">تاريخ السريان</th>
                  <th className="p-3 text-center">السابق</th>
                  <th className="p-3 text-center">الجديد</th>
                  <th className="p-3">السبب</th>
                  <th className="p-3">بواسطة</th>
                  <th className="p-3">سُجل في</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200">
                {history.map(h => (
                  <tr key={String(h.id)} className="hover:bg-[#fbfbfa]">
                    <td className="p-3 font-mono">{str(h.effectiveDate).slice(0, 10)}</td>
                    <td className="p-3 text-center font-mono">{num(h.previousCommission)} ج.م</td>
                    <td className="p-3 text-center font-mono font-bold text-indigo-700">{num(h.newCommission)} ج.م</td>
                    <td className="p-3 text-zinc-600">{str(h.reason) || '—'}</td>
                    <td className="p-3">{str(h.changedBy) || '—'}</td>
                    <td className="p-3 font-mono text-zinc-500">{str(h.createdAt).slice(0, 16).replace('T', ' ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
