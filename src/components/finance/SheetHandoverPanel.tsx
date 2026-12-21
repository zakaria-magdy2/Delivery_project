import React, { useMemo } from 'react';
import type { CompanyItem, CourierItem, OrderItem, SheetItem } from '../../types';
import { buildSheetHandover } from '../../services/sheetHandoverCalc';

interface SheetHandoverPanelProps {
  sheet: SheetItem;
  sheetOrders: OrderItem[];
  companies: CompanyItem[];
  couriers: CourierItem[];
}

const fmt = (n: number | unknown): string => `${Number(n) || 0} ج.م`;

/**
 * ملخص عهدة المندوب (عرض فقط، محسوب محليا بنفس القواعد المالية):
 * المتوقع تسليمه = مجموع المحصل الفعلي — عمولة المندوب مستحق منفصل
 * لا يُخصم من العهدة. التسجيل المالي الدائم يتم عبر إقفال الشركة
 * (صفحة المحاسبة)، لا عبر تقفيل الشيت.
 */
export const SheetHandoverPanel: React.FC<SheetHandoverPanelProps> = ({
  sheet,
  sheetOrders,
  companies,
  couriers,
}) => {
  const preview = useMemo(
    () => buildSheetHandover(sheet, sheetOrders, companies, couriers),
    [sheet, sheetOrders, companies, couriers]
  );

  return (
    <div className="bg-[#f8f8f6] rounded-lg border-2 border-blue-200 shadow-sm overflow-hidden">
      <div className="p-4 bg-blue-50/60 border-b border-blue-200">
        <h3 className="text-sm font-bold text-zinc-900">ملخص عهدة المندوب — شيت [{sheet.sheetNumber}]</h3>
        <p className="text-[11px] text-zinc-500 mt-0.5 font-bold">
          المندوب {preview.courierName} — المتوقع = المحصل الفعلي فقط. عمولة المندوب مستحق منفصل لا يُخصم من العهدة.
          التسجيل المالي الدائم عبر إقفال الشركة (المحاسبة).
        </p>
      </div>

      <div className="p-4 space-y-4">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center text-xs">
          {[
            { label: 'أوردرات الشيت', value: String(preview.ordersCount), accent: 'text-zinc-800' },
            { label: 'إجمالي المتحصلات الفعلية (العهدة المتوقعة)', value: fmt(preview.expectedCash), accent: 'text-blue-700' },
            { label: 'استحقاق عمولة الشركة (ليست نقدا)', value: fmt(preview.companyCommissionTotal), accent: 'text-indigo-700' },
            { label: 'عمولة المندوب المستحقة (لا تُخصم من العهدة)', value: fmt(preview.courierPayoutsTotal), accent: 'text-amber-700' },
            { label: 'صافي عمولة المكتب', value: fmt(preview.officeNet), accent: 'text-purple-700' },
            { label: 'أوردرات بصفر تحصيل — لم يدفع فيها العميل (منها CR)', value: String(preview.zeroCollectionCount), accent: 'text-orange-700' },
            { label: 'بحاجة مراجعة (إسناد/تصنيف/مبلغ مفقود)', value: String(preview.reviewCount), accent: 'text-rose-700' },
            { label: 'الحالات المشمولة', value: preview.byOutcome.map(b => b.outcome).join('، ') || '—', accent: 'text-zinc-600' },
          ].map(c => (
            <div key={c.label} className="bg-white p-3 rounded-lg border border-zinc-200 shadow-sm">
              <span className="text-[11px] text-zinc-500 font-bold block">{c.label}</span>
              <span className={`text-base font-bold font-mono ${c.accent}`}>{c.value}</span>
            </div>
          ))}
        </div>

        <div className="overflow-x-auto bg-white rounded-lg border border-zinc-200">
          <table className="w-full text-right text-xs">
            <thead className="bg-[#efefec] text-zinc-700 font-bold">
              <tr>
                <th className="p-2.5">النتيجة</th>
                <th className="p-2.5 text-center">العدد</th>
                <th className="p-2.5 text-center">المحصل (نقد العملاء)</th>
                <th className="p-2.5 text-center">استحقاق الشركة</th>
                <th className="p-2.5 text-center">مستحق المندوب</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200">
              {preview.byOutcome.map(b => (
                <tr key={b.outcome} className={`hover:bg-[#fbfbfa] ${b.outcome === 'CR' ? 'bg-orange-50/60' : ''}`}>
                  <td className="p-2.5 font-bold">
                    {b.outcome}
                    {b.outcome === 'CR' && (
                      <span className="block text-[10px] text-orange-700">
                        مرفوض من العميل: صفر تحصيل، والعمولتان مستحقتان منفصلتان (ليستا نقدا محصلا)
                      </span>
                    )}
                    {b.outcome === 'EXCHANGE' && (
                      <span className="block text-[10px] text-zinc-500">
                        بلا سعر بديل مدخل = سعر الأوردر الأصلي؛ المدخل صراحة (حتى السالب) يُحترم
                      </span>
                    )}
                    {b.outcome === 'FULL' && (
                      <span className="block text-[10px] text-zinc-500">
                        مبلغ مفقود = صفر مؤقتا مع flag مراجعة (لا يُستبدل بسعر الأوردر)
                      </span>
                    )}
                  </td>
                  <td className="p-2.5 text-center font-mono">{b.count}</td>
                  <td className="p-2.5 text-center font-mono font-bold">{b.collected}</td>
                  <td className="p-2.5 text-center font-mono">{b.companyCommission}</td>
                  <td className="p-2.5 text-center font-mono">{b.courierCommission}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {preview.reviewOrderIds.length > 0 && (
          <div className="p-3 rounded-lg text-xs font-bold border bg-amber-50 border-amber-200 text-amber-800">
            بحاجة مراجعة ({preview.reviewOrderIds.length}) — إسناد مندوب مفقود، أو تصنيف غير محدد، أو مبلغ FULL مفقود (يُحتسب صفرا مؤقتا):{' '}
            {preview.orders.filter(o => o.needsReview).map(o => `${o.waybill} (${o.inclusionReason})`).join('، ')}
          </div>
        )}
      </div>
    </div>
  );
};
