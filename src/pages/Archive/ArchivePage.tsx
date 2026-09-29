import React, { useState, useMemo } from 'react';
import type { OrderItem } from '../../types';
import { sanitizeInput } from '../../security/sanitizer';
import { exportSettlementToExcel, exportReturnsToExcel } from '../../services/excelService';

interface ArchivePageProps {
  archiveOrders: OrderItem[];
  onViewDetails: (orderId: string) => void;
}

type ArchiveFilterType = 'ALL' | 'COLLECTED' | 'RETURNED';

export const ArchivePage: React.FC<ArchivePageProps> = ({ archiveOrders, onViewDetails }) => {
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [filterType, setFilterType] = useState<ArchiveFilterType>('ALL');
  const [filterSender, setFilterSender] = useState<string>('ALL');
  const [filterFromDate, setFilterFromDate] = useState<string>('');
  const [filterToDate, setFilterToDate] = useState<string>('');

  const senders = useMemo(() => {
    return [...new Set(archiveOrders.map(o => o.companyName || o.senderName).filter(Boolean))];
  }, [archiveOrders]);

  const sanitizedQuery = sanitizeInput(searchQuery).toLowerCase();

  const getDateStr = (o: OrderItem): string => {
    if (o.status === 'COLLECTED') {
      return (o.settledAt || o.deliveredAt || o.shippingDate || '').slice(0, 10);
    }
    return (o.returnedDate || o.returnedAt || '').slice(0, 10);
  };

  const filtered = useMemo(() => {
    return archiveOrders.filter(o => {
      // Type filter
      if (filterType === 'COLLECTED' && o.status !== 'COLLECTED') return false;
      if (
        filterType === 'RETURNED' &&
        o.status !== 'RETURNED_TO_SENDER' &&
        o.status !== 'CR' &&
        o.status !== 'CANCELLED'
      )
        return false;

      // Sender filter
      if (filterSender !== 'ALL' && o.companyName !== filterSender && o.senderName !== filterSender)
        return false;

      // Date filter
      const d = getDateStr(o);
      if (filterFromDate && d && d < filterFromDate) return false;
      if (filterToDate && d && d > filterToDate) return false;

      // Search query
      if (sanitizedQuery) {
        if (
          !o.waybill.toLowerCase().includes(sanitizedQuery) &&
          !(o.reverseWaybill || '').toLowerCase().includes(sanitizedQuery) &&
          !o.customerName.toLowerCase().includes(sanitizedQuery) &&
          !o.phone.includes(sanitizedQuery) &&
          !(o.senderName || '').toLowerCase().includes(sanitizedQuery) &&
          !(o.companyName || '').toLowerCase().includes(sanitizedQuery) &&
          !(o.merchantCode || '').toLowerCase().includes(sanitizedQuery)
        )
          return false;
      }
      return true;
    });
  }, [archiveOrders, filterType, filterSender, filterFromDate, filterToDate, sanitizedQuery]);

  const collectedCount = archiveOrders.filter(o => o.status === 'COLLECTED').length;
  const returnedCount = archiveOrders.filter(
    o => o.status === 'RETURNED_TO_SENDER' || o.status === 'CR' || o.status === 'CANCELLED'
  ).length;

  const totalCOD = filtered.reduce((sum, o) => sum + (Number(o.codAmount) || 0), 0);
  const totalCollectedAmount = filtered
    .filter(o => o.status === 'COLLECTED')
    .reduce(
      (sum, o) =>
        sum +
        (Number(o.collectedAmount ?? (o.subStatus === 'SHIPPING_ONLY' ? o.shippingFee : o.codAmount)) || 0),
      0
    );

  const hasFilters =
    searchQuery || filterType !== 'ALL' || filterSender !== 'ALL' || filterFromDate || filterToDate;

  const handleExport = () => {
    if (filterType === 'COLLECTED') {
      exportSettlementToExcel(filtered, new Map(), 'أرشيف_الحسابات_الموردة');
    } else {
      exportReturnsToExcel(filtered, 'أرشيف_الشحنات');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-zinc-900">أرشيف الشحنات المكتملة</h2>
          <p className="text-xs text-zinc-500 mt-0.5">
            سجل دائم للشحنات المورّدة حسابياً للشركات (COLLECTED) والشحنات المرتجعة (RETURNED) — محفوظة وموثقة
            بتواريخها
          </p>
        </div>

        {/* أزرار التبويب لنوع الأرشيف */}
        <div className="flex bg-zinc-200 p-1.5 rounded-lg text-xs font-bold self-start sm:self-auto">
          <button
            onClick={() => setFilterType('ALL')}
            className={`px-3.5 py-1.5 rounded-md transition-all ${
              filterType === 'ALL' ? 'bg-zinc-800 text-zinc-100 shadow' : 'text-zinc-700 hover:text-zinc-900'
            }`}
          >
            الكل ({archiveOrders.length})
          </button>
          <button
            onClick={() => setFilterType('COLLECTED')}
            className={`px-3.5 py-1.5 rounded-md transition-all ${
              filterType === 'COLLECTED'
                ? 'bg-zinc-800 text-zinc-100 shadow'
                : 'text-zinc-700 hover:text-zinc-900'
            }`}
          >
            الحسابات المورّدة ({collectedCount})
          </button>
          <button
            onClick={() => setFilterType('RETURNED')}
            className={`px-3.5 py-1.5 rounded-md transition-all ${
              filterType === 'RETURNED'
                ? 'bg-zinc-800 text-zinc-100 shadow'
                : 'text-zinc-700 hover:text-zinc-900'
            }`}
          >
            المرتجعات ({returnedCount})
          </button>
        </div>
      </div>

      {/* شريط البحث والفلاتر */}
      <div className="bg-[#f8f8f6] p-5 rounded-lg border border-zinc-200 shadow-sm flex flex-wrap items-center gap-4 text-xs font-bold">
        <input
          type="text"
          autoFocus
          value={searchQuery}
          onChange={e => setSearchQuery(e.target.value)}
          placeholder="ابحث في الأرشيف برقم البوليصة أو البوليصة العكسية أو اسم العميل أو الهاتف..."
          className="flex-1 min-w-[250px] bg-[#fbfbfa] border border-zinc-300 text-zinc-900 px-4 py-2.5 rounded-lg focus:outline-none focus:ring-2 focus:ring-zinc-600"
        />

        <div className="flex items-center gap-2">
          <span className="text-zinc-600">الشركة:</span>
          <select
            value={filterSender}
            onChange={e => setFilterSender(e.target.value)}
            className="border rounded-md px-3 py-2 bg-[#fbfbfa] text-zinc-800"
          >
            <option value="ALL">كل الشركات</option>
            {senders.map(s => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-zinc-600">من:</span>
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
              setFilterType('ALL');
              setFilterSender('ALL');
              setFilterFromDate('');
              setFilterToDate('');
            }}
            className="text-rose-600 underline font-bold px-2"
          >
            إعادة تعيين
          </button>
        )}
      </div>

      {/* كروت الإحصائيات للأرشيف */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs font-bold">
        <div className="bg-[#f8f8f6] p-4 rounded-lg border border-zinc-200 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-zinc-500 block">إجمالي الشحنات المعروضة</span>
            <span className="text-lg font-mono text-zinc-900 font-bold">{filtered.length} شحنة</span>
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
          <span className="text-zinc-500 block">إجمالي مبالغ الـ COD</span>
          <span className="text-lg font-mono text-zinc-800 font-bold">{totalCOD.toLocaleString()} ج.م</span>
        </div>

        <div className="bg-[#f8f8f6] p-4 rounded-lg border border-zinc-200 shadow-sm">
          <span className="text-zinc-500 block">إجمالي المحصل للحسابات المورّدة</span>
          <span className="text-lg font-mono text-blue-700 font-bold">
            {totalCollectedAmount.toLocaleString()} ج.م
          </span>
        </div>
      </div>

      {/* جدول الأرشيف */}
      {filtered.length === 0 ? (
        <div className="bg-[#f8f8f6] p-8 rounded-lg border text-center text-zinc-400 text-xs font-bold">
          {archiveOrders.length === 0
            ? 'لا توجد شحنات بالأرشيف حتى الآن.'
            : 'لا توجد نتائج مطابقة لشروط البحث.'}
        </div>
      ) : (
        <div className="bg-[#f8f8f6] rounded-lg border border-zinc-200 shadow-sm overflow-hidden">
          <div className="overflow-x-auto max-h-[500px]">
            <table className="w-full text-right text-xs">
              <thead className="bg-gray-100 text-zinc-700 font-bold sticky top-0">
                <tr>
                  <th className="p-3">البوليصة</th>
                  <th className="p-3">نوع العملية بالأرشيف</th>
                  <th className="p-3">العميل</th>
                  <th className="p-3">الشركة الراسلة</th>
                  <th className="p-3">المنطقة</th>
                  <th className="p-3 text-center">المطلوب (COD)</th>
                  <th className="p-3 text-center">المحصل الفعلي</th>
                  <th className="p-3 text-center">تاريخ التوثيق</th>
                  <th className="p-3">بواسطة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200">
                {filtered.map(o => {
                  const isCollected = o.status === 'COLLECTED';
                  const actionDate = isCollected
                    ? o.settledAt || o.deliveredAt || o.shippingDate || '-'
                    : o.returnedAt || o.returnedDate || '-';
                  const userBy = isCollected ? o.settledBy || '-' : o.returnedBy || '-';
                  const collectedVal =
                    Number(
                      o.collectedAmount ?? (o.subStatus === 'SHIPPING_ONLY' ? o.shippingFee : o.codAmount)
                    ) || 0;

                  return (
                    <tr key={o.id} className="hover:bg-[#fbfbfa]">
                      <td className="p-3 font-mono font-semibold text-zinc-800">
                        <button
                          onClick={() => onViewDetails(o.id)}
                          className="hover:text-blue-600 underline underline-offset-2 decoration-dotted cursor-pointer"
                        >
                          {o.waybill}
                        </button>
                        {o.reverseWaybill && (
                          <span className="block text-[10px] text-zinc-400 font-mono">
                            عكسية: {o.reverseWaybill}
                          </span>
                        )}
                      </td>
                      <td className="p-3 font-bold">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            isCollected
                              ? 'bg-sky-50 text-sky-800 border border-sky-200'
                              : 'bg-rose-50 text-rose-800 border border-rose-200'
                          }`}
                        >
                          {isCollected ? 'حساب مورّد للشركة' : 'طرد مرتجع للشركة'}
                        </span>
                        {o.subStatus && (
                          <span className="text-[10px] text-zinc-500 mr-1.5">
                            (
                            {o.subStatus === 'EXCHANGE'
                              ? 'استبدال'
                              : o.subStatus === 'PARTIAL'
                                ? 'تسليم جزئي'
                                : o.subStatus === 'SHIPPING_ONLY'
                                  ? 'شحن فقط'
                                  : 'تسليم كامل'}
                            )
                          </span>
                        )}
                      </td>
                      <td className="p-3 font-bold">{o.customerName}</td>
                      <td className="p-3">
                        <div className="font-bold text-zinc-900">{o.companyName || o.senderName || '-'}</div>
                      </td>
                      <td className="p-3 text-zinc-600">{o.zone}</td>
                      <td className="p-3 text-center font-mono font-bold text-zinc-900">{o.codAmount}</td>
                      <td className="p-3 text-center font-mono font-bold text-emerald-800">
                        {isCollected ? collectedVal : '-'}
                      </td>
                      <td className="p-3 text-center font-mono text-zinc-700">
                        <div>{actionDate.slice(0, 10)}</div>
                        {actionDate.includes(' ') && (
                          <div className="text-[10px] text-zinc-400">
                            {actionDate.split(' ').slice(1).join(' ')}
                          </div>
                        )}
                      </td>
                      <td className="p-3 text-zinc-600 font-medium">{userBy}</td>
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
