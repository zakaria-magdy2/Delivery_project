import React, { useState, useMemo } from 'react';
import type { CompanyItem } from '../../types';
import type { CompanySettlementBlock, SettlementRecord } from '../../services/serverSettlements';
import type { SettlementPreview } from '../../services/serverSettlements';
import { playBeep } from '../../services/soundService';

interface SheetSettlementPageProps {
  companies: CompanyItem[];
  onPreviewSettlement: (input: {
    sheetNumber?: string;
    sheetNumbers?: string[];
    companyId?: string;
    companyName?: string;
  }) => Promise<SettlementPreview>;
  onCloseCompanySettlement: (input: {
    sheetNumbers: string[];
    companyId?: string;
    companyName?: string;
  }) => Promise<{
    records: SettlementRecord[];
    settledOrderIds: string[];
    results: Array<{ sheetNumber: string; records: SettlementRecord[]; settledOrderIds: string[] }>;
    errors: Array<{ sheetNumber: string; error: string; code: string }>;
  }>;
}

type Mode = 'sheet' | 'company';

const fmt = (n: number): string => n.toLocaleString();

function BlockFigures({ block }: { block: CompanySettlementBlock }) {
  const cards: Array<{ label: string; value: string; accent: string }> = [
    { label: 'عدد الأوردرات', value: String(block.ordersCount), accent: 'text-zinc-800' },
    { label: 'CR (مولدة للعمولة)', value: String(block.crCount || 0), accent: 'text-orange-700' },
    { label: 'إجمالي المحصل', value: `${fmt(block.collectedTotal)} ج.م`, accent: 'text-blue-700' },
    { label: 'عمولة الشركة', value: `${fmt(block.companyCommissionTotal)} ج.م`, accent: 'text-indigo-700' },
    { label: 'مستحقات المناديب', value: `${fmt(block.courierPayoutsTotal)} ج.م`, accent: 'text-amber-700' },
    { label: 'صافي مستحق الشركة', value: `${fmt(block.companyDue)} ج.م`, accent: 'text-emerald-700' },
    { label: 'مكسب المكتب', value: `${fmt(block.officeNet)} ج.م`, accent: 'text-purple-700' },
  ];
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-center">
      {cards.map(c => (
        <div key={c.label} className="bg-white p-3 rounded-lg border border-zinc-200 shadow-sm">
          <span className="text-[11px] text-zinc-500 font-bold block">{c.label}</span>
          <span className={`text-base font-semibold font-mono ${c.accent}`}>{c.value}</span>
        </div>
      ))}
    </div>
  );
}

export const SheetSettlementPage: React.FC<SheetSettlementPageProps> = ({
  companies,
  onPreviewSettlement,
  onCloseCompanySettlement,
}) => {
  const [mode, setMode] = useState<Mode>('sheet');
  const [sheetInput, setSheetInput] = useState<string>('');
  const [loadedSheet, setLoadedSheet] = useState<string>('');
  const [selectedCompanyId, setSelectedCompanyId] = useState<string>('');
  const [checkedSheets, setCheckedSheets] = useState<string[]>([]);
  const [preview, setPreview] = useState<SettlementPreview | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isClosing, setIsClosing] = useState<boolean>(false);
  const [expandedCompany, setExpandedCompany] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [lastRecords, setLastRecords] = useState<SettlementRecord[]>([]);

  const loadSheetPreview = async (sheetNumber: string) => {
    const sn = sheetNumber.trim();
    if (!sn) {
      setFeedback({ type: 'error', text: 'اكتب رقم الشيت أولاً' });
      return;
    }
    setIsLoading(true);
    setFeedback(null);
    setLastRecords([]);
    try {
      const res = await onPreviewSettlement({ sheetNumber: sn });
      setPreview(res);
      setLoadedSheet(sn);
      setCheckedSheets([]);
      if (res.companies.length === 0) {
        setFeedback({ type: 'error', text: `لا توجد أوردرات مؤهلة للتقفيل في شيت [${sn}]` });
      }
    } catch (err) {
      setPreview(null);
      setFeedback({
        type: 'error',
        text: `فشل تحميل الشيت: ${err instanceof Error ? err.message : 'خطأ غير معروف'}`,
      });
      playBeep('error');
    } finally {
      setIsLoading(false);
    }
  };

  const loadCompanyPreview = async (companyId: string) => {
    if (!companyId) return;
    setIsLoading(true);
    setFeedback(null);
    setLastRecords([]);
    try {
      const res = await onPreviewSettlement({ companyId });
      setPreview(res);
      setCheckedSheets([]);
      if (res.companies.length === 0 || res.totals.ordersCount === 0) {
        setFeedback({ type: 'error', text: 'لا توجد أوردرات مؤهلة للتقفيل لهذه الشركة' });
      }
    } catch (err) {
      setPreview(null);
      setFeedback({
        type: 'error',
        text: `فشل تحميل حساب الشركة: ${err instanceof Error ? err.message : 'خطأ غير معروف'}`,
      });
      playBeep('error');
    } finally {
      setIsLoading(false);
    }
  };

  const handleClose = async (block: CompanySettlementBlock, sheets: string[]) => {
    if (sheets.length === 0) return;
    if (
      !confirm(
        `تأكيد تقفيل حساب [${block.companyName}] ؟\n` +
          `الشيتات: ${sheets.join('، ')}\n` +
          `الأوردرات: ${block.ordersCount} — صافي الشركة: ${fmt(block.companyDue)} ج.م\n` +
          `لن يمكن إعادة تقفيلها مرة أخرى.`
      )
    ) {
      return;
    }
    setIsClosing(true);
    setFeedback(null);
    try {
      const { records, errors } = await onCloseCompanySettlement({
        sheetNumbers: sheets,
        companyId: block.companyId || undefined,
        companyName: block.companyName,
      });
      setLastRecords(records);
      if (errors.length === 0) {
        playBeep('success');
        setFeedback({
          type: 'success',
          text: `تم تقفيل [${block.companyName}] بنجاح (${records.length} سجل) — صافي الشركة ${fmt(block.companyDue)} ج.م ومكسب المكتب ${fmt(block.officeNet)} ج.م`,
        });
      } else {
        // نجاح جزئي: كل شيت ذري مستقل — الناجح تم، والفاشل مفصّل أدناه
        playBeep('error');
        setFeedback({
          type: 'error',
          text:
            `تقفيل جزئي: نجح ${records.length} سجل — أخطاء: ` +
            errors.map(e => `[شيت ${e.sheetNumber}: ${e.error}]`).join('، '),
        });
      }
      // إعادة تحميل المعاينة لإظهار الحالات المغلقة
      if (mode === 'sheet' && loadedSheet) {
        const res = await onPreviewSettlement({ sheetNumber: loadedSheet });
        setPreview(res);
      } else if (mode === 'company' && selectedCompanyId) {
        const res = await onPreviewSettlement({ companyId: selectedCompanyId });
        setPreview(res);
      }
      setCheckedSheets([]);
    } catch (err) {
      playBeep('error');
      setFeedback({
        type: 'error',
        text: `فشل التقفيل: ${err instanceof Error ? err.message : 'خطأ غير معروف'}`,
      });
      // تحديث المعاينة بعد الفشل أيضا حتى تعكس الحالة الفعلية (مثال: تقفيل جزئي متزامن)
      if (mode === 'sheet' && loadedSheet) {
        const res = await onPreviewSettlement({ sheetNumber: loadedSheet });
        setPreview(res);
      } else if (mode === 'company' && selectedCompanyId) {
        const res = await onPreviewSettlement({ companyId: selectedCompanyId });
        setPreview(res);
      }
    } finally {
      setIsClosing(false);
    }
  };

  // شيتات الشركة المحددة (وضع الشركة) مجمعة من أوردرات المعاينة
  const companySheets = useMemo(() => {
    if (mode !== 'company' || !preview || preview.companies.length === 0) return [];
    const block = preview.companies[0];
    const bySheet = new Map<string, { count: number; collected: number }>();
    for (const o of block.orders || []) {
      const sn = o.sheetNumber || 'بدون شيت';
      const e = bySheet.get(sn) || { count: 0, collected: 0 };
      e.count += 1;
      e.collected += o.collectedAmount ?? 0;
      bySheet.set(sn, e);
    }
    return [...bySheet.entries()].map(([sn, v]) => ({ sheetNumber: sn, ...v }));
  }, [mode, preview]);

  const fullyClosed =
    preview !== null && preview.companies.length > 0 && preview.companies.every(c => c.isFullyClosed);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-zinc-900">تقفيل الشيتات</h2>
          <p className="text-xs text-zinc-500 mt-0.5">
            التقفيل لكل شركة داخل الشيت على حدة — الحسابات محسوبة في السيرفر ومسجلة بسجل يمنع التكرار
          </p>
        </div>
        <div className="flex bg-zinc-200 p-1.5 rounded-lg text-xs font-bold self-start sm:self-auto">
          <button
            onClick={() => {
              setMode('sheet');
              setPreview(null);
              setFeedback(null);
              setLastRecords([]);
            }}
            className={`px-5 py-2.5 rounded-md transition-all ${
              mode === 'sheet' ? 'bg-zinc-800 text-zinc-100 shadow' : 'text-zinc-700'
            }`}
          >
            تقفيل شيت
          </button>
          <button
            onClick={() => {
              setMode('company');
              setPreview(null);
              setFeedback(null);
              setLastRecords([]);
            }}
            className={`px-5 py-2.5 rounded-md transition-all ${
              mode === 'company' ? 'bg-zinc-800 text-zinc-100 shadow' : 'text-zinc-700'
            }`}
          >
            تقفيل شركة
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`p-4 rounded-lg text-xs font-bold ${
            feedback.type === 'success'
              ? 'bg-emerald-50 text-emerald-900 border border-emerald-300'
              : 'bg-rose-50 text-rose-900 border border-rose-300'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {mode === 'sheet' ? (
        <div className="bg-[#f8f8f6] p-5 rounded-lg border border-zinc-200 shadow-sm flex flex-wrap items-end gap-3 text-xs font-bold">
          <div className="flex items-center gap-2">
            <span className="text-zinc-600">رقم الشيت:</span>
            <input
              type="text"
              value={sheetInput}
              onChange={e => setSheetInput(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') void loadSheetPreview(sheetInput);
              }}
              placeholder="مثال: 105"
              className="border border-zinc-300 rounded-md px-3.5 py-2.5 bg-[#fbfbfa] text-zinc-800 font-mono font-bold w-40"
            />
            <button
              type="button"
              onClick={() => void loadSheetPreview(sheetInput)}
              disabled={isLoading}
              className="px-5 py-2.5 bg-zinc-800 hover:bg-zinc-900 text-zinc-100 rounded-md transition-all disabled:opacity-50"
            >
              {isLoading ? 'جاري التحميل...' : 'عرض التقفيل'}
            </button>
          </div>
        </div>
      ) : (
        <div className="bg-[#f8f8f6] p-5 rounded-lg border border-zinc-200 shadow-sm flex flex-wrap items-end gap-3 text-xs font-bold">
          <div className="flex items-center gap-2">
            <span className="text-zinc-600">الشركة:</span>
            <select
              value={selectedCompanyId}
              onChange={e => {
                setSelectedCompanyId(e.target.value);
                if (e.target.value) void loadCompanyPreview(e.target.value);
                else setPreview(null);
              }}
              className="border border-zinc-300 rounded-md px-3.5 py-2.5 bg-[#fbfbfa] text-zinc-800 font-bold min-w-[220px]"
            >
              <option value="">-- اختر الشركة --</option>
              {companies.map(c => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          {companySheets.length > 0 && (
            <button
              type="button"
              onClick={() => {
                const block = preview?.companies[0];
                if (block) void handleClose(block, checkedSheets);
              }}
              disabled={isClosing || checkedSheets.length === 0}
              className="px-5 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-md transition-all disabled:opacity-50"
            >
              {isClosing ? 'جاري التقفيل...' : `تقفيل الشيتات المحددة (${checkedSheets.length})`}
            </button>
          )}
        </div>
      )}

      {preview && mode === 'company' && companySheets.length > 0 && (
        <div className="bg-[#f8f8f6] rounded-lg border border-zinc-200 shadow-sm overflow-hidden text-xs">
          <div className="p-4 bg-[#fbfbfa] border-b font-bold text-zinc-700">
            شيتات الشركة المفتوحة — حدد ما تريد تقفيله
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-right">
              <thead className="bg-[#efefec] text-zinc-700 font-bold">
                <tr>
                  <th className="p-3 text-center">تحديد</th>
                  <th className="p-3 text-center">الشيت</th>
                  <th className="p-3 text-center">الأوردرات</th>
                  <th className="p-3 text-center">المحصل</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200">
                {companySheets.map(s => (
                  <tr key={s.sheetNumber} className="hover:bg-[#fbfbfa]">
                    <td className="p-3 text-center">
                      <input
                        type="checkbox"
                        checked={checkedSheets.includes(s.sheetNumber)}
                        onChange={() =>
                          setCheckedSheets(prev =>
                            prev.includes(s.sheetNumber)
                              ? prev.filter(x => x !== s.sheetNumber)
                              : [...prev, s.sheetNumber]
                          )
                        }
                        className="w-4 h-4 rounded cursor-pointer"
                      />
                    </td>
                    <td className="p-3 text-center font-mono font-bold">{s.sheetNumber}</td>
                    <td className="p-3 text-center font-mono">{s.count}</td>
                    <td className="p-3 text-center font-mono font-bold">{fmt(s.collected)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {preview && (
        <div className="bg-[#f8f8f6] p-5 rounded-lg border border-zinc-200 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs font-bold text-zinc-700">
              الإجمالي: {preview.totals.ordersCount} أوردر — المحصل {fmt(preview.totals.collectedTotal)} ج.م —
              مكسب المكتب {fmt(preview.totals.officeNet)} ج.م
            </div>
            {mode === 'sheet' && fullyClosed && (
              <span className="px-3 py-1.5 bg-emerald-700 text-white rounded-md text-xs font-bold">
                الشيت مغلق ماليا بالكامل
              </span>
            )}
          </div>
        </div>
      )}

      {lastRecords.length > 0 && (
        <div className="bg-emerald-50/60 p-5 rounded-lg border-2 border-emerald-400 shadow-md space-y-2 text-xs">
          <h3 className="text-sm font-bold text-emerald-950">سجلات التقفيل المنشأة</h3>
          {lastRecords.map(r => (
            <div key={r.id} className="font-mono text-emerald-900">
              {r.companyName} — شيت {r.sheetNumber} — {r.ordersCount} أوردر — صافي الشركة {fmt(r.companyDue)}{' '}
              ج.م — بتاريخ {String(r.closedAt).slice(0, 10)}
            </div>
          ))}
        </div>
      )}

      {preview?.companies.map(block => {
        const key = `${block.companyName}`;
        const isClosed = block.isFullyClosed;
        const expanded = expandedCompany === key;
        return (
          <div key={key} className="bg-[#f8f8f6] rounded-lg border border-zinc-200 shadow-sm overflow-hidden">
            <div className="p-4 flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200">
              <div className="flex items-center gap-3">
                <h3 className="text-sm font-bold text-zinc-900">{block.companyName}</h3>
                {isClosed ? (
                  <>
                    <span className="px-2.5 py-1 bg-zinc-700 text-white rounded text-[11px] font-bold">
                      مغلقة
                    </span>
                    {block.closedRecord &&
                      (block.closedRecord as { rulesVersion?: string }).rulesVersion !== 'v2' && (
                        <span className="px-2.5 py-1 bg-zinc-100 text-zinc-500 border border-zinc-300 rounded text-[11px] font-bold">
                          سجل قديم (v1) — محفوظ كما هو ولا يُعاد حسابه
                        </span>
                      )}
                  </>
                ) : (
                  <span className="px-2.5 py-1 bg-amber-100 text-amber-900 rounded text-[11px] font-bold">
                    بانتظار التقفيل
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setExpandedCompany(expanded ? null : key)}
                  className="text-blue-700 underline underline-offset-2 text-xs font-bold"
                >
                  {expanded ? 'إخفاء الأوردرات' : `عرض الأوردرات (${block.ordersCount})`}
                </button>
              </div>
              {!isClosed && mode === 'sheet' && (
                <button
                  type="button"
                  onClick={() => void handleClose(block, block.sheetNumbers)}
                  disabled={isClosing}
                  className="px-5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-md text-xs font-bold transition-all disabled:opacity-50"
                >
                  {isClosing ? 'جاري التقفيل...' : `تقفيل ${block.companyName}`}
                </button>
              )}
            </div>

            <div className="p-4 space-y-4">
              <BlockFigures block={block} />

              {block.couriers.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full text-right text-xs">
                    <thead className="bg-[#efefec] text-zinc-700 font-bold">
                      <tr>
                        <th className="p-2.5">المندوب</th>
                        <th className="p-2.5 text-center">الأوردرات</th>
                        <th className="p-2.5 text-center">المستحق له</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-200">
                      {block.couriers.map(c => (
                        <tr key={c.courierId || c.courierName} className="hover:bg-[#fbfbfa]">
                          <td className="p-2.5 font-bold text-zinc-800">{c.courierName}</td>
                          <td className="p-2.5 text-center font-mono">{c.count}</td>
                          <td className="p-2.5 text-center font-mono font-bold text-amber-700">
                            {fmt(c.payout)} ج.م
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {expanded && (
                <div className="overflow-x-auto max-h-72 border border-zinc-200 rounded-lg">
                  <table className="w-full text-right text-xs">
                    <thead className="bg-[#efefec] text-zinc-700 font-bold sticky top-0">
                      <tr>
                        <th className="p-2.5">البوليصة</th>
                        <th className="p-2.5">العميل</th>
                        <th className="p-2.5 text-center">المحصل</th>
                        <th className="p-2.5 text-center">الحالة</th>
                        <th className="p-2.5">المندوب</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-200">
                      {(block.orders || []).map(o => (
                        <tr key={o.id} className="hover:bg-[#fbfbfa]">
                          <td className="p-2.5 font-mono font-semibold">{o.waybill}</td>
                          <td className="p-2.5 font-bold">{o.customerName}</td>
                          <td className="p-2.5 text-center font-mono font-bold">
                            {fmt(o.collectedAmount ?? 0)}
                          </td>
                          <td className="p-2.5 text-center font-bold">{o.status}</td>
                          <td className="p-2.5">{o.courierName || '-'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
};
