import React, { useState } from 'react';
import ExcelJS from 'exceljs';
import type { CompanyItem, OrderItem, ColumnMapping } from '../../types';
import { DEFAULT_COLUMN_MAPPING } from '../../types';
import { sanitizeWaybill, sanitizeInput, sanitizeNumber } from '../../security/sanitizer';
import { getTodayDateStr, formatArabicDateTime } from '../../utils/dateUtils';
import { playBeep } from '../../services/soundService';
import { logger } from '../../utils/logger';
import { ColumnMapper, autoDetectMapping } from '../../components/common/ColumnMapper';

interface PickupPageProps {
  companies: CompanyItem[];
  zones: string[];
  currentUser: string;
  onImportOrders: (
    newOrders: OrderItem[],
    companyName?: string
  ) => Promise<{ added: number; updated: number; skipped: number; errors: string[] }>;
}

export const PickupPage: React.FC<PickupPageProps> = ({ companies, zones, currentUser, onImportOrders }) => {
  const [selectedCompanyId, setSelectedCompanyId] = useState<string>(companies[0]?.id || '');
  // بلا منطقة افتراضية صامتة — يجب اختيار منطقة حقيقية صراحة قبل الحفظ
  const [defaultZone, setDefaultZone] = useState<string>('');
  const [parsedPreview, setParsedPreview] = useState<OrderItem[]>([]);
  const [fileName, setFileName] = useState<string>('');
  const [excelHeaders, setExcelHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<Record<string, unknown>[]>([]);
  const [stableIds, setStableIds] = useState<string[]>([]);
  const [columnMapping, setColumnMapping] = useState<ColumnMapping>(DEFAULT_COLUMN_MAPPING);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const selectedCompany = companies.find(c => c.id === selectedCompanyId);
  const selectedCompanyName = selectedCompany?.name;
  const selectedCompanyCommission = selectedCompany?.commission;

  const applyMapping = React.useCallback(
    (
      rows: Record<string, unknown>[],
      mapping: ColumnMapping,
      compName: string,
      now: string,
      timeStr: string,
      fileNameStr: string,
      ids: string[]
    ): OrderItem[] => {
      return rows.map((r, idx) => {
        const get = (key: keyof ColumnMapping): string => {
          const col = mapping[key];
          return col ? String(r[col] || '') : '';
        };
        const rawWaybill = get('waybill');
        const cleanWaybill = rawWaybill ? sanitizeWaybill(rawWaybill) : `WB-${ids[idx]}`;
        return {
          id: ids[idx],
          waybill: cleanWaybill,
          companyId: selectedCompanyId,
          companyName: compName,
          pieceCount: Number(get('pieceCount')) || undefined,
          description: sanitizeInput(get('description')) || undefined,
          notes: sanitizeInput(get('notes')) || undefined,
          companyCommission: selectedCompanyCommission ?? 0,
          addedAt: timeStr,
          customerName: sanitizeInput(get('customerName')) || 'عميل نقدي',
          phone: sanitizeInput(get('phone')) || '01000000000',
          address: sanitizeInput(get('address')) || 'الفرع',
          // المنطقة من القائمة الافتراضية فقط — لا عمود منطقة في الاستيراد
          zone: defaultZone,
          senderName: sanitizeInput(get('senderName')) || compName,
          packageType: sanitizeInput(get('packageType')) || 'طرد مغلق',
          allowOpen: true,
          codAmount: sanitizeNumber(get('codAmount'), 0),
          status: 'BL' as const,
          shippingDate: now,
          timeline: [
            {
              title: `استلام بيك أب (${compName})`,
              time: timeStr,
              user: currentUser,
              notes: `تم رفع شيت البيك أب من ملف [${fileNameStr}] — برانش ديلفريد`,
            },
          ],
        };
      });
    },
    [selectedCompanyId, selectedCompanyCommission, defaultZone, currentUser]
  );

  React.useEffect(() => {
    if (rawRows.length === 0) return;
    const compName = selectedCompanyName || 'شركة غير محددة';
    const now = getTodayDateStr();
    const timeStr = formatArabicDateTime();
    setParsedPreview(applyMapping(rawRows, columnMapping, compName, now, timeStr, fileName, stableIds));
  }, [applyMapping, columnMapping, fileName, rawRows, selectedCompanyName, stableIds]);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setFeedback(null);
    const reader = new FileReader();
    reader.onload = async evt => {
      try {
        const buffer = evt.target?.result as ArrayBuffer;
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(buffer);
        const ws = wb.worksheets[0];
        if (!ws) {
          setFeedback({ type: 'error', text: 'الملف المرفوع لا يحتوي على أي شيت' });
          return;
        }
        const cellToValue = (value: ExcelJS.CellValue): unknown => {
          if (value === null || value === undefined) return '';
          if (value instanceof Date) {
            const y = value.getFullYear();
            const m = String(value.getMonth() + 1).padStart(2, '0');
            const d = String(value.getDate()).padStart(2, '0');
            return `${y}-${m}-${d}`;
          }
          if (typeof value === 'object') {
            const obj = value as {
              text?: unknown;
              result?: unknown;
              richText?: Array<{ text?: unknown }>;
            };
            if (typeof obj.text === 'string') return obj.text;
            if (Array.isArray(obj.richText)) return obj.richText.map(p => String(p.text ?? '')).join('');
            if (obj.result !== undefined && obj.result !== null)
              return cellToValue(obj.result as ExcelJS.CellValue);
            return '';
          }
          return value;
        };
        const parsedHeaders: string[] = [];
        ws.getRow(1).eachCell((cell, col) => {
          parsedHeaders[col - 1] = String(cellToValue(cell.value) ?? '').trim();
        });
        const rawParsedRows: Record<string, unknown>[] = [];
        ws.eachRow((row, rowNumber) => {
          if (rowNumber === 1) return;
          const rec: Record<string, unknown> = {};
          row.eachCell((cell, col) => {
            const h = parsedHeaders[col - 1];
            if (h) rec[h] = cellToValue(cell.value);
          });
          rawParsedRows.push(rec);
        });
        if (!rawParsedRows || rawParsedRows.length === 0) {
          setFeedback({ type: 'error', text: 'الملف المرفوع فارغ ولا يحتوي على صفوف بيانات' });
          return;
        }

        // تنظيف أسماء الأعمدة وقص المسافات الزائدة
        const rows = rawParsedRows.map(row => {
          const cleanRow: Record<string, unknown> = {};
          for (const key of Object.keys(row)) {
            cleanRow[key.trim()] = row[key];
          }
          return cleanRow;
        });

        const headers = Object.keys(rows[0]);
        setExcelHeaders(headers);
        setRawRows(rows);
        const ids = rows.map((_, idx) => `ord-${Date.now()}-${idx}`);
        setStableIds(ids);
        const compName = selectedCompany?.name || 'شركة غير محددة';
        const now = getTodayDateStr();
        const timeStr = formatArabicDateTime();
        const detected = autoDetectMapping(headers, rows);
        setColumnMapping(detected);
        const newOrders = applyMapping(rows, detected, compName, now, timeStr, file.name, ids);
        setParsedPreview(newOrders);
        setFeedback({
          type: 'success',
          text: `تمت قراءة ${newOrders.length} بوليصة بنجاح — اضغط على زر "تأكيد استلام الشحنات وتخزينها بالفرع" بالأسفل لإضافتها للسيستم`,
        });
        playBeep('success');
      } catch (err) {
        logger.error('Failed to parse Excel file', err);
        setFeedback({ type: 'error', text: 'حدث خطأ أثناء قراءة ملف الإكسيل. تأكد من صحة صيغة الملف.' });
        playBeep('error');
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const handleMappingChange = (newMapping: ColumnMapping) => {
    setColumnMapping(newMapping);
    if (rawRows.length > 0) {
      const compName = selectedCompany?.name || 'شركة غير محددة';
      const now = getTodayDateStr();
      const timeStr = formatArabicDateTime();
      setParsedPreview(applyMapping(rawRows, newMapping, compName, now, timeStr, fileName, stableIds));
    }
  };

  const [importing, setImporting] = useState(false);

  const handleConfirmImport = async () => {
    if (parsedPreview.length === 0 || importing) return;
    if (!defaultZone.trim()) {
      setFeedback({ type: 'error', text: 'اختر المنطقة صراحة — لا تُستخدم منطقة افتراضية تلقائيا' });
      playBeep('error');
      return;
    }
    setImporting(true);
    const compName = selectedCompany?.name || 'شركة عامة';
    try {
      const report = await onImportOrders(parsedPreview, compName);
      const parts = [`استلام ${report.added} شحنة جديدة`];
      if (report.updated > 0) parts.push(`تحديث ${report.updated} بيانات`);
      if (report.skipped > 0) parts.push(`تخطي ${report.skipped} مكررة/محمية`);
      setFeedback({
        type: 'success',
        text: `${parts.join(' — ')} تحت حساب [${compName}]${report.errors.length > 0 ? ` — أول ملاحظة: ${report.errors[0]}` : ''}`,
      });
      setParsedPreview([]);
      setRawRows([]);
      setExcelHeaders([]);
      setFileName('');
      playBeep('success');
    } catch (err) {
      logger.error('Failed to import orders:', err);
      setFeedback({
        type: 'error',
        text: `فشل حفظ الأوردرات في السيرفر: ${err instanceof Error ? err.message : 'خطأ غير معروف'}. تأكد أن السيرفر شغال.`,
      });
      playBeep('error');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-zinc-900">رفع شيتات البيك أب واستلام المخزن</h2>
        <p className="text-xs text-zinc-500 mt-0.5">
          ارفع شيت البيك أب المستلم من أي شركة (كعبو، لو شيكت، تليجراف، ماجيكس...) لربط كل شحنة بأكونت شركتها
          وتأكيد استلام الفرع
        </p>
      </div>

      {feedback && (
        <div
          className={`p-4 rounded-lg text-xs font-bold ${feedback.type === 'success' ? 'bg-emerald-50 text-emerald-900 border border-emerald-300' : 'bg-rose-50 text-rose-900 border border-rose-300'}`}
        >
          {feedback.text}
        </div>
      )}

      <div className="bg-[#f8f8f6] p-6 rounded-lg border border-zinc-200 shadow-sm space-y-6">
        <h3 className="text-sm font-bold text-zinc-800 border-b pb-2">بيانات شيت البيك أب والاستلام:</h3>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs font-bold">
          <div>
            <label className="block text-zinc-700 mb-1">حدد الشركة المالكة للبيك أب:</label>
            <select
              value={selectedCompanyId}
              onChange={e => setSelectedCompanyId(e.target.value)}
              className="w-full bg-[#fbfbfa] border border-zinc-300 p-2.5 rounded-md font-bold text-zinc-900"
            >
              {companies.map(c => (
                <option key={c.id} value={c.id}>
                  {c.name} {c.code ? `(${c.code})` : ''} — عمولة {c.commission ?? 0} ج.م
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block font-bold text-zinc-700 mb-1.5">المنطقة (اختيار صريح مطلوب):</label>
            <select
              value={defaultZone}
              onChange={e => setDefaultZone(e.target.value)}
              className="w-full bg-[#fbfbfa] border border-zinc-300 p-2.5 rounded-md font-bold text-zinc-800"
            >
              <option value="">-- اختر المنطقة --</option>
              {zones.map(z => (
                <option key={z} value={z}>
                  {z}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* مساحة رفع الملف */}
        <div className="border-2 border-dashed border-zinc-300 rounded-lg p-8 text-center bg-[#fbfbfa] hover:bg-[#efefec] transition-colors">
          <input
            type="file"
            id="excelFileInput"
            accept=".xlsx, .xls, .csv"
            onChange={handleFileUpload}
            className="hidden"
          />
          <label htmlFor="excelFileInput" className="cursor-pointer space-y-2 block">
            <div className="w-12 h-12 rounded-lg bg-blue-100 text-blue-600 flex items-center justify-center mx-auto text-xl font-semibold"></div>
            <div className="text-xs font-bold text-zinc-800">
              {fileName
                ? `الملف المحدد: ${fileName}`
                : 'اضغط هنا لاختيار شيت الإكسيل المستلم من الشركة (.xlsx / .xls)'}
            </div>
            <div className="text-[11px] text-zinc-400">
              يقبل أي تسمية أعمدة — يمكنك تعيينها يدوياً أو يُكشف تلقائياً
            </div>
          </label>
        </div>

        {excelHeaders.length > 0 && (
          <ColumnMapper
            excelHeaders={excelHeaders}
            mapping={columnMapping}
            onMappingChange={handleMappingChange}
            companyId={selectedCompanyId}
            sampleRows={rawRows}
          />
        )}

        {parsedPreview.length > 0 && (
          <div className="space-y-4 pt-4 border-t">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <span className="text-xs font-bold text-zinc-800">
                معاينة الشحنات المستلمة ({parsedPreview.length} شحنة) — ستسجل بحالة (برانش ديلفريد BL) وتصبح
                فوراً من أرصدة الفرع:
              </span>

              <button
                type="button"
                onClick={handleConfirmImport}
                disabled={importing}
                className="px-8 py-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-semibold text-xs shadow-lg transition-all disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {importing ? 'جاري الحفظ في السيرفر...' : 'تأكيد استلام الشحنات وتخزينها بالفرع'}
              </button>
            </div>

            <div className="overflow-x-auto max-h-80 border border-zinc-200 rounded-lg text-xs">
              <table className="w-full text-right">
                <thead className="bg-[#efefec] text-zinc-700 font-bold sticky top-0">
                  <tr>
                      <th className="p-2.5">البوليصة</th>
                      <th className="p-2.5">الشركة الراعية</th>
                      <th className="p-2.5">العميل</th>
                      <th className="p-2.5">الهاتف</th>
                      <th className="p-2.5">العنوان</th>
                      <th className="p-2.5 text-center">المبلغ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200">
                  {parsedPreview.slice(0, 50).map((o, idx) => (
                    <tr key={idx} className="hover:bg-[#fbfbfa]">
                      <td className="p-2.5 font-mono font-semibold text-zinc-800">{o.waybill}</td>
                      <td className="p-2.5 font-bold text-zinc-800">{o.companyName}</td>
                      <td className="p-2.5 font-bold">{o.customerName}</td>
                          <td className="p-2.5 font-mono">{o.phone}</td>
                          <td className="p-2.5 text-zinc-600 truncate max-w-xs">{o.address}</td>
                          <td className="p-2.5 text-center font-mono font-bold text-zinc-900">{o.codAmount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {parsedPreview.length > 50 && (
              <p className="text-[11px] text-zinc-500 text-center">
                ... تم عرض أول 50 بوليصة فقط في المعاينة
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
