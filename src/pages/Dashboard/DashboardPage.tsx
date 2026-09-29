import React, { useState } from 'react';
import type { OrderItem } from '../../types';
import { getTodayDateStr } from '../../utils/dateUtils';

interface DashboardPageProps {
  orders: OrderItem[];
  onViewDetails: (orderId: string) => void;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({ orders, onViewDetails }) => {
  const [selectedStatus, setSelectedStatus] = useState<string | null>('TOTAL');
  const [drillStartDate, setDrillStartDate] = useState<string>('');
  const [drillEndDate, setDrillEndDate] = useState<string>('');

  const today = getTodayDateStr();
  const addedDateOf = (o: OrderItem) =>
    o.addedAt
      ? (o.addedAt as string).slice(0, 10)
      : o.shippingDate
        ? (o.shippingDate as string).slice(0, 10)
        : '';

  // تصفية الأوردرات النشطة (المرتجعات في الأرشيف المنفصل ولا تظهر هنا)
  const activeOrders = orders;

  const okOrders = activeOrders.filter(o => o.status === 'OK' || o.status === 'COLLECTED');

  const counts = {
    total: activeOrders.length,
    bl: activeOrders.filter(o => o.status === 'BL').length,
    od: activeOrders.filter(o => o.status === 'OD').length,
    ok: okOrders.length,
    cancelled: activeOrders.filter(o => o.status === 'CANCELLED').length,
    cr: activeOrders.filter(o => o.status === 'CR').length,
    follow: activeOrders.filter(o => o.status === 'FOLLOW').length,
    postponed: activeOrders.filter(o => o.status === 'POSTPONED').length,
    todayReceived: activeOrders.filter(o => addedDateOf(o) === today).length,
  };

  const rows = [
    { id: 'TOTAL', label: 'إجمالي الشحنات', count: counts.total, colorClass: 'text-zinc-900 bg-[#efefec]' },
    {
      id: 'TODAY',
      label: 'مستلمة النهارده',
      count: counts.todayReceived,
      colorClass: 'text-blue-700 bg-blue-50',
    },
    {
      id: 'BL',
      label: 'استلام مخزن / بيك أب (BL)',
      count: counts.bl,
      colorClass: 'text-amber-800 bg-amber-50',
    },
    { id: 'OD', label: 'خروج مع مندوب (OD)', count: counts.od, colorClass: 'text-blue-700 bg-blue-50' },
    { id: 'OK', label: 'تم التسليم (OK)', count: counts.ok, colorClass: 'text-emerald-700 bg-emerald-50' },
    { id: 'POSTPONED', label: 'مؤجل', count: counts.postponed, colorClass: 'text-purple-700 bg-purple-50' },
    {
      id: 'FOLLOW',
      label: 'متابعة (FOLLOW)',
      count: counts.follow,
      colorClass: 'text-indigo-700 bg-indigo-50',
    },
    {
      id: 'CANCELLED',
      label: 'ملغي (CANCELLED)',
      count: counts.cancelled,
      colorClass: 'text-red-700 bg-red-50',
    },
    { id: 'CR', label: 'رفض استلام (CR)', count: counts.cr, colorClass: 'text-orange-700 bg-orange-50' },
  ];

  const getActiveList = (): OrderItem[] => {
    let list: OrderItem[] = [];
    if (selectedStatus === 'TOTAL') list = activeOrders;
    else if (selectedStatus === 'TODAY') list = activeOrders.filter(o => addedDateOf(o) === today);
    else if (selectedStatus === 'BL') list = activeOrders.filter(o => o.status === 'BL');
    else if (selectedStatus === 'OD') list = activeOrders.filter(o => o.status === 'OD');
    else if (selectedStatus === 'OK') list = okOrders;
    else if (selectedStatus === 'POSTPONED') list = activeOrders.filter(o => o.status === 'POSTPONED');
    else if (selectedStatus === 'FOLLOW') list = activeOrders.filter(o => o.status === 'FOLLOW');
    else if (selectedStatus === 'CANCELLED') list = activeOrders.filter(o => o.status === 'CANCELLED');
    else if (selectedStatus === 'CR') list = activeOrders.filter(o => o.status === 'CR');

    if (drillStartDate && drillEndDate) {
      list = list.filter(o => {
        const d = o.shippingDate || '';
        return d >= drillStartDate && d <= drillEndDate;
      });
    }
    return list;
  };

  const activeList = getActiveList();
  const totalAmountOfActive = activeList.reduce((acc, curr) => acc + (Number(curr.codAmount) || 0), 0);
  const selectedMeta = rows.find(r => r.id === selectedStatus);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-zinc-900">الإحصائيات</h2>
        <p className="text-xs text-zinc-500 mt-0.5">
          اضغط على أي حالة من الجدول لفتح قائمة أوردراتها وإجمالي مبالغها
        </p>
      </div>

      <div className="bg-[#f8f8f6] rounded-lg border border-zinc-200 shadow-sm overflow-hidden max-w-xl">
        <div className="p-4 bg-[#fbfbfa] border-b font-bold text-xs text-zinc-600 flex justify-between">
          <span>الحالة</span>
          <span>العدد</span>
        </div>
        <div className="divide-y divide-zinc-200">
          {rows.map(r => {
            const isSelected = selectedStatus === r.id;
            return (
              <div
                key={r.id}
                onClick={() => setSelectedStatus(isSelected ? null : r.id)}
                className={`flex items-center justify-between p-3.5 cursor-pointer transition-all ${
                  isSelected ? 'bg-zinc-800 text-zinc-100 font-semibold shadow-md' : 'hover:bg-[#fbfbfa]'
                }`}
              >
                <div className="flex items-center gap-2 text-xs font-bold">
                  <span
                    className={`w-2.5 h-2.5 rounded-full ${isSelected ? 'bg-[#f8f8f6]' : 'bg-slate-400'}`}
                  ></span>
                  <span>{r.label}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`text-sm font-mono font-semibold px-2.5 py-0.5 rounded-md ${isSelected ? 'bg-[#f8f8f6]/20 text-white' : r.colorClass}`}
                  >
                    {r.count}
                  </span>
                  <span className="text-[10px] opacity-75">{isSelected ? '▲' : '▼'}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {selectedStatus && (
        <div className="bg-[#f8f8f6] rounded-lg border border-zinc-200 shadow-sm p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-zinc-200 pb-4">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-base font-semibold text-zinc-900">{selectedMeta?.label}</span>
                <span className="bg-blue-100 text-blue-800 text-xs px-2.5 py-0.5 rounded-full font-bold font-mono">
                  {activeList.length} أوردر
                </span>
              </div>
              <div className="text-xs text-zinc-600 font-bold mt-1">
                إجمالي المبلغ للأوردرات المعروضة:{' '}
                <span className="font-mono text-emerald-700 text-sm font-semibold">
                  {totalAmountOfActive.toLocaleString()} ج.م
                </span>
              </div>
            </div>

            <div className="flex items-center gap-3 flex-wrap">
              <div className="flex items-center gap-2 text-xs bg-[#fbfbfa] p-2 rounded-lg border">
                <span className="text-zinc-500 font-bold">فلتر بالتواريخ:</span>
                <input
                  type="date"
                  value={drillStartDate}
                  onChange={e => setDrillStartDate(e.target.value)}
                  className="border px-2 py-1 rounded-md text-xs font-mono"
                />
                <span>إلى:</span>
                <input
                  type="date"
                  value={drillEndDate}
                  onChange={e => setDrillEndDate(e.target.value)}
                  className="border px-2 py-1 rounded-md text-xs font-mono"
                />
                {(drillStartDate || drillEndDate) && (
                  <button
                    onClick={() => {
                      setDrillStartDate('');
                      setDrillEndDate('');
                    }}
                    className="text-rose-600 font-bold hover:underline"
                  >
                    مسح
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="overflow-x-auto max-h-96 rounded-lg border border-zinc-200">
            <table className="w-full text-right text-xs">
              <thead className="bg-[#efefec] text-zinc-700 sticky top-0 font-bold">
                <tr>
                  <th className="p-3">البوليصة</th>
                  <th className="p-3">رقم الشيت</th>
                  <th className="p-3">العميل</th>
                  <th className="p-3">الهاتف</th>
                  <th className="p-3">العنوان</th>
                  <th className="p-3">المندوب</th>
                  <th className="p-3 text-center">السعر</th>
                  <th className="p-3 text-center">الحالة</th>
                  <th className="p-3 text-center">التفاصيل</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200">
                {activeList.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="p-8 text-center text-zinc-400 font-bold">
                      لا توجد أوردرات في هذه الحالة بالفترة المحددة.
                    </td>
                  </tr>
                ) : (
                  activeList.map(o => {
                    const isPostponedOverdue =
                      o.status === 'POSTPONED' && o.postponedUntil && o.postponedUntil <= today;
                    const subStatusText =
                      o.status === 'OK' && o.subStatus === 'PARTIAL'
                        ? 'تسليم جزئي'
                        : o.status === 'OK' && o.subStatus === 'SHIPPING_ONLY'
                          ? 'دفع شحن فقط'
                          : o.status === 'OK' && o.subStatus === 'EXCHANGE'
                            ? 'استبدال'
                            : o.status === 'OK' && o.subStatus === 'FULL'
                              ? 'تسليم كلي'
                              : o.status === 'POSTPONED'
                                ? [o.postponedUntil ? `مؤجل حتى ${o.postponedUntil}` : '', o.holdReason || '']
                                    .filter(Boolean)
                                    .join(' — ') || '-'
                                : o.status === 'FOLLOW'
                                  ? o.holdReason || 'متابعة'
                                  : o.holdReason || '-';
                    return (
                      <tr
                        key={o.id}
                        className={`transition-colors hover:bg-[#fbfbfa] ${isPostponedOverdue ? 'bg-emerald-50' : ''}`}
                      >
                        <td className="p-3">
                          <button
                            onClick={() => onViewDetails(o.id)}
                            className="font-mono font-semibold text-zinc-800 hover:text-zinc-600 underline underline-offset-2 decoration-dotted cursor-pointer"
                          >
                            {o.waybill}
                          </button>
                        </td>
                        <td className="p-3 font-mono text-zinc-600">{o.sheetNumber || '-'}</td>
                        <td className="p-3 font-bold">{o.customerName}</td>
                        <td className="p-3 font-mono">{o.phone}</td>
                        <td className="p-3 text-zinc-600 truncate max-w-xs">
                          {o.address} ({o.zone})
                        </td>
                        <td className="p-3 font-medium">{o.courierName || 'غير موزع'}</td>
                        <td className="p-3 text-center font-mono font-bold text-zinc-900">
                          {o.status === 'OK'
                            ? (o.collectedAmount ??
                              (o.subStatus === 'SHIPPING_ONLY' ? o.shippingFee : o.codAmount))
                            : o.codAmount}
                        </td>
                        <td className="p-3 text-center">
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                              isPostponedOverdue
                                ? 'bg-emerald-50 text-emerald-800'
                                : o.status === 'BL'
                                  ? 'bg-amber-100 text-amber-900 border border-amber-300'
                                  : o.status === 'OD'
                                    ? 'bg-blue-50 text-blue-800'
                                    : o.status === 'OK'
                                      ? 'bg-emerald-50 text-emerald-800'
                                      : o.status === 'CANCELLED'
                                        ? 'bg-rose-50 text-rose-800'
                                        : o.status === 'CR'
                                          ? 'bg-orange-50 text-orange-800'
                                          : o.status === 'FOLLOW'
                                            ? 'bg-zinc-100 text-zinc-700'
                                            : o.status === 'POSTPONED'
                                              ? 'bg-purple-50 text-purple-800'
                                              : 'bg-zinc-100 text-zinc-700'
                            }`}
                          >
                            {o.status}
                          </span>
                        </td>
                        <td className="p-3 text-center text-[11px] text-zinc-600">{subStatusText}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
