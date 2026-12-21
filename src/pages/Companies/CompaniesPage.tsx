import React, { useState } from 'react';
import type { CompanyItem } from '../../types';
import { sanitizeInput } from '../../security/sanitizer';
import { getTodayDateStr } from '../../utils/dateUtils';
import { playBeep } from '../../services/soundService';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import { CompanyDetails } from './CompanyDetails';
import type { CompanyCommissionHistoryEntry } from '../../services/serverData';

interface CompaniesPageProps {
  companies: CompanyItem[];
  onAddCompany: (newComp: CompanyItem) => void | Promise<void>;
  onDeleteCompany: (id: string) => void | Promise<void>;
  onUpdateCompany: (id: string, updates: Partial<CompanyItem> & { commissionReason?: string }) => void | Promise<void>;
  onCompanyCommissionHistory: (companyId: string) => Promise<CompanyCommissionHistoryEntry[] | Record<string, unknown>[]>;
}

export const CompaniesPage: React.FC<CompaniesPageProps> = ({
  companies,
  onAddCompany,
  onDeleteCompany,
  onUpdateCompany,
  onCompanyCommissionHistory,
}) => {
  const [name, setName] = useState<string>('');
  const [phone, setPhone] = useState<string>('');
  const [commission, setCommission] = useState<number>(0);
  const [notes, setNotes] = useState<string>('');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<Partial<CompanyItem> & { commissionReason?: string }>({});
  const [pendingDelete, setPendingDelete] = useState<{ id: string; name: string } | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [detailsId, setDetailsId] = useState<string | null>(null);

  const detailsCompany = detailsId ? companies.find(c => c.id === detailsId) || null : null;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = sanitizeInput(name);
    if (!cleanName) {
      setFeedback({ type: 'error', text: 'يرجى كتابة اسم الشركة' });
      playBeep('error');
      return;
    }
    if (cleanName.length < 2) {
      setFeedback({ type: 'error', text: 'اسم الشركة يجب أن يكون حرفين على الأقل' });
      playBeep('error');
      return;
    }

    const newCompany: CompanyItem = {
      id: 'comp-' + Date.now(),
      name: cleanName,
      phone: sanitizeInput(phone),
      commission: Number(commission) || 0,
      notes: sanitizeInput(notes),
      createdAt: getTodayDateStr(),
    };

    try {
      await onAddCompany(newCompany);
      setName('');
      setPhone('');
      setCommission(0);
      setNotes('');
      setFeedback({ type: 'success', text: `تمت إضافة شركة [${cleanName}] بنجاح` });
      playBeep('success');
    } catch (err) {
      setFeedback({ type: 'error', text: `فشل إضافة الشركة: ${err instanceof Error ? err.message : 'خطأ غير معروف'}` });
      playBeep('error');
    }
  };

  const startEdit = (company: CompanyItem) => {
    setEditingId(company.id);
    setEditForm({
      name: company.name,
      phone: company.phone || '',
      commission: company.commission || 0,
      notes: company.notes || '',
    });
  };

  const saveEdit = async (id: string) => {
    try {
      await onUpdateCompany(id, editForm);
      setEditingId(null);
      setEditForm({});
      setFeedback({ type: 'success', text: 'تم تحديث بيانات الشركة بنجاح' });
      playBeep('success');
    } catch (err) {
      setFeedback({ type: 'error', text: `فشل تحديث الشركة: ${err instanceof Error ? err.message : 'خطأ غير معروف'}` });
      playBeep('error');
    }
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditForm({});
  };

  const handleDelete = (id: string, name: string) => {
    setPendingDelete({ id, name });
  };

  const confirmDelete = async () => {
    if (!pendingDelete || isDeleting) return;
    setIsDeleting(true);
    try {
      await onDeleteCompany(pendingDelete.id);
      setFeedback({ type: 'success', text: `تم حذف شركة [${pendingDelete.name}] بنجاح` });
      playBeep('success');
      setPendingDelete(null);
    } catch (err) {
      setFeedback({ type: 'error', text: `فشل حذف الشركة: ${err instanceof Error ? err.message : 'خطأ غير معروف'}` });
      playBeep('error');
      setPendingDelete(null);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-zinc-900">إدارة الشركات</h2>
        <p className="text-xs text-zinc-500 mt-0.5">
          إضافة وتعديل بيانات الشركات لربط شيتات البيك أب والحسابات بها — اضغط اسم الشركة لعرض تفاصيلها وسجل عمولاتها
        </p>
      </div>

      {detailsCompany && (
        <CompanyDetails
          company={detailsCompany}
          onFetchHistory={onCompanyCommissionHistory}
          onBack={() => setDetailsId(null)}
        />
      )}

      {!detailsCompany && (
        <>
          {feedback && (
        <div
          className={`p-3.5 rounded-lg border text-xs font-medium ${
            feedback.type === 'success'
              ? 'bg-emerald-50 text-emerald-900 border-emerald-300'
              : 'bg-rose-50 text-rose-900 border-rose-300'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* نموذج إضافة شركة */}
      <form
        onSubmit={handleCreate}
        className="bg-[#f8f8f6] p-5 rounded-lg border border-zinc-200/80 shadow-sm space-y-4"
      >
        <h3 className="text-xs font-semibold text-zinc-800 border-b border-zinc-200 pb-2">
          إضافة شركة جديدة
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          <div>
            <label className="block text-zinc-700 font-medium mb-1">اسم الشركة (مطلوب):</label>
            <input
              type="text"
              required
              placeholder="مثال: شركة تليجراف"
              value={name}
              onChange={e => setName(e.target.value)}
              className="w-full bg-[#fbfbfa] border border-zinc-300 px-3 py-2 rounded-md text-zinc-900 focus:outline-none focus:border-zinc-500 font-medium"
            />
          </div>

          <div>
            <label className="block text-zinc-700 font-medium mb-1">رقم الهاتف / المتابعة:</label>
            <input
              type="text"
              placeholder="010XXXXXXXX"
              value={phone}
              onChange={e => setPhone(e.target.value)}
              className="w-full bg-[#fbfbfa] border border-zinc-300 px-3 py-2 rounded-md font-mono text-zinc-900 focus:outline-none focus:border-zinc-500"
            />
          </div>

          <div>
            <label className="block text-zinc-700 font-medium mb-1">عمولة الشركة (ج.م):</label>
            <input
              type="number"
              min="0"
              placeholder="مثال: 35"
              value={commission}
              onChange={e => setCommission(Number(e.target.value))}
              className="w-full bg-[#fbfbfa] border border-zinc-300 px-3 py-2 rounded-md font-mono font-bold text-emerald-700 focus:outline-none focus:border-zinc-500"
            />
          </div>

          <div>
            <label className="block text-zinc-700 font-medium mb-1">ملاحظات الحساب:</label>
            <input
              type="text"
              placeholder="ملاحظات الاتفاق أو مواعيد التقفيل"
              value={notes}
              onChange={e => setNotes(e.target.value)}
              className="w-full bg-[#fbfbfa] border border-zinc-300 px-3 py-2 rounded-md text-zinc-900 focus:outline-none focus:border-zinc-500"
            />
          </div>
        </div>

        <button
          type="submit"
          className="px-5 py-2 bg-zinc-800 hover:bg-zinc-900 text-zinc-100 rounded-md text-xs font-medium transition-colors"
        >
          حفظ الشركة
        </button>
      </form>

      {/* قائمة الشركات الحالية */}
      <div className="bg-[#f8f8f6] rounded-lg border border-zinc-200/80 shadow-sm overflow-hidden text-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-right">
            <thead className="bg-[#efefec] text-zinc-700 font-medium">
              <tr>
                <th className="p-3">اسم الشركة</th>
                <th className="p-3">الهاتف</th>
                <th className="p-3 text-center">عمولة الشركة (ج.م)</th>
                <th className="p-3">ملاحظات</th>
                <th className="p-3 text-center">تاريخ الإضافة</th>
                <th className="p-3 text-center">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200/70">
              {companies.map(c => {
                const isEditing = editingId === c.id;
                return (
                  <tr
                    key={c.id}
                    className={`hover:bg-[#fbfbfa] transition-colors ${isEditing ? 'bg-blue-50/50' : ''}`}
                  >
                    <td className="p-3">
                      {isEditing ? (
                        <input
                          type="text"
                          value={editForm.name || ''}
                          onChange={e => setEditForm({ ...editForm, name: e.target.value })}
                          className="w-full bg-[#fbfbfa] border border-zinc-300 px-3 py-2 rounded-md text-zinc-900 font-medium focus:outline-none"
                          autoFocus
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => setDetailsId(c.id)}
                          className="font-semibold text-blue-700 hover:text-blue-900 underline underline-offset-2 decoration-dotted cursor-pointer"
                          title="عرض تفاصيل الشركة وسجل العمولات"
                        >
                          {c.name}
                        </button>
                      )}
                    </td>
                    <td className="p-3">
                      {isEditing ? (
                        <input
                          type="text"
                          value={editForm.phone || ''}
                          onChange={e => setEditForm({ ...editForm, phone: e.target.value })}
                          className="w-full bg-[#fbfbfa] border border-zinc-300 px-3 py-2 rounded-md font-mono text-zinc-900 focus:outline-none"
                        />
                      ) : (
                        <span className="font-mono text-zinc-700">{c.phone || '-'}</span>
                      )}
                    </td>
                    <td className="p-3 text-center">
                      {isEditing ? (
                        <div className="space-y-1">
                          <input
                            type="number"
                            min="0"
                            value={editForm.commission || 0}
                            onChange={e => setEditForm({ ...editForm, commission: Number(e.target.value) })}
                            className="w-24 mx-auto bg-[#fbfbfa] border border-zinc-300 px-2 py-1.5 rounded-md font-mono font-bold text-zinc-700 focus:outline-none"
                          />
                          {Number(editForm.commission ?? 0) !== Number(c.commission ?? 0) && (
                            <input
                              type="text"
                              value={editForm.commissionReason || ''}
                              onChange={e => setEditForm({ ...editForm, commissionReason: e.target.value })}
                              placeholder="سبب تغيير العمولة (يُسجَّل)"
                              className="w-full bg-[#fbfbfa] border border-amber-300 px-2 py-1 rounded-md text-[11px] text-zinc-900 focus:outline-none"
                            />
                          )}
                        </div>
                      ) : (
                        <span className="font-mono font-bold bg-zinc-100 text-zinc-700 px-2.5 py-1 rounded-md">
                          {c.commission ?? 0}
                        </span>
                      )}
                    </td>
                    <td className="p-3">
                      {isEditing ? (
                        <input
                          type="text"
                          value={editForm.notes || ''}
                          onChange={e => setEditForm({ ...editForm, notes: e.target.value })}
                          className="w-full bg-[#fbfbfa] border border-zinc-300 px-3 py-2 rounded-md text-zinc-900 focus:outline-none"
                        />
                      ) : (
                        <span className="text-zinc-600">{c.notes || '-'}</span>
                      )}
                    </td>
                    <td className="p-3 text-center font-mono text-zinc-500">{c.createdAt}</td>
                    <td className="p-3 text-center">
                      {isEditing ? (
                        <div className="flex items-center justify-center gap-2">
                          <button
                            onClick={() => saveEdit(c.id)}
                            className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-md text-[11px] font-bold transition-colors"
                          >
                            حفظ
                          </button>
                          <button
                            onClick={cancelEdit}
                            className="px-3 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded-md text-[11px] font-bold transition-colors"
                          >
                            إلغاء
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center justify-center gap-2">
                          <button
                            onClick={() => startEdit(c)}
                            className="px-3 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-[11px] font-bold transition-colors"
                          >
                            تعديل
                          </button>
                          <button
                            onClick={() => handleDelete(c.id, c.name)}
                            className="px-3 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded-md text-[11px] font-bold transition-colors"
                          >
                            حذف
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      <ConfirmDialog
        open={pendingDelete !== null}
        description={pendingDelete ? `شركة [${pendingDelete.name}] — سيتم حذفها نهائيا إن لم تكن مرتبطة بأوردرات` : undefined}
        isBusy={isDeleting}
        onConfirm={() => void confirmDelete()}
        onCancel={() => {
          if (!isDeleting) setPendingDelete(null);
        }}
      />
        </>
      )}
    </div>
  );
};
