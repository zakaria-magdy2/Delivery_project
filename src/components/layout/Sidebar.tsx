import React, { useRef } from 'react';
import { DEFAULT_USERS } from '../../utils/constants';

interface SidebarProps {
  currentTab: string;
  onSelectTab: (tab: string) => void;
  sheetsCount: number;
  currentUser: string;
  users: string[];
  onSelectUser: (user: string) => void;
  onBackup: () => void;
  onRestore: (file?: File) => void;
  onResetData: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  currentTab,
  onSelectTab,
  sheetsCount,
  currentUser,
  users,
  onSelectUser,
  onBackup,
  onRestore,
  onResetData,
}) => {
  const restoreInputRef = useRef<HTMLInputElement>(null);

  return (
    <aside className="w-60 bg-[#1e1f22] text-zinc-300 flex flex-col flex-shrink-0 border-l border-zinc-800 select-none">
      <div className="p-4 border-b border-zinc-800 flex items-center justify-between">
        <div>
          <h1 className="font-semibold text-sm text-zinc-100 leading-tight">إكسبريس لوجستيك</h1>
          <p className="text-[11px] text-zinc-500">نظام إدارة الشحن</p>
        </div>
      </div>

      <nav className="flex-1 p-2 space-y-1 overflow-y-auto text-xs font-medium">
        <button
          onClick={() => onSelectTab('dashboard')}
          className={`w-full flex items-center justify-between px-3 py-2.5 rounded-md transition-colors ${
            currentTab === 'dashboard'
              ? 'bg-zinc-800 text-zinc-100 font-semibold'
              : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200'
          }`}
        >
          <span>الإحصائيات</span>
        </button>

        <button
          onClick={() => onSelectTab('companies')}
          className={`w-full flex items-center justify-between px-3 py-2.5 rounded-md transition-colors ${
            currentTab === 'companies'
              ? 'bg-zinc-800 text-zinc-100 font-semibold'
              : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200'
          }`}
        >
          <span>إدارة الشركات</span>
        </button>

        <button
          onClick={() => onSelectTab('pickup')}
          className={`w-full flex items-center justify-between px-3 py-2.5 rounded-md transition-colors ${
            currentTab === 'pickup'
              ? 'bg-zinc-800 text-zinc-100 font-semibold'
              : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200'
          }`}
        >
          <span>رفع شيت البيك أب</span>
        </button>

        <button
          onClick={() => onSelectTab('status_update')}
          className={`w-full flex items-center justify-between px-3 py-2.5 rounded-md transition-colors ${
            currentTab === 'status_update'
              ? 'bg-zinc-800 text-zinc-100 font-semibold'
              : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200'
          }`}
        >
          <span>تحديث حالات البوالص</span>
        </button>

        <button
          onClick={() => onSelectTab('search')}
          className={`w-full flex items-center justify-between px-3 py-2.5 rounded-md transition-colors ${
            currentTab === 'search'
              ? 'bg-zinc-800 text-zinc-100 font-semibold'
              : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200'
          }`}
        >
          <span>البحث</span>
        </button>

        <button
          onClick={() => onSelectTab('sheets')}
          className={`w-full flex items-center justify-between px-3 py-2.5 rounded-md transition-colors ${
            currentTab === 'sheets'
              ? 'bg-zinc-800 text-zinc-100 font-semibold'
              : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200'
          }`}
        >
          <span>شيتات التوزيع</span>
        </button>

        <button
          onClick={() => onSelectTab('unupdated_sheets')}
          className={`w-full flex items-center justify-between px-3 py-2.5 rounded-md transition-colors ${
            currentTab === 'unupdated_sheets'
              ? 'bg-zinc-800 text-zinc-100 font-semibold'
              : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200'
          }`}
        >
          <span>شيتات لم يتم تحديثها</span>
          <span className="bg-zinc-700 text-zinc-200 text-[10px] px-2 py-0.5 rounded font-mono">
            {sheetsCount}
          </span>
        </button>

        <button
          onClick={() => onSelectTab('courier_return')}
          className={`w-full flex items-center justify-between px-3 py-2.5 rounded-md transition-colors ${
            currentTab === 'courier_return'
              ? 'bg-zinc-800 text-zinc-100 font-semibold'
              : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200'
          }`}
        >
          <span>عودة مندوب</span>
        </button>

        <button
          onClick={() => onSelectTab('couriers')}
          className={`w-full flex items-center justify-between px-3 py-2.5 rounded-md transition-colors ${
            currentTab === 'couriers'
              ? 'bg-zinc-800 text-zinc-100 font-semibold'
              : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200'
          }`}
        >
          <span>المناديب والعمولات</span>
        </button>

        <button
          onClick={() => onSelectTab('zones')}
          className={`w-full flex items-center justify-between px-3 py-2.5 rounded-md transition-colors ${
            currentTab === 'zones'
              ? 'bg-zinc-800 text-zinc-100 font-semibold'
              : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200'
          }`}
        >
          <span>خطوط السير</span>
        </button>

        <button
          onClick={() => onSelectTab('returns')}
          className={`w-full flex items-center justify-between px-3 py-2.5 rounded-md transition-colors ${
            currentTab === 'returns'
              ? 'bg-zinc-800 text-zinc-100 font-semibold'
              : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200'
          }`}
        >
          <span>المرتجعات</span>
        </button>

        <button
          onClick={() => onSelectTab('archive')}
          className={`w-full flex items-center justify-between px-3 py-2.5 rounded-md transition-colors ${
            currentTab === 'archive'
              ? 'bg-zinc-800 text-zinc-100 font-semibold'
              : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200'
          }`}
        >
          <span>أرشيف الشحنات</span>
        </button>

        <button
          onClick={() => onSelectTab('financial_settlement')}
          className={`w-full flex items-center justify-between px-3 py-2.5 rounded-md transition-colors ${
            currentTab === 'financial_settlement'
              ? 'bg-zinc-800 text-zinc-100 font-semibold'
              : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200'
          }`}
        >
          <span>تقفيل الشيتات</span>
        </button>

        <button
          onClick={() => onSelectTab('accounting')}
          className={`w-full flex items-center justify-between px-3 py-2.5 rounded-md transition-colors ${
            currentTab === 'accounting'
              ? 'bg-zinc-800 text-zinc-100 font-semibold'
              : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200'
          }`}
        >
          <span>كشف الحساب</span>
        </button>

        <button
          onClick={() => onSelectTab('performance')}
          className={`w-full flex items-center justify-between px-3 py-2.5 rounded-md transition-colors ${
            currentTab === 'performance'
              ? 'bg-zinc-800 text-zinc-100 font-semibold'
              : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200'
          }`}
        >
          <span>أداء الشركات</span>
        </button>

        <button
          onClick={() => onSelectTab('export_excel')}
          className={`w-full flex items-center justify-between px-3 py-2.5 rounded-md transition-colors ${
            currentTab === 'export_excel'
              ? 'bg-zinc-800 text-zinc-100 font-semibold'
              : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200'
          }`}
        >
          <span>سحبة الأبديت (إكسيل)</span>
        </button>
      </nav>

      <div className="p-3 border-t border-zinc-800 space-y-2 text-[11px] text-zinc-500">
        <label className="block">
          <span className="mb-1 block">المستخدم الحالي:</span>
          <select
            value={currentUser}
            onChange={e => onSelectUser(e.target.value)}
            className="w-full bg-zinc-800 text-zinc-200 border border-zinc-700 rounded-md px-2 py-1.5 font-bold focus:outline-none cursor-pointer"
          >
            {users.length > 0
              ? users.map(u => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))
              : DEFAULT_USERS.map(u => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
          </select>
        </label>

        <div className="grid grid-cols-2 gap-2">
          <button
            onClick={onBackup}
            className="px-2 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 rounded-md font-bold transition-colors"
            title="حفظ نسخة احتياطية كاملة من بيانات النظام"
          >
            نسخ احتياطي
          </button>
          <button
            onClick={() => restoreInputRef.current?.click()}
            className="px-2 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 rounded-md font-bold transition-colors"
            title="استعادة بيانات من نسخة احتياطية سابقة"
          >
            استعادة
          </button>
          <input
            ref={restoreInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={e => {
              const file = e.target.files?.[0];
              if (file) onRestore(file);
              e.target.value = '';
            }}
          />
        </div>

        <div className="flex items-center justify-between pt-1">
          <span>النظام متصل</span>
          <button onClick={onResetData} className="text-zinc-400 hover:text-zinc-200 transition-colors">
            مسح البيانات
          </button>
        </div>
      </div>
    </aside>
  );
};
