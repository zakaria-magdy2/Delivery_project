import React, { useState, useMemo } from 'react';
import type { OrderItem, CompanyItem, CourierItem } from '../../types';
import { sanitizeInput } from '../../security/sanitizer';
import { exportReturnsToExcel } from '../../services/excelService';
import {
  isActuallyReturned,
  needsReturnReview,
  getReturnDateStr,
  getOfficeReceiptDate,
  getArchivePrice,
  sumArchivePrices,
} from '../../services/returnArchive';

interface ArchivePageProps {
  archiveOrders: OrderItem[];
  companies: CompanyItem[];
  couriers: CourierItem[];
  onViewDetails: (orderId: string) => void;
}

// أرشيف المرتجعات: سجل تاريخي للأوردرات المرتجعة فعليا لشركاتها فقط.
// العضوية = الحالة النهائية RETURNED_TO_SENDER (المصدر: /orders?status=RETURNED_TO_SENDER
// خادميا، وmoveReturnedToArchive محليا) — CR/CANCELLED/المعلق لا يدخل إطلاقا.
export const ArchivePage: React.FC<ArchivePageProps> = ({
  archiveOrders,
  companies: _companies,
  couriers: _couriers,
  onViewDetails,
}) => {
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [filterCompany, setFilterCompany] = useState<string>('ALL');
  const [filterFromDate, setFilterFromDate] = useState<string>('');
  const [filterToDate, setFilterToDate] = useState<string>('');

  // دفاع إضافي: أي صف تسرب من مخزن قديم بغير الحالة النهائية يُستبعد هنا
  const returnedOrders = useMemo(() => archiveOrders.filter(isActuallyReturned), [archiveOrders]);

  const companyNames = useMemo(() => {
    return [...new Set(returnedOrders.map(o => o.companyName).filter(Boolean))];
  }, [returnedOrders]);

  const sanitizedQuery = sanitizeInput(searchQuery).toLowerCase();

  const filtered = useMemo(() => {
    return returnedOrders.filter(o => {
      // فلتر الشركة
      if (filterCompany !== 'ALL' && o.companyName !== filterCompany) return false;

      // فلتر الفترة على تاريخ الإرجاع الفعلي — بلا تاريخ مثبت لا يمكن
      // إثبات الانتماء للفترة فيُستبعد عند تفعيل الفلتر فقط
      const d = getReturnDateStr(o);
      if ((filterFromDate || filterToDate) && !d) return false;
      if (filterFromDate && d && d < filterFromDate) return false;
      if (filterToDate && d && d > filterToDate) return false;

      // البحث: البوليصة أو العميل أو الهاتف فقط
      if (sanitizedQuery) {
        if (
          !o.waybill.toLowerCase().includes(sanitizedQuery) &&
          !o.customerName.toLowerCase().includes(sanitizedQuery) &&
          !o.phone.includes(sanitizedQuery)
        )
          return false;
      }
      return true;
    });
  }, [returnedOrders, filterCompany, filterFromDate, filterToDate, sanitizedQuery]);

  // إجمالي أسعار المعروض فقط — كل أوردر مرة واحدة
  const totalPrice = useMemo(() => sumArchivePrices(filtered), [filtered]);
  const reviewCount = useMemo(() => filtered.filter(needsReturnReview).length, [filtered]);

  const hasFilters = searchQuery || filterCompany !== 'ALL' || filterFromDate || filterToDate;

  const handleExport = async () => {
    exportReturnsToExcel(filtered, 'أرشيف_المرتجعات');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-zinc-900">أرشيف المرتجعات</h2>
          <p className="text-xs text-zinc-500 mt-0.5">
            سجل تاريخي للأوردرات المرتجعة فعليا إلى شركاتها ({returnedOrders.length}) — بتفاصيلها
            وتواريخ إرجاعها الأصلية
          </p>
        </div>
      </div>

      {/* شريط البحث والفلاتر */}
      <div className="bg-[#f8f8f6] p-5 rounded-lg border border-zinc-200 shadow-sm flex flex-wrap items-center gap-4 text-xs font-bold">
        <input
          type="text"
          autoFocus
          value={searchQuery}
          onChange={e => setSearchQuery(e.target.value)}
          placeholder="ابحث برقم البوليصة أو اسم العميل أو الهاتف..."
          className="flex-1 min-w-[250px] bg-[#fbfbfa] border border-zinc-300 text-zinc-900 px-4 py-2.5 rounded-lg focus:outline-none focus:ring-2 focus:ring-zinc-600"
        />

        <div className="flex items-center gap-2">
          <span className="text-zinc-600">الشركة:</span>
          <select
            value={filterCompany}
            onChange={e => setFilterCompany(e.target.value)}
            className="border rounded-md px-3 py-2 bg-[#fbfbfa] text-zinc-800"
          >
            <option value="ALL">كل الشركات</option>
            {companyNames.map(s => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-zinc-600">الإرجاع من:</span>
          <input
            type="date"
            value={filterFromDate}
            onChange={e => setFilterFromDate(e.target.value)}
            className="border rounded-md px-2.5 py-1.5 bg-[#fbfbfa] font-mono text-zinc-800"
          />
          <span>إلى:</span>
          <input
            type="date"
            value={filterToDate}
            onChange={e => setFilterToDate(e.target.value)}
            className="border rounded-md px-2.5 py-1.5 bg-[#fbfbfa] font-mono text-zinc-800"
          />
        </div>

        {hasFilters && (
          <button
            onClick={() => {
              setSearchQuery('');
              setFilterCompany('ALL');
              setFilterFromDate('');
              setFilterToDate('');
            }}
            className="text-rose-600 underline font-bold px-2"
          >
            إعادة تعيين
          </button>
        )}
      </div>

      {/* ملخص إجمالي الأسعار المعروضة */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs font-bold">
        <div className="bg-[#f8f8f6] p-4 rounded-lg border border-zinc-200 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-zinc-500 block">مرتجعات معروضة</span>
            <span className="text-lg font-mono text-zinc-900 font-bold">{filtered.length} أوردر</span>
          </div>
          {filtered.length > 0 && (
            <button
              onClick={handleExport}
              className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded text-xs font-bold transition-all shadow-sm"
            >
              تصدير إكسيل (.xlsx)
            </button>
          )}
        </div>

        <div className="bg-[#f8f8f6] p-4 rounded-lg border border-zinc-200 shadow-sm">
          <span className="text-zinc-500 block">إجمالي أسعار الأوردرات المعروضة</span>
          <span className="text-lg font-mono text-zinc-800 font-bold">
            {totalPrice.toLocaleString()} ج.م
          </span>
        </div>

        <div className="bg-[#f8f8f6] p-4 rounded-lg border border-zinc-200 shadow-sm">
          <span className="text-zinc-500 block">تحتاج مراجعة (بلا دليل إرجاع مثبت)</span>
          <span
            className={`text-lg font-mono font-bold ${reviewCount > 0 ? 'text-amber-700' : 'text-zinc-800'}`}
          >
            {reviewCount} أوردر
          </span>
        </div>
      </div>

      {/* جدول الأرشيف */}
      {filtered.length === 0 ? (
        <div className="bg-[#f8f8f6] p-8 rounded-lg border text-center text-zinc-400 text-xs font-bold">
          {returnedOrders.length === 0
            ? 'لا توجد مرتجعات مؤرشفة حتى الآن.'
            : 'لا توجد نتائج مطابقة لشروط البحث.'}
        </div>
      ) : (
        <div className="bg-[#f8f8f6] rounded-lg border border-zinc-200 shadow-sm overflow-hidden">
          <div className="overflow-x-auto max-h-[500px]">
            <table className="w-full text-right text-xs">
              <thead className="bg-gray-100 text-zinc-700 font-bold sticky top-0">
                <tr>
                  <th className="p-3">البوليصة</th>
                  <th className="p-3">الحالة</th>
                  <th className="p-3">العميل</th>
                  <th className="p-3">الشركة</th>
                  <th className="p-3 text-center">سعر الأوردر</th>
                  <th className="p-3 text-center">استلام المكتب</th>
                  <th className="p-3 text-center">الحالة قبل الإرجاع</th>
                  <th className="p-3 text-center">تاريخ الإرجاع</th>
                  <th className="p-3">منفذ الإرجاع</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200">
                {filtered.map(o => {
                  const returnStamp = o.returnedAt || o.returnedDate || '';
                  const receipt = getOfficeReceiptDate(o);
                  const flagged = needsReturnReview(o);
                  return (
                    <tr key={o.id} className="hover:bg-[#fbfbfa]">
                      <td className="p-3 font-mono font-semibold text-zinc-800">
                        <button
                          onClick={() => onViewDetails(o.id)}
                          className="hover:text-blue-600 underline underline-offset-2 decoration-dotted cursor-pointer"
                        >
                          {o.waybill}
                        </button>
                      </td>
                      <td className="p-3 font-bold">
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-50 text-rose-800 border border-rose-200">
                          مرتجع للشركة
                        </span>
                        {flagged && (
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 mr-1">
                            يحتاج مراجعة
                          </span>
                        )}
                      </td>
                      <td className="p-3">
                        <div className="font-bold">{o.customerName}</div>
                        <div className="font-mono text-[11px] text-zinc-400">{o.phone}</div>
                      </td>
                      <td className="p-3">
                        <div className="font-bold text-zinc-900">{o.companyName || '-'}</div>
                      </td>
                      <td className="p-3 text-center font-mono font-bold text-zinc-900">
                        {getArchivePrice(o).toLocaleString()}
                      </td>
                      <td className="p-3 text-center font-mono text-zinc-600">{receipt || '-'}</td>
                      <td className="p-3 text-center">
                        <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-zinc-100 text-zinc-700">
                          {o.previousStatus || '-'}
                        </span>
                      </td>
                      <td className="p-3 text-center font-mono text-zinc-700">
                        {returnStamp ? (
                          <>
                            <div>{returnStamp.slice(0, 10)}</div>
                            {returnStamp.includes(' ') && (
                              <div className="text-[10px] text-zinc-400">
                                {returnStamp.split(' ').slice(1).join(' ')}
                              </div>
                            )}
                          </>
                        ) : (
                          '-'
                        )}
                      </td>
                      <td className="p-3 text-zinc-600 font-medium">{o.returnedBy || '-'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
