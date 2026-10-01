import React, { useState, useMemo, useCallback } from 'react';
import type { SheetItem, CourierItem, OrderItem } from '../../types';
import { getSheetOrders } from '../../services/dataRepository';
import { toDateOnly } from '../../utils/dateUtils';
import { SheetDetailPanel } from '../../components/common/SheetDetailPanel';

interface CourierReturnPageProps {
  sheets: SheetItem[];
  couriers: CourierItem[];
  orders: OrderItem[];
  currentUser: string;
  onBatchUpdateOrders: (updatedOrders: OrderItem[]) => void;
  onViewDetails: (orderId: string) => void;
  onTransferOrders: (orderIds: string[], targetSheetNumber: string, sourceSheetNumber?: string) => void;
}

export const CourierReturnPage: React.FC<CourierReturnPageProps> = ({
  sheets,
  couriers,
  orders,
  currentUser,
  onBatchUpdateOrders,
  onViewDetails,
  onTransferOrders,
}) => {
  const [selectedSheetNumber, setSelectedSheetNumber] = useState<string | null>(null);
  const [filterCourierId, setFilterCourierId] = useState<string>('ALL');
  const [filterDate, setFilterDate] = useState<string>('');
  const [sheetSearchText, setSheetSearchText] = useState<string>('');
  const [searchFeedback, setSearchFeedback] = useState<string>('');

  const allSheetsData = useMemo(() => {
    return sheets.map(s => {
      const sheetOrders = getSheetOrders(s, orders);
      const totalCod = sheetOrders.reduce((sum, o) => sum + (Number(o.codAmount) || 0), 0);
      return { sheet: s, totalOrdersCount: sheetOrders.length, totalCod };
    });
  }, [sheets, orders]);

  const filteredSheets = useMemo(() => {
    return allSheetsData.filter(item => {
      if (filterCourierId !== 'ALL' && item.sheet.courierId !== filterCourierId) return false;
      if (filterDate && toDateOnly(item.sheet.date) !== filterDate) return false;
      return true;
    });
  }, [allSheetsData, filterCourierId, filterDate]);

  const handleSearchSheet = () => {
    const query = sheetSearchText.trim();
    if (!query) {
      setSearchFeedback('اكتب رقم الشيت أولاً');
      return;
    }
    const found = sheets.find(s => String(s.sheetNumber).trim() === query);
    if (found) {
      setSelectedSheetNumber(found.sheetNumber);
      setSearchFeedback('');
    } else {
      setSearchFeedback(`لا يوجد شيت برقم [${query}]`);
    }
  };

  const activeSheet = selectedSheetNumber
    ? sheets.find(s => String(s.sheetNumber).trim() === String(selectedSheetNumber).trim())
    : null;
  const activeSheetOrders = activeSheet ? getSheetOrders(activeSheet, orders) : [];

  const selectableFilter = useCallback(() => true, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-zinc-900">عودة مندوب</h2>
          <p className="text-xs text-zinc-500 mt-0.5">
            تحديث شحنات الشيتات عند عودة المندوب — اختر الشيت ثم حدد الشحنات وعدّل حالتها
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
          highlightUpdatedOrders={false}
          selectableFilter={selectableFilter}
          selectAllLabel="تحديد كل الشحنات"
          showPostponed={true}
          accent="blue"
          showTransfer={false}
          allSheets={sheets}
          allCouriers={couriers}
          onBatchUpdateOrders={onBatchUpdateOrders}
          onViewDetails={onViewDetails}
          onTransferOrders={onTransferOrders}
        />
      ) : (
        <div className="space-y-6">
          <div className="bg-[#f8f8f6] p-5 rounded-lg border border-zinc-200 shadow-sm flex flex-wrap items-center gap-4 text-xs font-bold">
            <div className="flex items-center gap-2">
              <span className="text-zinc-600">بحث برقم الشيت:</span>
              <input
                type="text"
                value={sheetSearchText}
                onChange={e => {
                  setSheetSearchText(e.target.value);
                  setSearchFeedback('');
                }}
                onKeyDown={e => {
                  if (e.key === 'Enter') handleSearchSheet();
                }}
                placeholder="اكتب رقم الشيت..."
                className="border border-zinc-300 rounded-md px-3.5 py-2.5 bg-[#fbfbfa] text-zinc-800 font-mono font-bold w-40"
              />
              <button
                type="button"
                onClick={handleSearchSheet}
                className="px-4 py-2.5 bg-zinc-800 hover:bg-zinc-900 text-zinc-100 rounded-md transition-all"
              >
                بحث
              </button>
              {searchFeedback && <span className="text-rose-600">{searchFeedback}</span>}
            </div>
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
              <span className="text-zinc-600">فلتر بتاريخ الشيت:</span>
              <input
                type="date"
                value={filterDate}
                onChange={e => setFilterDate(e.target.value)}
                className="border border-zinc-300 rounded-md px-3 py-2 bg-[#fbfbfa] font-mono text-zinc-800"
              />
            </div>
            {(filterCourierId !== 'ALL' || filterDate) && (
              <button
                onClick={() => {
                  setFilterCourierId('ALL');
                  setFilterDate('');
                }}
                className="text-rose-600 underline font-bold"
              >
                إلغاء الفلاتر
              </button>
            )}
            <div className="mr-auto text-zinc-500 font-normal">
              عدد الشيتات:{' '}
              <strong className="font-mono text-zinc-900 font-bold text-sm">{filteredSheets.length}</strong>
            </div>
          </div>

          {filteredSheets.length === 0 ? (
            <div className="bg-[#f8f8f6] p-12 rounded-lg border border-zinc-200 shadow-sm text-center space-y-3">
              <div className="w-16 h-16 bg-zinc-100 text-zinc-400 rounded-full flex items-center justify-center mx-auto text-2xl font-semibold"></div>
              <h3 className="text-base font-semibold text-zinc-900">لا توجد شيتات</h3>
              <p className="text-xs text-zinc-500">لا توجد شيتات مطابقة للفلتر المحدد.</p>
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
                      <th className="p-4 text-center">عدد الشحنات</th>
                      <th className="p-4 text-center">إجمالي المطلوب</th>
                      <th className="p-4 text-center">تاريخ الشيت</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200 font-bold">
                    {filteredSheets.map(item => (
                      <tr
                        key={item.sheet.id}
                        className="hover:bg-blue-50/50 transition-colors cursor-pointer"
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
                            {item.totalOrdersCount}
                          </span>
                        </td>
                        <td className="p-4 text-center font-mono font-semibold text-zinc-900">
                          {item.totalCod.toLocaleString()} ج.م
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
