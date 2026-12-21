import React, { useState, useMemo, useCallback } from 'react';
import type { SheetItem, CourierItem, OrderItem } from '../../types';
import { getSheetOrders } from '../../services/dataRepository';
import { toDateOnly } from '../../utils/dateUtils';
import { SheetDetailPanel } from '../../components/common/SheetDetailPanel';

interface UnupdatedSheetsPageProps {
  sheets: SheetItem[];
  couriers: CourierItem[];
  orders: OrderItem[];
  currentUser: string;
  onBatchUpdateOrders: (updatedOrders: OrderItem[]) => void | Promise<void>;
  onViewDetails: (orderId: string) => void;
}

export const UnupdatedSheetsPage: React.FC<UnupdatedSheetsPageProps> = ({
  sheets,
  couriers,
  orders,
  currentUser,
  onBatchUpdateOrders,
  onViewDetails,
}) => {
  const [selectedSheetNumber, setSelectedSheetNumber] = useState<string | null>(null);
  const [filterCourierId, setFilterCourierId] = useState<string>('ALL');
  const [filterDateFrom, setFilterDateFrom] = useState<string>('');
  const [filterDateTo, setFilterDateTo] = useState<string>('');

  const unupdatedSheetsData = useMemo(() => {
    return sheets
      .map(s => {
        const sheetOrders = getSheetOrders(s, orders);
        const pendingOrders = sheetOrders.filter(o => o.status === 'OD');
        const totalCod = pendingOrders.reduce((sum, o) => sum + (Number(o.codAmount) || 0), 0);
        return {
          sheet: s,
          totalOrdersCount: sheetOrders.length,
          pendingOrdersCount: pendingOrders.length,
          pendingCodTotal: totalCod,
        };
      })
      .filter(item => item.pendingOrdersCount > 0);
  }, [sheets, orders]);

  const filteredSheets = useMemo(() => {
    return unupdatedSheetsData.filter(item => {
      if (filterCourierId !== 'ALL' && item.sheet.courierId !== filterCourierId) return false;
      const d = toDateOnly(item.sheet.date);
      if (d) {
        if (filterDateFrom && d < filterDateFrom) return false;
        if (filterDateTo && d > filterDateTo) return false;
      }
      return true;
    });
  }, [unupdatedSheetsData, filterCourierId, filterDateFrom, filterDateTo]);

  const activeSheet = selectedSheetNumber
    ? sheets.find(s => String(s.sheetNumber).trim() === String(selectedSheetNumber).trim())
    : null;
  const activeSheetOrders = activeSheet ? getSheetOrders(activeSheet, orders) : [];

  const selectableFilter = useCallback(() => true, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-zinc-900">شيتات لم يتم تحديثها</h2>
          <p className="text-xs text-zinc-500 mt-0.5">
            متابعة الشيتات المفتوحة التي ما زالت شحناتها مع المناديب (OD) — اضغط على أي شيت لفتحه وتحديث
            شحناته
          </p>
        </div>
        {selectedSheetNumber && (
          <button
            onClick={() => setSelectedSheetNumber(null)}
            className="px-4 py-2 bg-zinc-200 hover:bg-zinc-300 text-zinc-800 rounded-lg text-xs font-bold transition-all self-start sm:self-auto"
          >
            ← رجوع لقائمة الشيتات
          </button>
        )}
      </div>

      {selectedSheetNumber && activeSheet ? (
        <SheetDetailPanel
          sheetNumber={activeSheet.sheetNumber}
          courierName={activeSheet.courierName}
          zone={activeSheet.zone}
          date={activeSheet.date}
          orders={activeSheetOrders}
          currentUser={currentUser}
          selectableFilter={selectableFilter}
          selectAllLabel="تحديد كل الشحنات"
          showPostponed={true}
          accent="amber"
          showTransfer={false}
          allSheets={sheets}
          allCouriers={couriers}
          onBatchUpdateOrders={onBatchUpdateOrders}
          onViewDetails={onViewDetails}
        />
      ) : (
        <div className="space-y-6">
          <div className="bg-[#f8f8f6] p-5 rounded-lg border border-zinc-200 shadow-sm flex flex-wrap items-center gap-4 text-xs font-bold">
            <div className="flex items-center gap-2">
              <span className="text-zinc-600">فلتر بالمندوب:</span>
              <select
                value={filterCourierId}
                onChange={e => setFilterCourierId(e.target.value)}
                className="border border-zinc-300 rounded-md px-3.5 py-2.5 bg-[#fbfbfa] text-zinc-800 font-bold"
              >
                <option value="ALL">كل المناديب ({couriers.length})</option>
                {couriers.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.zone})
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-zinc-600">من تاريخ:</span>
              <input
                type="date"
                value={filterDateFrom}
                onChange={e => setFilterDateFrom(e.target.value)}
                className="border border-zinc-300 rounded-md px-3 py-2 bg-[#fbfbfa] font-mono text-zinc-800"
              />
            </div>
            <div className="flex items-center gap-2">
              <span className="text-zinc-600">إلى تاريخ:</span>
              <input
                type="date"
                value={filterDateTo}
                onChange={e => setFilterDateTo(e.target.value)}
                className="border border-zinc-300 rounded-md px-3 py-2 bg-[#fbfbfa] font-mono text-zinc-800"
              />
            </div>
            {(filterCourierId !== 'ALL' || filterDateFrom || filterDateTo) && (
              <button
                onClick={() => {
                  setFilterCourierId('ALL');
                  setFilterDateFrom('');
                  setFilterDateTo('');
                }}
                className="text-rose-600 underline font-bold"
              >
                إلغاء الفلاتر
              </button>
            )}
            <div className="mr-auto text-zinc-500 font-normal">
              عدد الشيتات المعلقة:{' '}
              <strong className="font-mono text-zinc-900 font-bold text-sm">{filteredSheets.length}</strong>{' '}
              شيت
            </div>
          </div>

          {filteredSheets.length === 0 ? (
            <div className="bg-[#f8f8f6] p-12 rounded-lg border border-zinc-200 shadow-sm text-center space-y-3">
              <div className="w-16 h-16 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto text-2xl font-semibold"></div>
              <h3 className="text-base font-semibold text-zinc-900">ممتاز! لا توجد شيتات معلقة بدون تحديث</h3>
              <p className="text-xs text-zinc-500">
                {' '}
                كافة الشيتات إما تم تحديث شحناتها بالكامل أو لا توجد شيتات مطابقة للفلتر المحدد.
              </p>
            </div>
          ) : (
            <div className="bg-[#f8f8f6] rounded-lg border border-zinc-200 shadow-sm overflow-hidden text-xs">
              <div className="overflow-x-auto">
                <table className="w-full text-right">
                  <thead className="bg-[#efefec] text-zinc-700 font-bold">
                    <tr>
                      <th className="p-4 text-center">رقم الشيت</th>
                      <th className="p-4">اسم المندوب</th>
                      <th className="p-4">المنطقة</th>
                      <th className="p-4 text-center">الشحنات المعلقة (OD)</th>
                      <th className="p-4 text-center">إجمالي المطلوب</th>
                      <th className="p-4 text-center">تاريخ الشيت</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200 font-bold">
                    {filteredSheets.map(item => (
                      <tr
                        key={item.sheet.id}
                        className="hover:bg-amber-50/50 transition-colors cursor-pointer"
                        onClick={() => setSelectedSheetNumber(item.sheet.sheetNumber)}
                      >
                        <td className="p-4 text-center">
                          <span className="font-mono font-semibold text-blue-600 underline underline-offset-2 decoration-dotted">
                            {item.sheet.sheetNumber}
                          </span>
                        </td>
                        <td className="p-4 text-zinc-800 font-semibold">{item.sheet.courierName}</td>
                        <td className="p-4 text-zinc-700">{item.sheet.zone || '-'}</td>
                        <td className="p-4 text-center">
                          <span className="font-mono text-zinc-700 bg-zinc-100 px-3 py-1 rounded text-xs">
                            {item.pendingOrdersCount} من أصل {item.totalOrdersCount}
                          </span>
                        </td>
                        <td className="p-4 text-center font-mono font-semibold text-zinc-900">
                          {item.pendingCodTotal.toLocaleString()}
                        </td>
                        <td className="p-4 text-center font-mono text-zinc-500">
                          {toDateOnly(item.sheet.date)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
