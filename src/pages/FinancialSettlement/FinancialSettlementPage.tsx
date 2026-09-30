import React, { useState, useMemo, useCallback } from 'react';
import type { OrderItem, CompanyItem, CourierItem } from '../../types';
import { exportSettlementToExcel } from '../../services/excelService';
import { sanitizeWaybill } from '../../security/sanitizer';
import { playBeep } from '../../services/soundService';

interface FinancialSettlementPageProps {
  orders: OrderItem[];
  archiveOrders?: OrderItem[];
  companies: CompanyItem[];
  couriers: CourierItem[];
  onSettleOrders?: (orderIds: string[]) => void | Promise<void>;
  onViewDetails?: (orderId: string) => void;
}

type SettlementTab = 'PENDING' | 'COLLECTED' | 'ALL';

export const FinancialSettlementPage: React.FC<FinancialSettlementPageProps> = ({
  orders,
  archiveOrders = [],
  companies,
  couriers,
  onSettleOrders,
  onViewDetails,
}) => {
  const [activeTab, setActiveTab] = useState<SettlementTab>('PENDING');
  const [selectedCompanyId, setSelectedCompanyId] = useState<string>('ALL');
  const [selectedCourierId, setSelectedCourierId] = useState<string>('ALL');
  const [filterStartDate, setFilterStartDate] = useState<string>('');
  const [filterEndDate, setFilterEndDate] = useState<string>('');
  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([]);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // حقل كتابة أو مسح البوالص بالباركود
  const [waybillInput, setWaybillInput] = useState<string>('');
  const [waybillMatchingResult, setWaybillMatchingResult] = useState<{
    matched: number;
    notFound: string[];
  } | null>(null);

  const selectedCompany = companies.find(c => c.id === selectedCompanyId);

  const dateKey = (o: OrderItem) => o.settledAt || o.deliveredAt || o.shippingDate || '';

  // الأوردرات المحتسبة ماليا: المسلمة بكل أنواعها + المرفوضة بعد وصول المندوب
  const isHandled = useCallback((o: OrderItem): boolean => o.status === 'OK' || o.status === 'CR', []);

  // الحساب المالي لكل شحنة — العمولة فقط بدون أي شحن
  const collectedOf = (o: OrderItem): number => Number(o.collectedAmount ?? 0) || 0;

  const commissionOf = (o: OrderItem): number => {
    const courier = couriers.find(c => c.id === o.courierId);
    return o.courierCommission ?? courier?.commission ?? 0;
  };

  const companyCommissionOf = (o: OrderItem): number =>
    Number(o.companyCommission) || companies.find(c => c.id === o.companyId)?.commission || 0;

  const merchantPayableOf = (o: OrderItem): number => {
    return Math.max(0, collectedOf(o) - companyCommissionOf(o));
  };

  // الشحنات النشطة الجاهزة للتوريد (OK + CR)
  const pendingOrdersAll = useMemo(() => {
    return orders.filter(o => isHandled(o));
  }, [orders, isHandled]);

  // الشحنات المورّدة مسبقاً (COLLECTED) من الأرشيف وأي أوردرات مسددة
  const collectedOrdersAll = useMemo(() => {
    const seen = new Set<string>();
    const res: OrderItem[] = [];
    [...archiveOrders, ...orders].forEach(o => {
      if (o.status === 'COLLECTED' && !seen.has(o.id)) {
        seen.add(o.id);
        res.push(o);
      }
    });
    return res;
  }, [archiveOrders, orders]);

  // تصفية الشحنات الجاهزة للتوريد حسب الشركة والفلاتر
  const pendingSettlementOrders = useMemo(() => {
    return pendingOrdersAll.filter(o => {
      if (selectedCompanyId !== 'ALL' && o.companyId !== selectedCompanyId) return false;
      if (selectedCourierId !== 'ALL' && o.courierId !== selectedCourierId) return false;
      const d = dateKey(o)?.slice(0, 10);
      if (d) {
        if (filterStartDate && d < filterStartDate) return false;
        if (filterEndDate && d > filterEndDate) return false;
      }
      return true;
    });
  }, [pendingOrdersAll, selectedCompanyId, selectedCourierId, filterStartDate, filterEndDate]);

  // تصفية الشحنات المورّدة مسبقاً
  const settledOrders = useMemo(() => {
    return collectedOrdersAll.filter(o => {
      if (selectedCompanyId !== 'ALL' && o.companyId !== selectedCompanyId) return false;
      if (selectedCourierId !== 'ALL' && o.courierId !== selectedCourierId) return false;
      const d = dateKey(o)?.slice(0, 10);
      if (d) {
        if (filterStartDate && d < filterStartDate) return false;
        if (filterEndDate && d > filterEndDate) return false;
      }
      return true;
    });
  }, [collectedOrdersAll, selectedCompanyId, selectedCourierId, filterStartDate, filterEndDate]);

  const displayOrders = useMemo(() => {
    if (activeTab === 'PENDING') return pendingSettlementOrders;
    if (activeTab === 'COLLECTED') return settledOrders;
    return [...pendingSettlementOrders, ...settledOrders];
  }, [activeTab, pendingSettlementOrders, settledOrders]);

  // الشحنات المحددة حالياً بواسطة المستخدم للتوريد
  const selectedOrders = useMemo(() => {
    return pendingSettlementOrders.filter(o => selectedOrderIds.includes(o.id));
  }, [pendingSettlementOrders, selectedOrderIds]);

  // حسابات الشحنات المعروضة إجمالاً — العمولة فقط
  const totalCollected = displayOrders.reduce((s, o) => s + collectedOf(o), 0);
  const totalMerchantPayable = displayOrders.reduce((s, o) => s + merchantPayableOf(o), 0);
  const totalCommissions = displayOrders.reduce((s, o) => s + commissionOf(o), 0);
  const totalCompanyCommissions = displayOrders.reduce((s, o) => s + companyCommissionOf(o), 0);
  const netOfficeProfit = totalCompanyCommissions - totalCommissions;

  // حسابات الشحنات المحددة فقط للتوريد
  const selectedCollected = selectedOrders.reduce((s, o) => s + collectedOf(o), 0);
  const selectedMerchantPayable = selectedOrders.reduce((s, o) => s + merchantPayableOf(o), 0);
  const selectedCommissions = selectedOrders.reduce((s, o) => s + commissionOf(o), 0);
  const selectedCompanyCommissions = selectedOrders.reduce((s, o) => s + companyCommissionOf(o), 0);
  const selectedNetOfficeProfit = selectedCompanyCommissions - selectedCommissions;

  // تفصيلة كل شركة: عدد الأوردرات والمحصل والعمولة والصافي
  const companyBreakdown = useMemo(() => {
    const map = new Map<string, { name: string; count: number; collected: number; commission: number }>();
    displayOrders.forEach(o => {
      const key = o.companyId || o.companyName;
      const entry = map.get(key) || { name: o.companyName, count: 0, collected: 0, commission: 0 };
      entry.count += 1;
      entry.collected += Number(o.collectedAmount ?? 0) || 0;
      entry.commission +=
        Number(o.companyCommission) || companies.find(c => c.id === o.companyId)?.commission || 0;
      map.set(key, entry);
    });
    return [...map.values()].sort((a, b) => b.commission - a.commission);
  }, [displayOrders, companies]);

  // تفصيلة كل مندوب: عدد الأوردرات والمستحق له
  const courierBreakdown = useMemo(() => {
    const map = new Map<string, { name: string; count: number; payout: number }>();
    displayOrders.forEach(o => {
      const key = o.courierId || o.courierName || 'بدون مندوب';
      const entry = map.get(key) || { name: o.courierName || 'بدون مندوب', count: 0, payout: 0 };
      entry.count += 1;
      const courier = couriers.find(c => c.id === o.courierId);
      entry.payout += o.courierCommission ?? courier?.commission ?? 0;
      map.set(key, entry);
    });
    return [...map.values()].sort((a, b) => b.payout - a.payout);
  }, [displayOrders, couriers]);

  // مطابقة وتحديد البوالص من خلال التكست إيريا
  const handleMatchWaybillsFromText = useCallback(() => {
    const rawTokens = waybillInput
      .split(/[\n,;\s]+/)
      .map(t => sanitizeWaybill(t.trim()))
      .filter(Boolean);

    if (rawTokens.length === 0) {
      setFeedback({ type: 'error', text: 'يرجى لصق أو مسح أرقام البوالص في مربع النص' });
      playBeep('error');
      return;
    }

    const matchedIds: string[] = [];
    const notFoundList: string[] = [];

    rawTokens.forEach(token => {
      const upper = token.toUpperCase();
      const match = pendingSettlementOrders.find(
        o =>
          o.waybill.toUpperCase() === upper || (o.reverseWaybill && o.reverseWaybill.toUpperCase() === upper)
      );
      if (match) {
        if (!matchedIds.includes(match.id)) {
          matchedIds.push(match.id);
        }
      } else {
        if (!notFoundList.includes(token)) {
          notFoundList.push(token);
        }
      }
    });

    setSelectedOrderIds(matchedIds);
    setWaybillMatchingResult({
      matched: matchedIds.length,
      notFound: notFoundList,
    });

    if (matchedIds.length > 0) {
      playBeep('success');
      setFeedback({
        type: 'success',
        text: `تم بنجاح مطابقة وتحديد ${matchedIds.length} بوليصة جاهزة للتوريد${
          notFoundList.length > 0 ? ` (${notFoundList.length} بوليصة غير موجودة أو ليست مسلمة/مرفوضة)` : ''
        }`,
      });
    } else {
      playBeep('error');
      setFeedback({
        type: 'error',
        text: 'لم يتم العثور على أي من البوالص المدخلة ضمن الشحنات الجاهزة للتوريد حالياً (تأكد من اختيار الشركة المناسبة أو أنها مسلمة/مرفوضة)',
      });
    }
  }, [waybillInput, pendingSettlementOrders]);

  // تحديد / إلغاء تحديد فردي
  const handleToggleSelect = (id: string) => {
    setSelectedOrderIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  };

  // تحديد كل المعروض
  const handleSelectAll = () => {
    const selectable = pendingSettlementOrders.map(o => o.id);
    if (selectedOrderIds.length === selectable.length && selectable.length > 0) {
      setSelectedOrderIds([]);
    } else {
      setSelectedOrderIds(selectable);
    }
  };

  const handleClearSelection = () => {
    setSelectedOrderIds([]);
    setWaybillInput('');
    setWaybillMatchingResult(null);
  };

  // توريد الحساب للشركة (تحويل إلى COLLECTED ونقلها للأرشيف)
  const handleBulkSettle = async () => {
    if (selectedOrderIds.length === 0) {
      setFeedback({ type: 'error', text: 'يرجى تحديد شحنة واحدة على الأقل لتوريد حسابها' });
      playBeep('error');
      return;
    }

    if (
      !confirm(
        `تأكيد توريد حساب ${selectedOrderIds.length} شحنة للشركة؟\n` +
          `إجمالي صافي المبلغ المطلوب توريده: ${selectedMerchantPayable.toLocaleString()} ج.م\n` +
          `سيتم تحويل حالتها إلى COLLECTED ونقلها من السيستم النشط إلى الأرشيف.`
      )
    ) {
      return;
    }

    try {
      setIsSubmitting(true);
      if (onSettleOrders) {
        await onSettleOrders(selectedOrderIds);
      }
      playBeep('success');
      setFeedback({
        type: 'success',
        text: `تم بنجاح توريد حساب ${selectedOrderIds.length} شحنة بمبلغ ${selectedMerchantPayable.toLocaleString()} ج.م ونقلها للأرشيف المالي بنجاح!`,
      });
      setSelectedOrderIds([]);
      setWaybillInput('');
      setWaybillMatchingResult(null);
      setActiveTab('COLLECTED');
    } catch (err) {
      playBeep('error');
      setFeedback({
        type: 'error',
        text: `فشل توريد الحسابات: ${err instanceof Error ? err.message : 'خطأ غير معروف'}`,
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  // تصدير الشيتات المحددة أو المعروضة
  const handleExportCompanySettlement = (targetOrders: OrderItem[], prefix: string = 'سحبة_حسابات') => {
    const title = selectedCompany
      ? `${prefix}_${selectedCompany.name.replace(/\s+/g, '_')}`
      : `${prefix}_الشركات`;
    const feesMap = new Map(targetOrders.map(o => [o.id, commissionOf(o)]));
    const companyFeesMap = new Map(targetOrders.map(o => [o.id, companyCommissionOf(o)]));
    exportSettlementToExcel(targetOrders, feesMap, title, companyFeesMap);
  };

  return (
    <div className="space-y-6">
      {/* عنوان الصفحة والتبويبات الرئيسية */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-zinc-900">سحبة الحسابات والتقفيل المالي</h2>
          <p className="text-xs text-zinc-500 mt-0.5">
            تحديد الشحنات المسلمة والمرفوضة (OK/CR)، حساب العمولات، وتوريد الحساب ونقلها للأرشيف (COLLECTED)
          </p>
        </div>

        {/* أزرار التبويب بين بانتظار التوريد والموردة */}
        <div className="flex bg-zinc-200 p-1.5 rounded-lg text-xs font-bold self-start sm:self-auto">
          <button
            onClick={() => {
              setActiveTab('PENDING');
            }}
            className={`px-4 py-2 rounded-md transition-all ${
              activeTab === 'PENDING'
                ? 'bg-zinc-800 text-zinc-100 shadow'
                : 'text-zinc-700 hover:text-zinc-900'
            }`}
          >
            بانتظار التوريد للشركة ({pendingSettlementOrders.length})
          </button>
          <button
            onClick={() => {
              setActiveTab('COLLECTED');
              setSelectedOrderIds([]);
            }}
            className={`px-4 py-2 rounded-md transition-all ${
              activeTab === 'COLLECTED'
                ? 'bg-zinc-800 text-zinc-100 shadow'
                : 'text-zinc-700 hover:text-zinc-900'
            }`}
          >
            سجل الحسابات المورّدة ({settledOrders.length})
          </button>
          <button
            onClick={() => {
              setActiveTab('ALL');
              setSelectedOrderIds([]);
            }}
            className={`px-4 py-2 rounded-md transition-all ${
              activeTab === 'ALL' ? 'bg-zinc-800 text-zinc-100 shadow' : 'text-zinc-700 hover:text-zinc-900'
            }`}
          >
            الكل ({pendingSettlementOrders.length + settledOrders.length})
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`p-4 rounded-lg text-xs font-bold ${
            feedback.type === 'success'
              ? 'bg-emerald-50 text-emerald-900 border border-emerald-300'
              : 'bg-rose-50 text-rose-900 border border-rose-300'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* شريط الفلاتر */}
      <div className="bg-[#f8f8f6] p-5 rounded-lg border border-zinc-200 shadow-sm grid grid-cols-1 sm:grid-cols-4 gap-4 text-xs font-bold">
        <div>
          <label className="block text-zinc-700 mb-1">حدد الشركة:</label>
          <select
            value={selectedCompanyId}
            onChange={e => {
              setSelectedCompanyId(e.target.value);
              setSelectedOrderIds([]);
            }}
            className="w-full bg-[#fbfbfa] border border-zinc-300 p-2.5 rounded-md font-bold text-zinc-900"
          >
            <option value="ALL">كل الشركات (حسابات عامة)</option>
            {companies.map(c => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-zinc-700 mb-1">المندوب:</label>
          <select
            value={selectedCourierId}
            onChange={e => setSelectedCourierId(e.target.value)}
            className="w-full bg-[#fbfbfa] border border-zinc-300 p-2.5 rounded-md font-bold text-zinc-900"
          >
            <option value="ALL">كل المناديب</option>
            {couriers.map(c => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-zinc-700 mb-1">من تاريخ:</label>
          <input
            type="date"
            value={filterStartDate}
            onChange={e => setFilterStartDate(e.target.value)}
            className="w-full border rounded-md p-2 bg-[#fbfbfa] font-mono text-zinc-800"
          />
        </div>

        <div>
          <label className="block text-zinc-700 mb-1">إلى تاريخ:</label>
          <input
            type="date"
            value={filterEndDate}
            onChange={e => setFilterEndDate(e.target.value)}
            className="w-full border rounded-md p-2 bg-[#fbfbfa] font-mono text-zinc-800"
          />
        </div>
      </div>

      {/* صندوق تحديد البوالص للتوريد (Textarea + باركود) — يظهر في تبويب بانتظار التوريد */}
      {activeTab === 'PENDING' && (
        <div className="bg-[#f8f8f6] p-5 rounded-lg border-2 border-dashed border-zinc-300 shadow-sm space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-zinc-800">
                تحديد بوالص التوريد (Textarea / قارئ باركود)
              </h3>
              <p className="text-xs text-zinc-500">
                الصق أرقام البوالص أو امسحها بمسدس الباركود لتحديد ما سيتم توريده فقط وحساب مستحقاته فوراً
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleSelectAll}
                className="px-3 py-1.5 bg-[#efefec] hover:bg-zinc-200 text-zinc-800 rounded text-xs font-bold transition-colors"
              >
                تحديد كل الشحنات الجاهزة ({pendingSettlementOrders.length})
              </button>
              {selectedOrderIds.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearSelection}
                  className="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-800 rounded text-xs font-bold transition-colors"
                >
                  إلغاء التحديد ({selectedOrderIds.length})
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-4 gap-4 items-start">
            <div className="lg:col-span-3 space-y-2">
              <textarea
                value={waybillInput}
                onChange={e => setWaybillInput(e.target.value)}
                placeholder="الصق أو امسح البوالص هنا (كل بوليصة في سطر، أو مفصولة بمسافة)..."
                rows={3}
                className="w-full p-3 bg-white border border-zinc-300 rounded-lg font-mono text-xs font-bold text-zinc-800 focus:outline-none focus:border-zinc-500 shadow-inner"
              />
              {waybillMatchingResult && (
                <div className="text-[11px] font-bold space-y-1">
                  <div className="text-emerald-700">
                    تمت مطابقة وتحديد: {waybillMatchingResult.matched} بوليصة
                  </div>
                  {waybillMatchingResult.notFound.length > 0 && (
                    <div className="text-rose-700 font-mono">
                      بوالص لم يتم العثور عليها أو ليست جاهزة للتوريد:{' '}
                      {waybillMatchingResult.notFound.join('، ')}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="lg:col-span-1 space-y-2">
              <button
                type="button"
                onClick={handleMatchWaybillsFromText}
                className="w-full py-3 bg-zinc-800 hover:bg-zinc-900 text-zinc-100 font-semibold text-xs rounded-lg shadow transition-all flex items-center justify-center gap-2"
              >
                تحديد البوالص من النص
              </button>
              <div className="text-[11px] text-zinc-400 text-center">
                جاهز للتوريد حالياً: {pendingSettlementOrders.length} شحنة
              </div>
            </div>
          </div>
        </div>
      )}

      {/* بطاقة حسابات الشحنات المحددة للتوريد حالياً */}
      {activeTab === 'PENDING' && selectedOrderIds.length > 0 && (
        <div className="bg-emerald-50/60 p-5 rounded-lg border-2 border-emerald-400 shadow-md space-y-4 animate-in fade-in duration-200">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-emerald-200 pb-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="bg-emerald-700 text-white font-mono text-xs font-bold px-2 py-0.5 rounded">
                  {selectedOrderIds.length} شحنة محددة
                </span>
                <h3 className="text-sm font-bold text-emerald-950">
                  الحساب الإجمالي للشحنات المحددة للتوريد حالياً
                </h3>
              </div>
              <p className="text-xs text-emerald-800 mt-0.5">
                مستحقات الشركة وصافي الربح المحسوب بناءً على الشحنات المحددة فقط
              </p>
            </div>

            <div className="flex items-center gap-3">
              <button
                onClick={() => handleExportCompanySettlement(selectedOrders, 'سحبة_محددة_للتوريد')}
                className="px-4 py-2 bg-white hover:bg-emerald-100 border border-emerald-400 text-emerald-900 font-bold text-xs rounded-lg transition-all"
              >
                تصدير شيت بالمحدد (.xlsx)
              </button>

              {onSettleOrders && (
                <button
                  onClick={handleBulkSettle}
                  disabled={isSubmitting}
                  className="px-6 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs rounded-lg shadow-lg transition-all"
                >
                  {isSubmitting
                    ? 'جاري التوريد...'
                    : `اعتماد توريد (${selectedOrderIds.length}) شحنة للشركة ونقل للأرشيف`}
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 text-center">
            <div className="bg-white p-3 rounded-lg border border-emerald-200 shadow-sm">
              <span className="text-[11px] text-zinc-500 font-bold block">المحصل من العملاء</span>
              <span className="text-base font-semibold font-mono text-blue-700">
                {selectedCollected.toLocaleString()} ج.م
              </span>
            </div>

            <div className="bg-white p-3 rounded-lg border border-emerald-200 shadow-sm">
              <span className="text-[11px] text-zinc-500 font-bold block">عمولات الشركة</span>
              <span className="text-base font-semibold font-mono text-zinc-700">
                {selectedCompanyCommissions.toLocaleString()} ج.م
              </span>
            </div>

            <div className="bg-white p-3 rounded-lg border border-emerald-200 shadow-sm">
              <span className="text-[11px] text-zinc-500 font-bold block">عمولات المناديب</span>
              <span className="text-base font-semibold font-mono text-amber-700">
                {selectedCommissions.toLocaleString()} ج.م
              </span>
            </div>

            <div className="bg-emerald-100/70 p-3 rounded-lg border-2 border-emerald-400 shadow-sm col-span-2 sm:col-span-1">
              <span className="text-[11px] text-emerald-900 font-bold block">
                صافي مستحق الشركة المطلوب سداده
              </span>
              <span className="text-lg font-bold font-mono text-emerald-800">
                {selectedMerchantPayable.toLocaleString()} ج.م
              </span>
            </div>

            <div className="bg-white p-3 rounded-lg border border-emerald-200 shadow-sm col-span-2 sm:col-span-1">
              <span className="text-[11px] text-purple-900 font-bold block">صافي ربح المكتب</span>
              <span className="text-base font-bold font-mono text-purple-700">
                {selectedNetOfficeProfit.toLocaleString()} ج.م
              </span>
            </div>
          </div>
        </div>
      )}

      {/* كروت الملخص المالي العام */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-[#f8f8f6] p-5 rounded-lg border border-zinc-200 shadow-sm space-y-1">
          <span className="text-xs text-zinc-500 font-bold">المحصل من العملاء (نقداً)</span>
          <div className="text-xl font-semibold font-mono text-blue-700">
            {totalCollected.toLocaleString()}
          </div>
          <p className="text-[11px] text-zinc-400">عن {displayOrders.length} شحنة معروضة</p>
        </div>

        <div className="bg-[#f8f8f6] p-5 rounded-lg border border-zinc-200 shadow-sm space-y-1">
          <span className="text-xs text-zinc-500 font-bold">صافي مستحق الشركة الراسلة</span>
          <div className="text-xl font-semibold font-mono text-emerald-700">
            {totalMerchantPayable.toLocaleString()}
          </div>
          <p className="text-[11px] text-emerald-600 font-bold">
            {activeTab === 'COLLECTED' ? 'تم توريده لـ' : 'يورد لحساب'} {selectedCompany?.name || 'الشركات'}
          </p>
        </div>

        <div className="bg-[#f8f8f6] p-5 rounded-lg border border-zinc-200 shadow-sm space-y-1">
          <span className="text-xs text-zinc-500 font-bold">عمولات الشركات (للمكتب)</span>
          <div className="text-xl font-semibold font-mono text-indigo-700">
            {totalCompanyCommissions.toLocaleString()}
          </div>
          <p className="text-[11px] text-zinc-400">عن الشحنات المعروضة</p>
        </div>

        <div className="bg-[#f8f8f6] p-5 rounded-lg border border-zinc-200 shadow-sm space-y-1">
          <span className="text-xs text-zinc-500 font-bold">عمولات المناديب</span>
          <div className="text-xl font-semibold font-mono text-amber-700">
            {totalCommissions.toLocaleString()}
          </div>
          <p className="text-[11px] text-zinc-400">مستحقة للمناديب</p>
        </div>

        <div className="bg-[#f8f8f6] p-5 rounded-lg border border-zinc-200 shadow-sm space-y-1">
          <span className="text-xs text-zinc-500 font-bold">صافي ربح المكتب</span>
          <div className="text-xl font-semibold font-mono text-purple-700">
            {netOfficeProfit.toLocaleString()}
          </div>
          <p className="text-[11px] text-zinc-400">عمولة الشركات − عمولات المناديب</p>
        </div>
      </div>

      {/* تفصيلة كل شركة وكل مندوب */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-[#f8f8f6] rounded-lg border border-zinc-200 shadow-sm overflow-hidden">
          <div className="p-4 bg-[#fbfbfa] border-b font-bold text-zinc-700 text-xs">
            حساب كل شركة على حدة ({companyBreakdown.length} شركة)
          </div>
          <div className="overflow-x-auto max-h-72">
            <table className="w-full text-right text-xs">
              <thead className="bg-[#efefec] text-zinc-700 font-bold sticky top-0">
                <tr>
                  <th className="p-2.5">الشركة</th>
                  <th className="p-2.5 text-center">الأوردرات</th>
                  <th className="p-2.5 text-center">المحصل</th>
                  <th className="p-2.5 text-center">العمولة</th>
                  <th className="p-2.5 text-center">صافي الشركة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200">
                {companyBreakdown.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="p-6 text-center text-zinc-400 font-bold">
                      لا توجد بيانات مطابقة.
                    </td>
                  </tr>
                ) : (
                  companyBreakdown.map(c => (
                    <tr key={c.name} className="hover:bg-[#fbfbfa]">
                      <td className="p-2.5 font-bold text-zinc-800">{c.name}</td>
                      <td className="p-2.5 text-center font-mono">{c.count}</td>
                      <td className="p-2.5 text-center font-mono font-bold text-blue-700">
                        {c.collected.toLocaleString()}
                      </td>
                      <td className="p-2.5 text-center font-mono font-bold text-indigo-700">
                        {c.commission.toLocaleString()}
                      </td>
                      <td className="p-2.5 text-center font-mono font-bold text-emerald-700">
                        {Math.max(0, c.collected - c.commission).toLocaleString()}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-[#f8f8f6] rounded-lg border border-zinc-200 shadow-sm overflow-hidden">
          <div className="p-4 bg-[#fbfbfa] border-b font-bold text-zinc-700 text-xs">
            مستحق كل مندوب ({courierBreakdown.length} مندوب)
          </div>
          <div className="overflow-x-auto max-h-72">
            <table className="w-full text-right text-xs">
              <thead className="bg-[#efefec] text-zinc-700 font-bold sticky top-0">
                <tr>
                  <th className="p-2.5">المندوب</th>
                  <th className="p-2.5 text-center">الأوردرات</th>
                  <th className="p-2.5 text-center">المستحق له</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200">
                {courierBreakdown.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="p-6 text-center text-zinc-400 font-bold">
                      لا توجد بيانات مطابقة.
                    </td>
                  </tr>
                ) : (
                  courierBreakdown.map(c => (
                    <tr key={c.name} className="hover:bg-[#fbfbfa]">
                      <td className="p-2.5 font-bold text-zinc-800">{c.name}</td>
                      <td className="p-2.5 text-center font-mono">{c.count}</td>
                      <td className="p-2.5 text-center font-mono font-bold text-amber-700">
                        {c.payout.toLocaleString()} ج.م
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* زر سحب شيت حسابات اليوم بالإكسيل */}
      <div className="bg-[#f8f8f6] p-5 rounded-lg border border-zinc-200 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h4 className="text-sm font-bold text-zinc-800">
            {activeTab === 'PENDING'
              ? 'شحنات جاهزة للتوريد والتقفيل للشركة'
              : activeTab === 'COLLECTED'
                ? 'سجل الشحنات التي تم توريد حسابها بالفعل (COLLECTED)'
                : 'كل الشحنات المسلمة والموردة'}
          </h4>
          <p className="text-xs text-zinc-500 mt-0.5">
            {displayOrders.length} شحنة معروضة —{' '}
            {selectedCompany ? `الشركة: ${selectedCompany.name}` : 'كل الشركات'}
          </p>
        </div>

        <button
          onClick={() => handleExportCompanySettlement(displayOrders, 'سحبة_شيت_حسابات')}
          className="px-6 py-3 bg-emerald-700 hover:bg-emerald-800 text-white font-semibold text-xs rounded-lg shadow transition-all"
        >
          سحب شيت حسابات المعروض (.xlsx)
        </button>
      </div>

      {/* جدول الأوردرات */}
      <div className="bg-[#f8f8f6] rounded-lg border border-zinc-200 shadow-sm overflow-hidden text-xs">
        <div className="p-4 bg-[#fbfbfa] border-b font-bold text-zinc-700 flex items-center justify-between">
          <div className="flex items-center gap-3">
            {activeTab !== 'COLLECTED' && (
              <button
                type="button"
                onClick={handleSelectAll}
                className="px-3 py-1 bg-[#efefec] hover:bg-zinc-200 text-zinc-800 rounded text-xs transition-colors"
              >
                {selectedOrderIds.length > 0 && selectedOrderIds.length === pendingSettlementOrders.length
                  ? 'إلغاء تحديد الكل'
                  : 'تحديد كل الشحنات الجاهزة (OK/CR)'}
              </button>
            )}
            <span>
              الشحنات ({displayOrders.length} شحنة)
              {selectedOrderIds.length > 0 && (
                <span className="text-blue-700 mr-2 font-mono">(محدد: {selectedOrderIds.length} شحنة)</span>
              )}
            </span>
          </div>
          <span className="text-zinc-500 font-normal">
            {activeTab === 'PENDING'
              ? 'حدد الشحنات بالـ Checkbox أو التكست إيريا لتوريدها للأرشيف'
              : 'شحنات متقفلة ومورّدة للشركة ومحفوظة في الأرشيف'}
          </span>
        </div>

        <div className="overflow-x-auto max-h-96">
          <table className="w-full text-right">
            <thead className="bg-[#efefec] text-zinc-700 font-bold sticky top-0">
              <tr>
                {activeTab !== 'COLLECTED' && <th className="p-2.5 text-center w-10">تحديد</th>}
                <th className="p-2.5">البوليصة</th>
                <th className="p-2.5">الشركة</th>
                <th className="p-2.5">العميل</th>
                <th className="p-2.5 text-center">المطلوب</th>
                <th className="p-2.5 text-center">المحصل الفعلي</th>
                <th className="p-2.5 text-center">عمولة الشركة</th>
                <th className="p-2.5 text-center">عمولة المندوب</th>
                <th className="p-2.5 text-center">صافي مستحق الشركة</th>
                <th className="p-2.5 text-center">الحالة</th>
                <th className="p-2.5">المندوب</th>
                <th className="p-2.5 text-center">التاريخ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200">
              {displayOrders.length === 0 ? (
                <tr>
                  <td colSpan={12} className="p-8 text-center text-zinc-400 font-bold">
                    لا توجد شحنات مطابقة للفلاتر والتبويب الحالي.
                  </td>
                </tr>
              ) : (
                displayOrders.map(o => {
                  const isChecked = selectedOrderIds.includes(o.id);
                  const isSettleable = o.status === 'OK' || o.status === 'CR';
                  return (
                    <tr
                      key={o.id}
                      className={`transition-colors hover:bg-[#fbfbfa] ${isChecked ? 'bg-blue-50/70' : ''}`}
                    >
                      {activeTab !== 'COLLECTED' && (
                        <td className="p-2.5 text-center">
                          {isSettleable ? (
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => handleToggleSelect(o.id)}
                              className="w-4 h-4 rounded cursor-pointer accent-blue-600"
                            />
                          ) : (
                            <span className="text-zinc-300 font-mono text-[10px]">مورد</span>
                          )}
                        </td>
                      )}
                      <td className="p-2.5 font-mono font-semibold text-blue-600">
                        <button
                          onClick={() => onViewDetails?.(o.id)}
                          className="hover:underline underline-offset-2 decoration-dotted"
                        >
                          {o.waybill}
                        </button>
                        {o.subStatus === 'SHIPPING_ONLY' ||
                        o.subStatus === 'PARTIAL' ||
                        o.subStatus === 'EXCHANGE' ? (
                          <span className="text-[10px] bg-rose-100 text-rose-700 px-1.5 py-0.5 rounded mr-1.5 font-sans font-bold">
                            {o.subStatus === 'EXCHANGE'
                              ? 'استبدال'
                              : o.subStatus === 'PARTIAL'
                                ? 'تسليم جزئي'
                                : 'شحن فقط'}
                          </span>
                        ) : null}
                      </td>
                      <td className="p-2.5 font-bold text-zinc-800">{o.companyName}</td>
                      <td className="p-2.5 font-bold">{o.customerName}</td>
                      <td className="p-2.5 text-center font-mono font-bold text-zinc-900">{o.codAmount}</td>
                      <td className="p-2.5 text-center font-mono font-bold text-zinc-900">
                        {collectedOf(o)}
                      </td>
                      <td className="p-2.5 text-center font-mono font-bold text-indigo-700">
                        {companyCommissionOf(o)}
                      </td>
                      <td className="p-2.5 text-center font-mono font-bold text-zinc-700">
                        {commissionOf(o)}
                      </td>
                      <td className="p-2.5 text-center font-mono font-bold text-emerald-800">
                        {merchantPayableOf(o) > 0 ? merchantPayableOf(o) : '-'}
                      </td>
                      <td className="p-2.5 text-center font-bold">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] ${
                            o.status === 'COLLECTED'
                              ? 'bg-sky-50 text-sky-800 border border-sky-200'
                              : o.status === 'CR'
                                ? 'bg-rose-50 text-rose-800 border border-rose-200'
                                : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                          }`}
                        >
                          {o.status === 'COLLECTED'
                            ? 'تم التوريد (COLLECTED)'
                            : o.status === 'CR'
                              ? 'مرفوض (CR)'
                              : 'مسلم (OK)'}
                        </span>
                      </td>
                      <td className="p-2.5">{o.courierName || 'غير موزع'}</td>
                      <td className="p-2.5 text-center font-mono text-zinc-500 text-[11px]">
                        {o.settledAt?.slice(0, 10) || o.deliveredAt?.slice(0, 10) || o.shippingDate || '-'}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
