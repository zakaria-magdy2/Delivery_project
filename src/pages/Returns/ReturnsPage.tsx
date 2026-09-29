import React, { useState, useCallback } from 'react';
import type { OrderItem } from '../../types';
import { sanitizeInput } from '../../security/sanitizer';
import { exportReturnsToExcel } from '../../services/excelService';

interface ReturnsPageProps {
  orders: OrderItem[];
  archiveOrders?: OrderItem[];
  onReturnOrders: (orderIds: string[]) => void | Promise<void>;
  onViewDetails: (orderId: string) => void;
}

export const ReturnsPage: React.FC<ReturnsPageProps> = ({
  orders,
  archiveOrders = [],
  onReturnOrders,
  onViewDetails,
}) => {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [filterCompany, setFilterCompany] = useState<string>('ALL');
  const [waybillInput, setWaybillInput] = useState<string>('');
  const [feedback, setFeedback] = useState<string>('');

  const returnableStatuses = ['CANCELLED', 'CR'];

  const allOrdersPool = React.useMemo(() => {
    const seen = new Set<string>();
    const res: OrderItem[] = [];
    [...orders, ...archiveOrders].forEach(o => {
      if (!seen.has(o.id)) {
        seen.add(o.id);
        res.push(o);
      }
    });
    return res;
  }, [orders, archiveOrders]);

  const returnableOrders = allOrdersPool.filter(o => {
    if (o.status === 'RETURNED_TO_SENDER') return false;
    if (returnableStatuses.includes(o.status)) return true;
    if (
      (o.status === 'OK' || o.status === 'COLLECTED') &&
      (o.subStatus === 'PARTIAL' || o.subStatus === 'SHIPPING_ONLY' || o.subStatus === 'EXCHANGE')
    ) {
      return !o.returnedToCompany && !o.returnedAt;
    }
    return false;
  });

  const companies = [...new Set(returnableOrders.map(o => o.companyName || o.senderName).filter(Boolean))];

  const filteredOrders = returnableOrders.filter(o => {
    if (filterCompany !== 'ALL' && o.companyName !== filterCompany && o.senderName !== filterCompany)
      return false;
    return true;
  });

  const handleToggle = (id: string) => {
    setSelectedIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  };

  const handleSelectAll = () => {
    if (selectedIds.length === filteredOrders.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filteredOrders.map(o => o.id));
    }
  };

  const handleInsertWaybills = useCallback(() => {
    const lines = waybillInput
      .split('\n')
      .map(l => sanitizeInput(l).trim())
      .filter(Boolean);
    if (lines.length === 0) {
      setFeedback('برجاء كتابة رقم بوليصة واحد على الأقل');
      return;
    }

    let added = 0;
    let notFound = 0;
    let alreadyAdded = 0;

    const newIds: string[] = [];
    lines.forEach(code => {
      const lowerCode = code.toLowerCase();
      if (
        selectedIds.some(id => {
          const o = returnableOrders.find(x => x.id === id);
          return o && o.waybill.toLowerCase() === lowerCode;
        })
      ) {
        alreadyAdded++;
        return;
      }
      const found = returnableOrders.find(o => o.waybill.toLowerCase() === lowerCode);
      if (found) {
        newIds.push(found.id);
        added++;
      } else {
        notFound++;
      }
    });

    if (newIds.length > 0) {
      setSelectedIds(prev => [...prev, ...newIds]);
    }

    const parts: string[] = [];
    if (added > 0) parts.push(`تمت إضافة ${added} بوليصة`);
    if (alreadyAdded > 0) parts.push(`${alreadyAdded} مضافة مسبقاً`);
    if (notFound > 0) parts.push(`${notFound} لم يتم العثور عليها`);
    setFeedback(parts.join(' — '));
    setWaybillInput('');
  }, [waybillInput, returnableOrders, selectedIds]);

  const handleReturn = async () => {
    if (selectedIds.length === 0) {
      setFeedback('برجاء تحديد أوردر واحد على الأقل لإرجاعه');
      return;
    }
    if (!confirm(`هل أنت متأكد من إرجاع ${selectedIds.length} أوردر للشركة؟ ستُنقل للأرشيف.`)) return;

    await onReturnOrders(selectedIds);
    setFeedback(`تم بنجاح إرجاع ${selectedIds.length} أوردر`);
    setSelectedIds([]);
  };

  const selectedTotal = filteredOrders
    .filter(o => selectedIds.includes(o.id))
    .reduce((sum, o) => sum + (Number(o.codAmount) || 0), 0);

  const handleExport = () => {
    const companyPart = filterCompany !== 'ALL' ? filterCompany.replace(/\s+/g, '_') : 'كل_الشركات';
    const selectedOrders = filteredOrders.filter(o => selectedIds.includes(o.id));
    exportReturnsToExcel(
      selectedOrders.length > 0 ? selectedOrders : filteredOrders,
      `مرتجعات_${companyPart}`
    );
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-zinc-900">المرتجعات</h2>
        <p className="text-xs text-zinc-500 mt-0.5">
          الأوردرات الملغاة أو المرفوضة أو التي بها مرتجع جزئي — حدد ما تريد إرجاعه للشركة
        </p>
      </div>

      {feedback && (
        <div
          className={`p-4 rounded-lg text-xs font-bold ${
            feedback.includes('تم') || feedback.includes('تمت')
              ? 'bg-emerald-50 text-emerald-900 border border-emerald-300'
              : 'bg-rose-50 text-rose-900 border border-rose-300'
          }`}
        >
          {feedback}
        </div>
      )}

      {/* فلتر الشركة + إحصائيات */}
      <div className="bg-[#f8f8f6] p-4 rounded-lg border border-zinc-200 shadow-sm flex flex-wrap items-center gap-4 text-xs font-bold">
        <div className="flex items-center gap-2">
          <span className="text-zinc-600">الشركة:</span>
          <select
            value={filterCompany}
            onChange={e => setFilterCompany(e.target.value)}
            className="border border-zinc-200 rounded-md px-3 py-2 bg-[#fbfbfa] text-zinc-800"
          >
            <option value="ALL">كل الشركات</option>
            {companies.map(c => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        <span className="text-zinc-500">|</span>

        <span className="text-zinc-700">
          المحدد: <strong className="font-mono text-rose-700 text-sm">{selectedIds.length}</strong>
        </span>
        {selectedIds.length > 0 && (
          <span className="text-zinc-700">
            المبلغ:{' '}
            <strong className="font-mono text-emerald-700 text-sm">{selectedTotal.toLocaleString()}</strong>
          </span>
        )}

        <div className="mr-auto flex items-center gap-3">
          <button
            onClick={handleSelectAll}
            className="px-4 py-2 bg-[#efefec] hover:bg-zinc-200 text-zinc-800 rounded-md font-bold transition-all"
          >
            {selectedIds.length === filteredOrders.length && filteredOrders.length > 0
              ? 'إلغاء تحديد الكل'
              : 'تحديد الكل'}
          </button>
          <button
            onClick={handleExport}
            className="px-4 py-2 bg-[#efefec] hover:bg-zinc-200 text-zinc-800 rounded-md font-bold transition-all"
          >
            تصدير Excel
          </button>
          <button
            onClick={handleReturn}
            className="px-6 py-2.5 bg-rose-600 hover:bg-rose-700 text-white rounded-md font-bold shadow-md transition-all"
          >
            إرجاع المحدد ({selectedIds.length})
          </button>
        </div>
      </div>

      {/* إدراج بوالص بال_textarea */}
      <div className="bg-[#f8f8f6] p-4 rounded-lg border border-zinc-200 shadow-sm">
        <label className="block text-xs font-bold text-zinc-700 mb-2">إدراج بوالص (بوليصة في كل سطر)</label>
        <textarea
          rows={3}
          value={waybillInput}
          onChange={e => setWaybillInput(e.target.value)}
          placeholder={'اكتب أو الصق أرقام البوالص — كل بوليصة في سطر منفصل\n\nمثال:\n123456789\n987654321'}
          className="w-full bg-[#fbfbfa] border border-zinc-300 text-zinc-900 px-4 py-3 rounded-lg text-xs font-mono resize-none focus:outline-none focus:ring-2 focus:ring-zinc-400"
        />
        <button
          type="button"
          onClick={handleInsertWaybills}
          disabled={!waybillInput.trim()}
          className="mt-2 px-6 py-2 bg-zinc-800 hover:bg-zinc-900 disabled:bg-zinc-400 text-zinc-100 rounded font-medium text-xs transition-colors"
        >
          إدراج
        </button>
      </div>

      {/* جدول الأوردرات */}
      {filteredOrders.length === 0 ? (
        <div className="bg-[#f8f8f6] p-8 rounded-lg border text-center text-zinc-400 text-xs font-bold">
          لا توجد أوردرات قابلة للإرجاع حالياً.
        </div>
      ) : (
        <div className="bg-[#f8f8f6] rounded-lg border border-zinc-200 shadow-sm overflow-hidden">
          <div className="overflow-x-auto max-h-[500px]">
            <table className="w-full text-right text-xs">
              <thead className="bg-[#efefec] text-zinc-700 font-bold sticky top-0">
                <tr>
                  <th className="p-3 text-center w-10">
                    <input
                      type="checkbox"
                      checked={selectedIds.length === filteredOrders.length && filteredOrders.length > 0}
                      onChange={handleSelectAll}
                      className="w-4 h-4 rounded cursor-pointer accent-rose-600"
                    />
                  </th>
                  <th className="p-3">البوليصة</th>
                  <th className="p-3">العميل</th>
                  <th className="p-3">الشركة</th>
                  <th className="p-3">المنطقة</th>
                  <th className="p-3 text-center">السعر</th>
                  <th className="p-3 text-center">الحالة</th>
                  <th className="p-3 text-center">التفاصيل</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200">
                {filteredOrders.map(o => {
                  const isChecked = selectedIds.includes(o.id);
                  const detail =
                    o.status === 'OK' && o.subStatus === 'PARTIAL'
                      ? 'تسليم جزئي'
                      : o.status === 'OK' && o.subStatus === 'SHIPPING_ONLY'
                        ? 'دفع شحن فقط'
                        : o.status === 'OK' && o.subStatus === 'EXCHANGE'
                          ? 'استبدال طرد'
                          : o.status === 'CR'
                            ? 'رفض استلام'
                            : '-';
                  return (
                    <tr
                      key={o.id}
                      className={`transition-colors cursor-pointer ${isChecked ? 'bg-rose-50' : 'hover:bg-[#fbfbfa]'}`}
                      onClick={() => handleToggle(o.id)}
                    >
                      <td className="p-3 text-center" onClick={e => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => handleToggle(o.id)}
                          className="w-4 h-4 rounded cursor-pointer accent-rose-600"
                        />
                      </td>
                      <td className="p-3">
                        <button
                          onClick={e => {
                            e.stopPropagation();
                            onViewDetails(o.id);
                          }}
                          className="font-mono font-semibold text-zinc-800 hover:text-zinc-600 underline underline-offset-2 decoration-dotted cursor-pointer"
                        >
                          {o.waybill}
                        </button>
                        {o.reverseWaybill && (
                          <div className="text-[10px] font-mono text-purple-700 font-bold mt-0.5">
                            عكسية: {o.reverseWaybill}
                          </div>
                        )}
                      </td>
                      <td className="p-3">
                        <div className="font-bold text-zinc-800">{o.customerName}</div>
                        <div className="font-mono text-[11px] text-zinc-400">{o.phone}</div>
                      </td>
                      <td className="p-3">
                        <div className="font-bold text-zinc-800">{o.companyName || o.senderName || '-'}</div>
                        {o.merchantCode && (
                          <span className="bg-zinc-100 text-zinc-600 px-1.5 py-0.5 rounded text-[10px] font-mono font-bold">
                            كود: {o.merchantCode}
                          </span>
                        )}
                      </td>
                      <td className="p-3 text-zinc-600">{o.zone}</td>
                      <td className="p-3 text-center font-mono font-bold text-zinc-900">{o.codAmount}</td>
                      <td className="p-3 text-center">
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                            o.status === 'CR'
                              ? 'bg-orange-50 text-orange-800'
                              : o.status === 'CANCELLED'
                                ? 'bg-rose-50 text-rose-800'
                                : 'bg-emerald-50 text-emerald-800'
                          }`}
                        >
                          {o.status === 'CR' ? 'CR' : o.status === 'CANCELLED' ? 'CANCELLED' : 'OK'}
                        </span>
                      </td>
                      <td className="p-3 text-center text-[11px] text-zinc-600">{detail}</td>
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

export default ReturnsPage;
