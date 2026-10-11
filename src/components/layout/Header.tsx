import React from 'react';
import { formatArabicFullDate } from '../../utils/dateUtils';
import { DATA_MODE } from '../../config/dataMode';
import { useAuth } from '../../contexts/AuthContext';

interface HeaderProps {
  currentTab: string;
  isOrderDetailsOpen: boolean;
}

export const Header: React.FC<HeaderProps> = ({ currentTab, isOrderDetailsOpen }) => {
  const { logout } = useAuth();
  const getPageTitle = (): string => {
    if (isOrderDetailsOpen) return 'تفاصيل الأوردر ومسار الشحنة';
    switch (currentTab) {
      case 'dashboard':
        return 'لوحة الإحصائيات';
      case 'companies':
        return 'إدارة الشركات';
      case 'pickup':
        return 'رفع شيت البيك أب واستلام مخزن';
      case 'status_update':
        return 'تحديث حالات البوالص';
      case 'search':
        return 'البحث والاستعلام عن الشحنات';
      case 'sheets':
        return 'شيتات المناديب والتوزيع';
      case 'unupdated_sheets':
        return 'شيتات لم يتم تحديثها ومتابعة المناديب';
      case 'couriers':
        return 'إدارة المناديب وعمولات الشحن';
      case 'zones':
        return 'إدارة خطوط السير';
      case 'returns':
        return 'إقفال الشيت والمرتجعات للشركة';
      case 'archive':
        return 'أرشيف المرتجعات السابقة';
      case 'financial_settlement':
        return 'تقفيل الشيتات والحسابات';
      case 'accounting':
        return 'كشف حساب الشركات (تقرير)';
      case 'performance':
        return 'أداء الشركات (تقرير)';
      case 'export_excel':
        return 'سحبة الأبديت وتصدير الإكسيل للشركات';
      default:
        return 'نظام الشحن اللوجستي';
    }
  };

  return (
    <header className="h-12 bg-[#f8f8f6] border-b border-zinc-200 px-6 flex items-center justify-between">
      <div className="text-xs font-semibold text-zinc-800">
        <span>{getPageTitle()}</span>
      </div>
      <div className="text-[11px] text-zinc-500 font-medium flex items-center gap-3">
        <span
          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
            DATA_MODE === 'server' ? 'bg-green-100 text-green-700' : 'bg-zinc-100 text-zinc-600'
          }`}
        >
          {DATA_MODE === 'server' ? 'خادم متصل' : 'محلي'}
        </span>
        <span>{formatArabicFullDate()}</span>
        {DATA_MODE === 'server' && (
          <button onClick={logout} className="text-red-500 hover:text-red-700 font-semibold transition">
            خروج
          </button>
        )}
      </div>
    </header>
  );
};
