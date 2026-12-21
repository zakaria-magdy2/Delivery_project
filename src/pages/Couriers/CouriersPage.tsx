import React, { useState } from 'react';
import type { CourierItem } from '../../types';
import { sanitizeInput, sanitizePhone, sanitizeNumber } from '../../security/sanitizer';
import { playBeep } from '../../services/soundService';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';

interface CouriersPageProps {
  couriers: CourierItem[];
  zones: string[];
  onAddCourier: (newCourier: CourierItem) => void | Promise<void>;
  onDeleteCourier: (id: string) => void | Promise<void>;
  onUpdateCourierCommission: (id: string, newCommission: number) => void | Promise<void>;
}

export const CouriersPage: React.FC<CouriersPageProps> = ({
  couriers,
  zones,
  onAddCourier,
  onDeleteCourier,
  onUpdateCourierCommission,
}) => {
  const [name, setName] = useState<string>('');
  const [phone, setPhone] = useState<string>('');
  const [zone, setZone] = useState<string>(zones[0] || 'الإسماعيلية');
  const [commission, setCommission] = useState<number>(20);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ id: string; name: string } | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = sanitizeInput(name);
    if (!cleanName) {
      setFeedback({ type: 'error', text: 'برجاء كتابة اسم المندوب' });
      playBeep('error');
      return;
    }
    if (cleanName.length < 2) {
      setFeedback({ type: 'error', text: 'اسم المندوب يجب أن يكون حرفين على الأقل' });
      playBeep('error');
      return;
    }

    const cleanedPhone = sanitizePhone(phone);
    if (phone.trim() && (cleanedPhone.length < 10 || cleanedPhone.length > 20)) {
      setFeedback({ type: 'error', text: 'رقم هاتف المندوب يجب أن يكون بين 10 و 20 رقماً' });
      playBeep('error');
      return;
    }

    const newCourier: CourierItem = {
      id: 'c-' + Date.now(),
      name: cleanName,
      phone: cleanedPhone || '01000000000',
      zone: zone || zones[0] || 'الإسماعيلية',
      commission: sanitizeNumber(commission, 20),
    };

    try {
      await onAddCourier(newCourier);
      setName('');
      setPhone('');
      setCommission(20);
      setFeedback({ type: 'success', text: `تم بنجاح إضافة المندوب [${cleanName}] بعمولة ${commission} ج.م لكل شحنة` });
      playBeep('success');
    } catch (err) {
      setFeedback({ type: 'error', text: `فشل إضافة المندوب: ${err instanceof Error ? err.message : 'خطأ غير معروف'}` });
      playBeep('error');
    }
  };

  const handleDelete = (id: string, name: string) => {
    setPendingDelete({ id, name });
  };

  const confirmDelete = async () => {
    if (!pendingDelete || isDeleting) return;
    setIsDeleting(true);
    try {
      await onDeleteCourier(pendingDelete.id);
      setFeedback({ type: 'success', text: `تم حذف المندوب [${pendingDelete.name}] بنجاح` });
      playBeep('success');
      setPendingDelete(null);
    } catch (err) {
      setFeedback({ type: 'error', text: `فشل حذف المندوب: ${err instanceof Error ? err.message : 'خطأ غير معروف'}` });
      playBeep('error');
      setPendingDelete(null);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-zinc-900">إدارة مناديب الشحن والعمولات</h2>
        <p className="text-xs text-zinc-500 mt-0.5">
          أضف المناديب وحدد رقم التليفون، الزون، والعمولة المالية المستحقة عن كل شحنة مسلّمة
        </p>
      </div>

      {feedback && (
        <div
          className={`p-4 rounded-lg border text-xs font-bold ${
            feedback.type === 'success'
              ? 'bg-emerald-50 text-emerald-900 border-emerald-300'
              : 'bg-rose-50 text-rose-900 border-rose-300'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* نموذج إضافة مندوب */}
      <form
        onSubmit={handleCreate}
        className="bg-[#f8f8f6] p-6 rounded-lg border border-zinc-200 shadow-sm space-y-4"
      >
        <h3 className="text-sm font-bold text-zinc-800 border-b pb-2">إضافة مندوب جديد:</h3>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 text-xs font-bold">
          <div>
            <label className="block text-zinc-700 mb-1">اسم المندوب الثلاثي:</label>
            <input
              type="text"
              required
              placeholder="مثال: أحمد محمود التوني"
              value={name}
              onChange={e => setName(e.target.value)}
              className="w-full bg-[#fbfbfa] border border-zinc-300 px-3.5 py-2.5 rounded-md font-bold text-zinc-900 focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div>
            <label className="block text-zinc-700 mb-1">رقم الهاتف:</label>
            <input
              type="text"
              required
              placeholder="010XXXXXXXX"
              value={phone}
              onChange={e => setPhone(e.target.value)}
              className="w-full bg-[#fbfbfa] border border-zinc-300 px-3.5 py-2.5 rounded-md font-mono text-zinc-900 focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div>
            <label className="block text-zinc-700 mb-1">منطقة العمل / خط السير:</label>
            <select
              value={zone}
              onChange={e => setZone(e.target.value)}
              className="w-full bg-[#fbfbfa] border border-zinc-300 px-3.5 py-2.5 rounded-md font-bold text-zinc-900"
            >
              {zones.map(z => (
                <option key={z} value={z}>
                  {z}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-zinc-700 mb-1">عمولة المندوب عن الشحنة (ج.م):</label>
            <input
              type="number"
              min="0"
              required
              value={commission}
              onChange={e => setCommission(Number(e.target.value))}
              className="w-full bg-[#fbfbfa] border border-zinc-300 px-3.5 py-2.5 rounded-md font-mono font-bold text-emerald-700 focus:ring-2 focus:ring-blue-500"
            />
          </div>
        </div>

        <button
          type="submit"
          className="px-6 py-2.5 bg-zinc-800 hover:bg-zinc-900 text-zinc-100 rounded-md text-xs font-bold shadow-md transition-all"
        >
          حفظ المندوب
        </button>
      </form>

      {/* جدول المناديب */}
      <div className="bg-[#f8f8f6] rounded-lg border border-zinc-200 shadow-sm overflow-hidden text-xs">
        <div className="p-4 bg-[#fbfbfa] border-b font-bold text-zinc-700">
          قائمة المناديب المسجلين بالسيستم ({couriers.length} مندوب)
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-right">
            <thead className="bg-[#efefec] text-zinc-700 font-bold">
              <tr>
                <th className="p-3">اسم المندوب</th>
                <th className="p-3">الهاتف</th>
                <th className="p-3">منطقة التوزيع</th>
                <th className="p-3 text-center">العمولة عن كل شحنة</th>
                <th className="p-3 text-center">إجراء</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200">
              {couriers.map(c => (
                <tr key={c.id} className="hover:bg-[#fbfbfa]">
                  <td className="p-3 font-bold text-zinc-900">{c.name}</td>
                  <td className="p-3 font-mono font-bold text-blue-700">{c.phone}</td>
                  <td className="p-3 font-medium text-zinc-700">{c.zone}</td>
                  <td className="p-3 text-center">
                    <span className="font-mono font-bold bg-zinc-100 text-zinc-700 px-3 py-1 rounded-md">
                      {c.commission ?? 20}
                    </span>
                  </td>
                  <td className="p-3 text-center">
                    <button
                      onClick={() => {
                        const newComm = prompt(
                          `تعديل عمولة المندوب [${c.name}] (ج.م):`,
                          String(c.commission ?? 20)
                        );
                        if (newComm !== null && !isNaN(Number(newComm))) {
                          onUpdateCourierCommission(c.id, Number(newComm));
                        }
                      }}
                      className="text-blue-600 hover:text-blue-800 font-bold px-2 py-1"
                    >
                      تعديل العمولة
                    </button>
                    <button
                      onClick={() => handleDelete(c.id, c.name)}
                      className="text-rose-600 hover:text-rose-800 font-bold px-2 py-1 mr-2"
                    >
                      حذف
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <ConfirmDialog
        open={pendingDelete !== null}
        description={pendingDelete ? `مندوب [${pendingDelete.name}] — سيتم حذفه نهائيا إن لم يكن مرتبطا بأوردرات` : undefined}
        isBusy={isDeleting}
        onConfirm={() => void confirmDelete()}
        onCancel={() => {
          if (!isDeleting) setPendingDelete(null);
        }}
      />
    </div>
  );
};
