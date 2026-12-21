import React, { useState } from 'react';
import { sanitizeInput } from '../../security/sanitizer';
import { playBeep } from '../../services/soundService';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';

interface ZonesPageProps {
  zones: string[];
  couriersCountByZone: Record<string, number>;
  onAddZone: (name: string) => void;
  onDeleteZone: (name: string) => void;
}

export const ZonesPage: React.FC<ZonesPageProps> = ({
  zones,
  couriersCountByZone,
  onAddZone,
  onDeleteZone,
}) => {
  const [name, setName] = useState<string>('');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = sanitizeInput(name).trim();
    if (!clean) {
      setFeedback({ type: 'error', text: 'يرجى كتابة اسم خط السير' });
      return;
    }
    try {
      onAddZone(clean);
      setName('');
      setFeedback({ type: 'success', text: `تمت إضافة خط السير [${clean}] بنجاح` });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: `فشل إضافة خط السير: ${err instanceof Error ? err.message : 'خطأ غير معروف'}`,
      });
      playBeep('error');
    }
  };

  const handleDelete = (zone: string) => {
    setPendingDelete(zone);
  };

  const confirmDelete = () => {
    if (!pendingDelete) return;
    const zone = pendingDelete;
    setPendingDelete(null);
    try {
      onDeleteZone(zone);
      setFeedback({ type: 'success', text: `تم حذف خط السير [${zone}] بنجاح` });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: `فشل حذف خط السير: ${err instanceof Error ? err.message : 'خطأ غير معروف'}`,
      });
      playBeep('error');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-zinc-900">خطوط السير</h2>
        <p className="text-xs text-zinc-500 mt-0.5">
          أضف مناطق وخطوط السير الخاصة بك لتظهر في قوائم المناديب والشيتات والبيك أب
        </p>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-lg text-xs font-bold border ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {feedback.text}
        </div>
      )}

      <form
        onSubmit={handleCreate}
        className="bg-[#f8f8f6] p-5 rounded-lg border border-zinc-200/80 shadow-sm space-y-4"
      >
        <h3 className="text-xs font-semibold text-zinc-800 border-b border-zinc-200 pb-2">
          إضافة خط سير جديد
        </h3>
        <div className="flex flex-col sm:flex-row gap-3">
          <input
            type="text"
            required
            placeholder="مثال: مدينة العبور"
            value={name}
            onChange={e => setName(e.target.value)}
            className="flex-1 bg-[#fbfbfa] border border-zinc-300 px-3 py-2 rounded-md text-xs font-bold text-zinc-800 focus:outline-none focus:border-zinc-500"
          />
          <button
            type="submit"
            className="px-5 py-2 bg-zinc-800 hover:bg-zinc-900 text-zinc-100 rounded-md text-xs font-bold transition-colors"
          >
            حفظ خط السير
          </button>
        </div>
      </form>

      <div className="bg-[#f8f8f6] rounded-lg border border-zinc-200/80 shadow-sm overflow-hidden text-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-right">
            <thead className="bg-[#efefec] text-zinc-700 font-medium">
              <tr>
                <th className="p-3">خط السير</th>
                <th className="p-3 text-center">عدد المناديب عليه</th>
                <th className="p-3 text-center">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200/70">
              {zones.length === 0 ? (
                <tr>
                  <td colSpan={3} className="p-6 text-center text-zinc-400 font-bold">
                    لا توجد خطوط سير — أضف أول خط سير من النموذج بالأعلى
                  </td>
                </tr>
              ) : (
                zones.map(z => (
                  <tr key={z} className="hover:bg-[#fbfbfa] transition-colors">
                    <td className="p-3 font-semibold text-zinc-900">{z}</td>
                    <td className="p-3 text-center">
                      <span className="font-mono font-bold bg-zinc-100 text-zinc-700 px-2.5 py-1 rounded-md">
                        {couriersCountByZone[z] || 0}
                      </span>
                    </td>
                    <td className="p-3 text-center">
                      <button
                        onClick={() => handleDelete(z)}
                        className="px-3 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded-md text-[11px] font-bold transition-colors"
                      >
                        حذف
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
      <ConfirmDialog
        open={pendingDelete !== null}
        description={pendingDelete ? `خط السير [${pendingDelete}] — سيتم حذفه نهائيا إن لم يكن مستخدما` : undefined}
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
};
