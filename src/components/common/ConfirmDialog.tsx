import React, { useEffect } from 'react';

interface ConfirmDialogProps {
  open: boolean;
  title?: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  isBusy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * حوار تأكيد موحد لكل عمليات الحذف المدمرة:
 * «هل أنت متأكد من الحذف؟» + [تأكيد الحذف] [إلغاء].
 * الإلغاء (زر/خلفية/Esc) لا يغيّر أي بيانات. التأكيد أثناء الانشغال
 * معطّل لمنع الإرسال المزدوج.
 */
export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  title = 'هل أنت متأكد من الحذف؟',
  description,
  confirmLabel = 'تأكيد الحذف',
  cancelLabel = 'إلغاء',
  isBusy = false,
  onConfirm,
  onCancel,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={() => {
        if (!isBusy) onCancel();
      }}
      role="presentation"
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        className="bg-white rounded-lg shadow-xl max-w-sm w-full p-5 space-y-4"
        onClick={e => e.stopPropagation()}
      >
        <div className="text-sm font-bold text-zinc-900">{title}</div>
        {description && <div className="text-xs text-zinc-600 font-bold">{description}</div>}
        <div className="flex gap-3 justify-end">
          <button
            type="button"
            onClick={onCancel}
            disabled={isBusy}
            className="px-5 py-2 bg-zinc-100 hover:bg-zinc-200 text-zinc-800 rounded-md text-xs font-bold transition-all disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={isBusy}
            className="px-5 py-2 bg-rose-700 hover:bg-rose-800 text-white rounded-md text-xs font-bold transition-all disabled:opacity-50"
          >
            {isBusy ? 'جاري الحذف...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
