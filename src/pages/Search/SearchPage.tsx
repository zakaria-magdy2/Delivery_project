import React, { useState, useCallback } from 'react';
import type { OrderItem } from '../../types';
import { sanitizeInput } from '../../security/sanitizer';
import { UnifiedOrderTable } from '../../components/common/UnifiedOrderTable';

interface SearchPageProps {
  orders: OrderItem[];
  onViewDetails: (orderId: string) => void;
}

export const SearchPage: React.FC<SearchPageProps> = ({ orders, onViewDetails }) => {
  const [searchQuery, setSearchQuery] = useState<string>('');

  const lines = searchQuery
    .split('\n')
    .map(l => sanitizeInput(l).trim())
    .filter(Boolean);
  const hasQuery = lines.length > 0 && lines.some(l => l.length > 0);

  const results = hasQuery
    ? orders.filter(o => {
        const qLower = lines.map(l => l.toLowerCase());
        return qLower.some(
          q =>
            o.waybill.toLowerCase().includes(q) ||
            o.phone.includes(q) ||
            o.customerName.toLowerCase().includes(q) ||
            (o.companyName && o.companyName.toLowerCase().includes(q)) ||
            (o.merchantCode && o.merchantCode.toLowerCase().includes(q))
        );
      })
    : [];

  const handleSearchChange = useCallback((e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setSearchQuery(e.target.value);
  }, []);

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
      header: 'الشركة / الراسل',
      render: (order: OrderItem) => (
        <div>
          <div className="font-bold text-zinc-800">{order.companyName || order.senderName || '-'}</div>
          {order.merchantCode && (
            <span className="bg-zinc-100 text-zinc-600 px-1.5 py-0.5 rounded text-[10px] font-mono font-bold">
              كود: {order.merchantCode}
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'collected',
      header: 'السعر',
      render: (order: OrderItem) => {
        const amount =
          order.status === 'OK'
            ? (order.collectedAmount ??
              (order.subStatus === 'SHIPPING_ONLY' ? order.shippingFee : order.codAmount))
            : order.codAmount;
        return <span className="font-mono font-bold text-zinc-900">{amount}</span>;
      },
    },
    {
      key: 'shipping',
      header: 'الشحن',
      render: (order: OrderItem) => <span className="font-mono text-zinc-600">{order.shippingFee}</span>,
    },
    {
      key: 'status',
      header: 'الحالة',
      render: (order: OrderItem) => {
        const colors: Record<string, string> = {
          BL: 'bg-zinc-100 text-zinc-700',
          OD: 'bg-amber-50 text-amber-800',
          OK: 'bg-emerald-50 text-emerald-800',
          CANCELLED: 'bg-rose-50 text-rose-800',
          CR: 'bg-orange-50 text-orange-800',
          COLLECTED: 'bg-zinc-100 text-zinc-700',
          RETURNED_TO_SENDER: 'bg-rose-50 text-rose-800',
          POSTPONED: 'bg-purple-50 text-purple-800',
          FOLLOW: 'bg-zinc-100 text-zinc-700',
        };
        const labels: Record<string, string> = {
          BL: 'BL',
          OD: 'OD',
          OK: 'OK',
          CANCELLED: 'CANCELLED',
          CR: 'CR',
          COLLECTED: 'COLLECTED',
          RETURNED_TO_SENDER: 'مرتجع',
          POSTPONED: 'مؤجل',
          FOLLOW: 'متابعة',
        };
        return (
          <span
            className={`px-2 py-0.5 rounded text-[11px] font-bold ${colors[order.status] || 'bg-zinc-200 text-zinc-800'}`}
          >
            {labels[order.status] || order.status}
          </span>
        );
      },
    },
    {
      key: 'subStatus',
      header: 'التفاصيل',
      render: (order: OrderItem) => {
        if (order.status === 'OK' && order.subStatus === 'PARTIAL') {
          return <span className="text-[11px] text-zinc-600">تسليم جزئي</span>;
        }
        if (order.status === 'OK' && order.subStatus === 'SHIPPING_ONLY') {
          return <span className="text-[11px] text-zinc-600">دفع شحن فقط</span>;
        }
        if (order.status === 'OK' && order.subStatus === 'EXCHANGE') {
          return <span className="text-[11px] text-zinc-600">استبدال</span>;
        }
        if (order.status === 'OK' && order.subStatus === 'FULL') {
          return <span className="text-[11px] text-zinc-600">تسليم كلي</span>;
        }
        if (order.status === 'POSTPONED') {
          const parts = [];
          if (order.postponedUntil) parts.push(`مؤجل حتى ${order.postponedUntil}`);
          if (order.holdReason) parts.push(order.holdReason);
          if (parts.length > 0) {
            return <span className="text-[11px] text-zinc-600">{parts.join(' — ')}</span>;
          }
          return <span className="text-[11px] text-zinc-400">-</span>;
        }
        if (order.status === 'FOLLOW') {
          return <span className="text-[11px] text-zinc-600">{order.holdReason || 'متابعة'}</span>;
        }
        if (order.holdReason) {
          return (
            <span className="text-[11px] text-zinc-600 truncate max-w-[120px] block">{order.holdReason}</span>
          );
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
          اكتب رقم البوليصة في كل سطر — أو ابحث برقم التليفون، اسم العميل، الشركة، أو كود التاجر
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

      {searchQuery.trim() && results.length === 0 && (
        <div className="bg-[#f8f8f6] p-8 rounded-lg border text-center text-zinc-400 text-xs font-bold">
          لا توجد شحنة مطابقة للبحث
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
