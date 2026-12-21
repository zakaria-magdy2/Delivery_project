import React, { useState } from 'react';
import type { SheetItem, CourierItem, OrderItem } from '../../types';
import { DATA_MODE } from '../../config/dataMode';
import { serverGetNextSheetNumber } from '../../services/serverOrders';
import { sanitizeWaybill } from '../../security/sanitizer';
import { getTodayDateStr, toDateOnly } from '../../utils/dateUtils';
import { playBeep } from '../../services/soundService';
import { printCourierSheet } from '../../services/printService';
import { getSheetOrders } from '../../services/dataRepository';
import { SheetDetailPanel } from '../../components/common/SheetDetailPanel';

interface SheetsPageProps {
  sheets: SheetItem[];
  couriers: CourierItem[];
  orders: OrderItem[];
  zones: string[];
  currentUser: string;
  onSaveSheet: (newSheet: SheetItem, orderIds: string[]) => void | Promise<void>;
  onBatchUpdateOrders: (updatedOrders: OrderItem[]) => void | Promise<void>;
  onTransferOrders: (
    orderIds: string[],
    targetSheetNumber: string,
    sourceSheetNumber?: string
  ) => void | Promise<void>;
  onViewOrder: (orderId: string) => void;
}

export const SheetsPage: React.FC<SheetsPageProps> = ({
  sheets,
  couriers,
  orders,
  zones,
  currentUser,
  onSaveSheet,
  onBatchUpdateOrders,
  onTransferOrders,
  onViewOrder,
}) => {
  const [tab, setTab] = useState<'create' | 'list'>('create');
  const [selectedCourierId, setSelectedCourierId] = useState<string>(couriers[0]?.id || '');
  const [selectedZone, setSelectedZone] = useState<string>(zones[0] || '');
  const [waybillScanText, setWaybillScanText] = useState<string>('');
  const [matchedOrders, setMatchedOrders] = useState<OrderItem[]>([]);
  const [errorMsg, setErrorMsg] = useState<string>('');

  const [filterCourier, setFilterCourier] = useState<string>('ALL');
  const [filterZone, setFilterZone] = useState<string>('ALL');
  // افتراضيا شيتات النهارده فقط — مع فلتر من تاريخ إلى تاريخ
  const [filterDateFrom, setFilterDateFrom] = useState<string>(() => getTodayDateStr());
  const [filterDateTo, setFilterDateTo] = useState<string>(() => getTodayDateStr());
  const [openedSheetNumber, setOpenedSheetNumber] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);

  const generateNextSheetNumber = (): string => {
    let max = 0;
    sheets.forEach(s => {
      const num = parseInt(s.sheetNumber.replace(/\D/g, ''), 10);
      if (!isNaN(num) && num > max) max = num;
    });
    return (max + 1).toString();
  };

  // In server mode, we compute the sheet number at save time from the server
  const autoSheetNumber = generateNextSheetNumber();

  const handleAddScannedWaybills = () => {
    setErrorMsg('');
    const lines = waybillScanText
      .split('\n')
      .map(l => sanitizeWaybill(l))
      .filter(Boolean);

    if (lines.length === 0) {
      setErrorMsg('برجاء كتابة أو مسح كود بوليصة واحد على الأقل في المربع');
      return;
    }

    const foundList: OrderItem[] = [];
    const notFound: string[] = [];

    lines.forEach(code => {
      const found = orders.find(o => o.waybill.toUpperCase() === code);
      if (found) {
        if (!foundList.some(x => x.id === found.id) && !matchedOrders.some(x => x.id === found.id)) {
          foundList.push(found);
        }
      } else {
        notFound.push(code);
      }
    });

    if (notFound.length > 0) {
      setErrorMsg(`تنبيه: البوالص التالية غير مسجلة بالنظام: (${notFound.join('، ')})`);
    }

    setMatchedOrders([...matchedOrders, ...foundList]);
    setWaybillScanText('');
    if (foundList.length > 0) playBeep('success');
  };

  const handleSaveFullSheet = async (e: React.FormEvent) => {
    e.preventDefault();
    // منع الحفظ المزدوج — سبب دمج الشيت الجديد مع القديم
    if (isSaving) return;
    if (matchedOrders.length === 0) {
      setErrorMsg('برجاء إضافة البوالص للشيت أولاً');
      return;
    }

    setIsSaving(true);
    setErrorMsg('');
    try {
      // In server mode, get the next sheet number from the server
      let sheetNumber = autoSheetNumber;
      if (DATA_MODE === 'server') {
        try {
          sheetNumber = await serverGetNextSheetNumber();
        } catch {
          // Fallback to local generation
        }
      }

      const courier = couriers.find(c => c.id === selectedCourierId);
      const newSheet: SheetItem = {
        id: 'sh-' + Date.now(),
        sheetNumber,
        courierId: courier?.id || '',
        courierName: courier?.name || 'مندوب عام',
        date: getTodayDateStr(),
        zone: selectedZone,
        orderIds: matchedOrders.map(o => o.id),
      };

      const matchedIds = matchedOrders.map(o => o.id);
      await onSaveSheet(newSheet, matchedIds);
      setMatchedOrders([]);
      setTab('list');
    } catch (err) {
      setErrorMsg(`فشل حفظ الشيت: ${err instanceof Error ? err.message : 'خطأ غير معروف'}`);
      playBeep('error');
    } finally {
      setIsSaving(false);
    }
  };

  const filteredSheets = sheets.filter(s => {
    if (filterCourier !== 'ALL' && s.courierName !== filterCourier) return false;
    if (filterZone !== 'ALL' && s.zone !== filterZone) return false;
    const d = toDateOnly(s.date);
    if (d) {
      if (filterDateFrom && d < filterDateFrom) return false;
      if (filterDateTo && d > filterDateTo) return false;
    }
    return true;
  });

  const openedSheet = openedSheetNumber
    ? sheets.find(s => String(s.sheetNumber).trim() === String(openedSheetNumber).trim())
    : null;
  const openedSheetOrders = openedSheet ? getSheetOrders(openedSheet, orders) : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-zinc-900">شيتات المناديب</h2>
          <p className="text-xs text-zinc-500 mt-0.5">إضافة شيت جديد أو استعراض الشيتات ونقل الأوردرات</p>
        </div>

        <div className="flex bg-zinc-200 p-1.5 rounded-lg text-xs font-bold self-start sm:self-auto">
          <button
            onClick={() => {
              setTab('create');
            }}
            className={`px-5 py-2.5 rounded-md transition-all ${tab === 'create' ? 'bg-zinc-800 text-zinc-100 shadow' : 'text-zinc-700'}`}
          >
            إضافة شيت جديد
          </button>
          <button
            onClick={() => {
              setTab('list');
            }}
            className={`px-5 py-2.5 rounded-md transition-all ${tab === 'list' ? 'bg-zinc-800 text-zinc-100 shadow' : 'text-zinc-700'}`}
          >
            الشيتات ({sheets.length})
          </button>
        </div>
      </div>

      {tab === 'create' && (
        <div className="bg-[#f8f8f6] p-7 rounded-lg border border-zinc-200 shadow-sm space-y-6">
          {errorMsg && (
            <div className="p-3.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg text-xs font-bold">
              {errorMsg}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
            <div>
              <label className="block font-bold text-zinc-700 mb-1.5">رقم الشيت (تلقائي):</label>
              <input
                type="text"
                disabled
                value={`شيت رقم ${autoSheetNumber}`}
                className="w-full bg-[#efefec] border border-zinc-300 px-3.5 py-2.5 rounded-md font-mono font-semibold text-zinc-800 text-sm"
              />
            </div>

            <div>
              <label className="block font-bold text-zinc-700 mb-1.5">اسم المندوب:</label>
              <select
                value={selectedCourierId}
                onChange={e => setSelectedCourierId(e.target.value)}
                className="w-full bg-[#f8f8f6] border border-zinc-300 px-3.5 py-2.5 rounded-md font-bold text-zinc-800"
              >
                {couriers.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-bold text-zinc-700 mb-1.5">المنطقة / المكان:</label>
              <select
                value={selectedZone}
                onChange={e => setSelectedZone(e.target.value)}
                className="w-full bg-[#f8f8f6] border border-zinc-300 px-3.5 py-2.5 rounded-md font-bold text-zinc-800"
              >
                {zones.map(z => (
                  <option key={z} value={z}>
                    {z}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-2">
            <label className="block font-bold text-zinc-800 text-xs">
              اكتب أو امسح البوالص هنا (كل رقم بوليصة في سطر):
            </label>
            <textarea
              rows={4}
              value={waybillScanText}
              onChange={e => setWaybillScanText(e.target.value)}
              placeholder="مثال:&#10;EGY-8401&#10;EGY-8402"
              className="w-full bg-[#fbfbfa] border border-zinc-300 p-3.5 rounded-lg font-mono text-xs focus:ring-2 focus:ring-blue-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={handleAddScannedWaybills}
              className="px-5 py-2.5 bg-[#1e1f22] hover:bg-zinc-800 text-white rounded-md text-xs font-bold transition-all"
            >
              إضافة البوالص إلى الشيت
            </button>
          </div>

          {matchedOrders.length > 0 && (
            <div className="space-y-3 pt-2 border-t border-zinc-200">
              <div className="flex justify-between items-center text-xs">
                <span className="font-bold text-zinc-800">
                  الأوردرات المضافة في هذا الشيت ({matchedOrders.length} أوردر):
                </span>
                <button
                  type="button"
                  onClick={() => setMatchedOrders([])}
                  className="text-rose-600 font-bold hover:underline"
                >
                  تفريغ القائمة
                </button>
              </div>

              <div className="overflow-x-auto max-h-80 border border-zinc-200 rounded-lg">
                <table className="w-full text-right text-xs">
                  <thead className="bg-[#efefec] text-zinc-700 font-bold">
                      <tr>
                      <th className="p-2.5">البوليصة</th>
                      <th className="p-2.5">اسم العميل</th>
                      <th className="p-2.5">رقم التليفون</th>
                      <th className="p-2.5">العنوان</th>
                      <th className="p-2.5 text-center">الحالة الحالية</th>
                      <th className="p-2.5">المندوب الحالي</th>
                      <th className="p-2.5 text-center">السعر (COD)</th>
                      <th className="p-2.5 text-center">حذف</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200">
                    {matchedOrders.map(o => (
                      <tr key={o.id} className="hover:bg-[#fbfbfa]">
                          <td className="p-2.5 font-mono font-semibold text-zinc-800">{o.waybill}</td>
                          <td className="p-2.5 font-bold">{o.customerName}</td>
                          <td className="p-2.5 font-mono">{o.phone}</td>
                          <td className="p-2.5 text-zinc-600">{o.address}</td>
                          <td className="p-2.5 text-center font-bold">{o.status}</td>
                          <td className="p-2.5">{o.courierName || '-'}</td>
                          <td className="p-2.5 text-center font-mono font-bold text-zinc-900">{o.codAmount}</td>
                        <td className="p-2.5 text-center">
                          <button
                            type="button"
                            onClick={() => setMatchedOrders(matchedOrders.filter(x => x.id !== o.id))}
                            className="text-rose-600 hover:text-rose-800 font-bold"
                            title="إزالة من الشيت"
                          >
                            ✕
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="pt-3">
                <button
                  type="button"
                  onClick={handleSaveFullSheet}
                  disabled={isSaving}
                  className="w-full sm:w-auto px-10 py-3.5 bg-zinc-800 hover:bg-zinc-900 text-zinc-100 rounded-lg font-semibold text-xs shadow-lg transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isSaving ? 'جاري حفظ الشيت...' : `حفظ واعتماد شيت رقم ${autoSheetNumber} على المندوب`}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'list' && (
        <div className="space-y-4">
          {openedSheet ? (
            <div className="space-y-4">
              <button
                onClick={() => setOpenedSheetNumber(null)}
                className="px-4 py-2 bg-zinc-200 hover:bg-zinc-300 text-zinc-800 rounded-lg text-xs font-bold transition-all self-start"
              >
                ← رجوع لقائمة الشيتات
              </button>
              <SheetDetailPanel
                sheetNumber={openedSheet.sheetNumber}
                courierName={openedSheet.courierName}
                zone={openedSheet.zone}
                date={openedSheet.date}
                orders={openedSheetOrders}
                currentUser={currentUser}
                highlightUpdatedOrders={false}
                selectAllLabel="تحديد كل الشحنات"
                showPostponed={true}
                accent="blue"
                showTransfer={true}
                transferTargetMode="input"
                allSheets={sheets}
                allCouriers={couriers}
                onBatchUpdateOrders={onBatchUpdateOrders}
                onViewDetails={onViewOrder}
                onTransferOrders={onTransferOrders}
              />
            </div>
          ) : (
            <>
              <div className="bg-[#f8f8f6] p-4 rounded-lg border border-zinc-200 shadow-sm flex flex-wrap items-center justify-between gap-4 text-xs font-bold">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-2">
                    <span className="text-zinc-600">فلتر بالمندوب:</span>
                    <select
                      value={filterCourier}
                      onChange={e => setFilterCourier(e.target.value)}
                      className="border rounded-md px-3 py-1.5 bg-[#fbfbfa] text-zinc-800"
                    >
                      <option value="ALL">كل المناديب</option>
                      {couriers.map(c => (
                        <option key={c.id} value={c.name}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-zinc-600">فلتر بالمنطقة:</span>
                    <select
                      value={filterZone}
                      onChange={e => setFilterZone(e.target.value)}
                      className="border rounded-md px-3 py-1.5 bg-[#fbfbfa] text-zinc-800"
                    >
                      <option value="ALL">كل المناطق</option>
                      {zones.map(z => (
                        <option key={z} value={z}>
                          {z}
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
                      className="border rounded-md px-3 py-1.5 bg-[#fbfbfa] font-mono text-zinc-800"
                    />
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-zinc-600">إلى تاريخ:</span>
                    <input
                      type="date"
                      value={filterDateTo}
                      onChange={e => setFilterDateTo(e.target.value)}
                      className="border rounded-md px-3 py-1.5 bg-[#fbfbfa] font-mono text-zinc-800"
                    />
                  </div>

                  {(filterCourier !== 'ALL' || filterZone !== 'ALL' || filterDateFrom || filterDateTo) && (
                    <button
                      onClick={() => {
                        setFilterCourier('ALL');
                        setFilterZone('ALL');
                        setFilterDateFrom('');
                        setFilterDateTo('');
                      }}
                      className="text-rose-600 underline font-bold"
                    >
                      إلغاء الفلاتر
                    </button>
                  )}
                </div>

                <div className="text-zinc-500 font-mono">الشيتات: {filteredSheets.length}</div>
              </div>

              <div className="space-y-3">
                {filteredSheets.length === 0 ? (
                  <div className="bg-[#f8f8f6] p-8 rounded-lg border text-center text-zinc-400 text-xs font-bold">
                    لا توجد شيتات مطابقة للفلاتر المحددة.
                  </div>
                ) : (
                  <div className="bg-[#f8f8f6] rounded-lg border border-zinc-200 shadow-sm overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full text-right text-xs">
                        <thead className="bg-[#efefec] text-zinc-700 font-bold">
                          <tr>
                            <th className="p-3 text-center">رقم الشيت</th>
                            <th className="p-3">المندوب</th>
                            <th className="p-3">المنطقة</th>
                            <th className="p-3 text-center">عدد الأوردرات</th>
                            <th className="p-3 text-center">إجمالي السعر</th>
                            <th className="p-3 text-center">التاريخ</th>
                            <th className="p-3 text-center">طباعة</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-200">
                          {filteredSheets.map(sh => {
                            const sheetOrders = getSheetOrders(sh, orders);
                            const totalCOD = sheetOrders.reduce(
                              (sum, curr) => sum + (Number(curr.codAmount) || 0),
                              0
                            );
                            return (
                              <tr key={sh.id} className="hover:bg-[#fbfbfa]">
                                <td className="p-3 text-center">
                                  <button
                                    onClick={() => setOpenedSheetNumber(sh.sheetNumber)}
                                    className="font-mono font-semibold text-zinc-800 hover:text-zinc-600 underline underline-offset-2 decoration-dotted cursor-pointer"
                                  >
                                    {sh.sheetNumber}
                                  </button>
                                </td>
                                <td className="p-3 font-bold text-zinc-800">{sh.courierName}</td>
                                <td className="p-3 text-zinc-600">{sh.zone}</td>
                                <td className="p-3 text-center font-mono text-zinc-700">
                                  {sheetOrders.length}
                                </td>
                                <td className="p-3 text-center font-mono font-bold text-zinc-900">
                                  {totalCOD}
                                </td>
                                <td className="p-3 text-center font-mono text-zinc-500">
                                  {toDateOnly(sh.date)}
                                </td>
                                <td className="p-3 text-center">
                                  <button
                                    onClick={() => printCourierSheet(sh, orders, couriers)}
                                    className="px-3 py-1 bg-zinc-100 hover:bg-zinc-200 text-zinc-700 rounded text-[11px] font-bold transition-all"
                                  >
                                    طباعة
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
