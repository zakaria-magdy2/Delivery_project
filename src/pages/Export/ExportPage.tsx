import React, { useState } from 'react';
import type { OrderItem, SheetItem, CompanyItem } from '../../types';
import { exportOrdersToExcel } from '../../services/excelService';

interface ExportPageProps {
  orders: OrderItem[];
  sheets: SheetItem[];
  companies: CompanyItem[];
}

export const ExportPage: React.FC<ExportPageProps> = ({ orders, sheets, companies }) => {
  const [filterCompany, setFilterCompany] = useState<string>('ALL');
  const [filterStatus, setFilterStatus] = useState<string>('ALL');
  const [filterSheet, setFilterSheet] = useState<string>('ALL');
  const [filterStartDate, setFilterStartDate] = useState<string>('');
  const [filterEndDate, setFilterEndDate] = useState<string>('');

  const selectedCompany = companies.find(c => c.id === filterCompany);

  const filteredOrders = orders.filter(o => {
    if (filterCompany !== 'ALL' && o.companyId !== filterCompany) return false;
    if (filterStatus !== 'ALL' && o.status !== filterStatus) return false;
    if (filterSheet !== 'ALL' && o.sheetNumber !== filterSheet) return false;
    const d = o.shippingDate || '';
    if (d) {
      if (filterStartDate && d < filterStartDate) return false;
      if (filterEndDate && d > filterEndDate) return false;
    }
    return true;
  });

  const handleExport = () => {
    const prefix = selectedCompany
      ? `سحبة_أبديت_${selectedCompany.name.replace(/\s+/g, '_')}`
      : 'سحبة_أبديت_شاملة';
    exportOrdersToExcel(filteredOrders, prefix);
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-zinc-900">تصدير شيت إكسيل للأوردرات</h2>
        <p className="text-xs text-zinc-500 mt-0.5">
          حدد الفلاتر التي تريدها ثم اضغط تصدير لتحميل ملف Excel (.xlsx) فورياً
        </p>
      </div>

      <div className="bg-[#f8f8f6] p-6 rounded-lg border border-zinc-200 shadow-sm space-y-4 text-xs">
        <div className="grid grid-cols-1 sm:grid-cols-5 gap-4 font-bold">
          <div>
            <label className="block text-zinc-600 mb-1">فلتر الشركة:</label>
            <select
              value={filterCompany}
              onChange={e => setFilterCompany(e.target.value)}
              className="w-full border rounded-md p-2.5 bg-[#fbfbfa] text-zinc-800"
            >
              <option value="ALL">كل الشركات</option>
              {companies.map(c => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-zinc-600 mb-1">فلتر الحالة:</label>
            <select
              value={filterStatus}
              onChange={e => setFilterStatus(e.target.value)}
              className="w-full border rounded-md p-2.5 bg-[#fbfbfa]"
            >
              <option value="ALL">كل الحالات</option>
              <option value="OD">OD (مع المندوب)</option>
              <option value="OK">OK (تم التسليم)</option>
              <option value="BL">BL (استلام فرع)</option>
              <option value="POSTPONED">مؤجل</option>
              <option value="CANCELLED">CANCELLED (ملغي)</option>
              <option value="CR">CR (رفض استلام)</option>
              <option value="RETURNED_TO_SENDER">مرتجع للشركة (أرشيف)</option>
            </select>
          </div>

          <div>
            <label className="block text-zinc-600 mb-1">فلتر الشيت:</label>
            <select
              value={filterSheet}
              onChange={e => setFilterSheet(e.target.value)}
              className="w-full border rounded-md p-2.5 bg-[#fbfbfa] font-mono"
            >
              <option value="ALL">كل الشيتات</option>
              {sheets.map(s => (
                <option key={s.id} value={s.sheetNumber}>
                  شيت رقم {s.sheetNumber} ({s.courierName})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-zinc-600 mb-1">من تاريخ:</label>
            <input
              type="date"
              value={filterStartDate}
              onChange={e => setFilterStartDate(e.target.value)}
              className="w-full border rounded-md p-2 bg-[#fbfbfa] font-mono"
            />
          </div>

          <div>
            <label className="block text-zinc-600 mb-1">إلى تاريخ:</label>
            <input
              type="date"
              value={filterEndDate}
              onChange={e => setFilterEndDate(e.target.value)}
              className="w-full border rounded-md p-2 bg-[#fbfbfa] font-mono"
            />
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t pt-4">
          <div className="font-bold text-zinc-700">
            عدد الأوردرات الجاهزة للتصدير:{' '}
            <span className="font-mono text-blue-700 text-sm font-semibold">{filteredOrders.length}</span>{' '}
            أوردر
            {selectedCompany && (
              <span className="mr-2 text-zinc-500 font-normal">
                (خاص بحساب شركة: <strong className="text-zinc-800 font-bold">{selectedCompany.name}</strong>)
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={handleExport}
            className="px-8 py-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-semibold text-xs shadow-lg  transition-all flex items-center justify-center gap-2"
          >
            <span>سحب شيت إكسيل {selectedCompany ? selectedCompany.name : 'شامل'} (.xlsx)</span>
          </button>
        </div>
      </div>

      <div className="bg-[#f8f8f6] rounded-lg border border-zinc-200 shadow-sm overflow-hidden text-xs">
        <div className="p-4 bg-[#fbfbfa] border-b font-bold text-zinc-700 flex items-center justify-between">
          <span>معاينة شيت الأبديت قبل السحب والتصدير:</span>
          <span className="text-[11px] text-zinc-400 font-normal">
            يتم تضمين كافة البيانات وحالات التسليم وملاحظات الشحنات
          </span>
        </div>
        <div className="overflow-x-auto max-h-80">
          <table className="w-full text-right">
            <thead className="bg-[#efefec] text-zinc-600 font-bold">
              <tr>
                <th className="p-2.5">البوليصة</th>
                <th className="p-2.5">الشركة</th>
                <th className="p-2.5">الشيت</th>
                <th className="p-2.5">العميل</th>
                <th className="p-2.5">الهاتف</th>
                <th className="p-2.5">السعر</th>
                <th className="p-2.5">الحالة</th>
                <th className="p-2.5">المندوب</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200">
              {filteredOrders.map(o => (
                <tr key={o.id} className="hover:bg-[#fbfbfa]">
                  <td className="p-2.5 font-mono font-bold text-zinc-800">{o.waybill}</td>
                  <td className="p-2.5 font-bold text-zinc-800">{o.companyName || o.senderName || '-'}</td>
                  <td className="p-2.5 font-mono">{o.sheetNumber ? `شيت ${o.sheetNumber}` : '-'}</td>
                  <td className="p-2.5 font-bold">{o.customerName}</td>
                  <td className="p-2.5 font-mono">{o.phone}</td>
                  <td className="p-2.5 font-mono font-bold text-zinc-900">{o.codAmount}</td>
                  <td className="p-2.5 font-bold text-indigo-700">{o.status}</td>
                  <td className="p-2.5">{o.courierName || 'غير موزع'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
