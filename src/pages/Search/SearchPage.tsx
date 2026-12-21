import React, { useState, useCallback, useEffect } from 'react';
import type { OrderItem } from '../../types';
import type { ExchangeLookupResult } from '../../services/serverExchanges';
import { sanitizeInput } from '../../security/sanitizer';
import { toDateOnly } from '../../utils/dateUtils';
import { STATUS_COLORS, STATUS_LETTERS } from '../../utils/orderStatus';
import { UnifiedOrderTable } from '../../components/common/UnifiedOrderTable';

interface SearchPageProps {
  orders: OrderItem[];
  archiveOrders: OrderItem[];
  onViewDetails: (orderId: string) => void;
  onLookupBill?: (bill: string) => Promise<ExchangeLookupResult>;
}

export const SearchPage: React.FC<SearchPageProps> = ({ orders, archiveOrders, onViewDetails, onLookupBill }) => {
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [rResults, setRResults] = useState<ExchangeLookupResult[]>([]);
  const [rSearching, setRSearching] = useState(false);

  const lines = searchQuery
    .split('\n')
    .map(l => sanitizeInput(l).trim())
    .filter(Boolean);
  const hasQuery = lines.length > 0 && lines.some(l => l.length > 0);

  // بحث شامل: النشط + الأرشيف (مورَّد/مسوَّى/مرتجع/ملغي...) — إزالة التكرار بالمعرف
  const pool = hasQuery
    ? (() => {
        const seen = new Map<string, OrderItem>();
        for (const o of [...orders, ...archiveOrders]) {
          if (!seen.has(o.id)) seen.set(o.id, o);
        }
        return [...seen.values()];
      })()
    : [];

  const results = hasQuery
    ? pool.filter(o => {
        const qLower = lines.map(l => l.toLowerCase());
        return qLower.some(
          q =>
            o.waybill.toLowerCase().includes(q) ||
            o.phone.includes(q) ||
            o.customerName.toLowerCase().includes(q) ||
            (o.companyName && o.companyName.toLowerCase().includes(q)) ||
            (o.senderName && o.senderName.toLowerCase().includes(q)) ||
            (o.merchantCode && o.merchantCode.toLowerCase().includes(q)) ||
            (o.notes && o.notes.toLowerCase().includes(q))
        );
      })
    : [];

  const handleSearchChange = useCallback((e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setSearchQuery(e.target.value);
  }, []);

  // بنود الإرجاع (r): أي سطر بلا مطابقة محلية يُجرَّب على السيرفر بالرقم الأصلي
  // أو رقم r — النتيجتان مميزتان صراحة (أوردر مسلَّم ← بند إرجاعه، أو بند ← أصله).
  const matchedWaybills = new Set(results.map(o => o.waybill.toLowerCase()));
  const unmatched = lines.filter(l => l.length > 0 && ![...matchedWaybills].some(w => w.includes(l.toLowerCase())));
  useEffect(() => {
    if (!onLookupBill || unmatched.length === 0) {
      setRResults([]);
      return;
    }
    let cancelled = false;
    setRSearching(true);
    void (async () => {
      const out: ExchangeLookupResult[] = [];
      for (const bill of unmatched.slice(0, 20)) {
        try {
          const r = await onLookupBill(bill);
          if (!cancelled) out.push(r);
        } catch {
          // لا نتيجة لذلك السطر — يُتجاهل بصمت (البحث المحلي هو الأساس)
        }
      }
      if (!cancelled) {
        setRResults(out);
        setRSearching(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery, orders, archiveOrders]);

  const formatDate = (dateStr?: string) => {
    if (!dateStr) return '-';
    const d = dateStr.slice(0, 10);
    const t = dateStr.length > 11 ? dateStr.slice(11, 16) : '';
    return t ? `${d} ${t}` : d;
  };

  const getLastStatusDate = (order: OrderItem) => {
    if (!order.timeline || order.timeline.length === 0) return undefined;
    const last = order.timeline[order.timeline.length - 1];
    return last?.time || undefined;
  };

  const customColumns = [
    {
      key: 'waybill',
      header: 'البوليصة',
      render: (order: OrderItem) => (
        <button
          onClick={() => onViewDetails(order.id)}
          className="font-mono font-semibold text-zinc-800 hover:text-zinc-600 underline underline-offset-2 decoration-dotted cursor-pointer"
        >
          {order.waybill}
        </button>
      ),
    },
    {
      key: 'sheet',
      header: 'الشيت',
      render: (order: OrderItem) => (
        <span className="font-mono text-zinc-600">{order.sheetNumber || '-'}</span>
      ),
    },
    {
      key: 'customer',
      header: 'العميل / الهاتف',
      render: (order: OrderItem) => (
        <div>
          <div className="font-bold text-zinc-800">{order.customerName}</div>
          <div className="font-mono text-[11px] text-zinc-400">{order.phone}</div>
        </div>
      ),
    },
    {
      key: 'address',
      header: 'العنوان / المنطقة',
      render: (order: OrderItem) => (
        <div className="text-zinc-600 truncate max-w-xs">
          {order.address} ({order.zone})
        </div>
      ),
    },
    {
      key: 'company',
      header: 'الشركة',
      render: (order: OrderItem) => (
        <div>
          <div className="font-bold text-zinc-800">{order.companyName || '-'}</div>
          {order.merchantCode && (
            <span className="bg-zinc-100 text-zinc-600 px-1.5 py-0.5 rounded text-[10px] font-mono font-bold">
              كود: {order.merchantCode}
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'sender',
      header: 'الراسل',
      render: (order: OrderItem) => (
        <span className="font-bold text-zinc-700">{order.senderName || '-'}</span>
      ),
    },
    {
      key: 'collected',
      header: 'السعر',
      render: (order: OrderItem) => {
        const amount = order.status === 'OK' ? (order.collectedAmount ?? order.codAmount) : order.codAmount;
        return <span className="font-mono font-bold text-zinc-900">{amount}</span>;
      },
    },
    {
      key: 'status',
      header: 'الحالة',
      render: (order: OrderItem) => {
        const colors: Record<string, string> = STATUS_COLORS;
        const labels: Record<string, string> = STATUS_LETTERS;
        return (
          <div className="space-y-1">
            <span
              className={`px-2 py-0.5 rounded text-[11px] font-bold ${colors[order.status] || 'bg-zinc-200 text-zinc-800'}`}
            >
              {labels[order.status] || order.status}
            </span>
            {(order.supplyId || order.settlementId) && (
              <span className="block px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 w-fit">
                {order.supplyId ? 'مورَّدة' : 'متقفلة'}
              </span>
            )}
            {order.previousStatus && (
              <span className="block text-[10px] text-zinc-400 font-bold">سابقا: {order.previousStatus}</span>
            )}
          </div>
        );
      },
    },
    {
      key: 'subStatus',
      header: 'التفاصيل',
      render: (order: OrderItem) => {
        const parts: string[] = [];
        if (order.status === 'OK' && order.subStatus === 'PARTIAL') parts.push('تسليم جزئي');
        else if (order.status === 'OK' && order.subStatus === 'SHIPPING_ONLY') parts.push('دفع شحن فقط');
        else if (order.status === 'OK' && order.subStatus === 'EXCHANGE') parts.push('استبدال');
        else if (order.status === 'OK' && order.subStatus === 'FULL') parts.push('تسليم كلي');
        else if (order.status === 'POSTPONED') {
          const postDate = toDateOnly(order.postponedUntil);
          if (postDate) parts.push(`مؤجل لـ ${postDate}`);
          if (order.holdReason) parts.push(order.holdReason);
        } else if (order.status === 'FOLLOW') {
          parts.push(order.holdReason || 'متابعة');
        } else if (order.holdReason) {
          parts.push(order.holdReason);
        }
        if (order.notes && !parts.includes(order.notes)) parts.push(order.notes);
        if (parts.length > 0) {
          return <span className="text-[11px] text-zinc-600 max-w-[200px] block truncate">{parts.join(' | ')}</span>;
        }
        return <span className="text-[11px] text-zinc-400">-</span>;
      },
    },
    {
      key: 'courier',
      header: 'المندوب',
      render: (order: OrderItem) => (
        <span className={order.courierName ? 'font-bold text-zinc-800' : 'text-zinc-500'}>
          {order.courierName || 'غير موزع'}
        </span>
      ),
    },
    {
      key: 'pickupDate',
      header: 'تاريخ البيك أب',
      render: (order: OrderItem) => (
        <span className="text-[11px] font-mono text-zinc-500">{formatDate(order.addedAt)}</span>
      ),
    },
    {
      key: 'lastStatusDate',
      header: 'تاريخ آخر حالة',
      render: (order: OrderItem) => (
        <span className="text-[11px] font-mono text-zinc-500">{formatDate(getLastStatusDate(order))}</span>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-zinc-900">البحث</h2>
        <p className="text-xs text-zinc-500 mt-0.5">
          اكتب رقم البوليصة في كل سطر — أو ابحث برقم التليفون، اسم العميل، الشركة، الراسل، أو كود التاجر.
          يشمل النشط والأرشيف (مورَّد/مسوَّى/مرتجع).
        </p>
      </div>

      <div className="bg-[#f8f8f6] p-5 rounded-lg border border-zinc-200 shadow-sm">
        <textarea
          autoFocus
          rows={3}
          value={searchQuery}
          onChange={handleSearchChange}
          placeholder={
            'ابحث عن بوليصة واحدة أو أكثر — كل بوليصة في سطر منفصل\n\nمثال:\n123456789\n987654321\n111222333'
          }
          className="w-full bg-[#fbfbfa] border border-zinc-300 text-zinc-900 px-5 py-3.5 rounded-lg text-sm font-bold focus:outline-none focus:ring-2 focus:ring-zinc-400 resize-none leading-relaxed"
        />
        <div className="text-[11px] text-zinc-400 mt-1.5 font-bold">
          {lines.filter(l => l.length > 0).length > 0 && (
            <>عدد الأرقام المُدخلة: {lines.filter(l => l.length > 0).length}</>
          )}
        </div>
      </div>

      {searchQuery.trim() && results.length === 0 && rResults.length === 0 && (
        <div className="bg-[#f8f8f6] p-8 rounded-lg border text-center text-zinc-400 text-xs font-bold">
          لا توجد شحنة مطابقة للبحث{rSearching ? ' (جاري البحث عن بنود إرجاع...)' : ''}
        </div>
      )}

      {rResults.length > 0 && (
        <div className="space-y-3">
          <div className="text-xs font-bold text-zinc-700">بنود إرجاع الاستبدال (r) — بضاعة للشركة، ليست تحصيلا ثانيا:</div>
          {rResults.map(r => {
            const o = r.order as Record<string, unknown>;
            const x = r.exchangeReturn;
            const oid = String(o.id || '');
            return (
              <div key={x ? String(x.id) : oid} className="bg-amber-50/60 p-4 rounded-lg border-2 border-amber-300 text-xs font-bold flex flex-wrap items-center gap-x-5 gap-y-1">
                {r.kind === 'EXCHANGE_RETURN' ? (
                  <>
                    <span className="font-mono text-base text-amber-900">{x ? String(x.rBillNumber) : ''} <span className="text-[10px] bg-amber-200 px-2 py-0.5 rounded">بند إرجاع r ({x && x.kind === 'EXCHANGE_ITEM' ? 'استبدال' : 'باقي جزئي'})</span></span>
                    <button type="button" onClick={() => oid && onViewDetails(oid)} className="text-blue-700 underline underline-offset-2">الأصلي: {String(o.waybill || '')} [{String(o.status || '')}]</button>
                    {x && (
                      <>
                        <span className="text-zinc-700">المتبقي إرجاعه: {String(x.status) === 'Pending' ? `${Number(x.returnAmount) || 0} ج.م` : String(x.status) === 'Returned' ? 'مكتمل (0)' : 'ملغي'}</span>
                        <span className="text-zinc-500">الحالة: {String(x.status)}</span>
                      </>
                    )}
                  </>
                ) : (
                  <>
                    <button type="button" onClick={() => oid && onViewDetails(oid)} className="font-mono text-zinc-900 underline underline-offset-2 decoration-dotted">{String(o.waybill || '')} <span className="text-[10px] bg-zinc-200 px-2 py-0.5 rounded">أوردر مسلَّم</span></button>
                    {x && <span className="font-mono text-amber-900">← له بند إرجاع {String(x.rBillNumber)} ({x.kind === 'EXCHANGE_ITEM' ? 'استبدال' : 'باقي جزئي'}) [{String(x.status)}]</span>}
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}

      {!searchQuery.trim() && (
        <div className="bg-[#f8f8f6] p-8 rounded-lg border text-center text-zinc-400 text-xs font-bold">
          اكتب في مربع البحث أعلاه لعرض الأوردرات المطابقة
        </div>
      )}

      {searchQuery.trim() && results.length > 0 && (
        <UnifiedOrderTable
          orders={results}
          onViewDetails={onViewDetails}
          customColumns={customColumns}
          showSelection={false}
          emptyMessage="لا توجد نتائج"
          maxHeight="600px"
        />
      )}
    </div>
  );
};

export default SearchPage;
