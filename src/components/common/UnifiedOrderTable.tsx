import React, { useMemo, useCallback } from 'react';
import type { OrderItem, CourierItem } from '../../types';

interface UnifiedOrderTableProps {
  orders: OrderItem[];
  couriers?: CourierItem[];
  onViewDetails?: (orderId: string) => void;
  onSelectOrder?: (orderId: string, selected: boolean) => void;
  onSelectAll?: (selected: boolean) => void;
  selectedOrderIds?: string[];
  showSelection?: boolean;
  showStatusBadge?: boolean;
  compact?: boolean;
  customColumns?: {
    key: string;
    header: string;
    render: (order: OrderItem) => React.ReactNode;
  }[];
  statusColors?: Record<string, string>;
  emptyMessage?: string;
  loading?: boolean;
  stickyHeader?: boolean;
  maxHeight?: string;
}

const DEFAULT_STATUS_COLORS: Record<string, string> = {
  BL: 'bg-zinc-100 text-zinc-700',
  OD: 'bg-amber-50 text-amber-800',
  OK: 'bg-emerald-50 text-emerald-800',
  CANCELLED: 'bg-rose-50 text-rose-800',
  CR: 'bg-orange-50 text-orange-800',
  COLLECTED: 'bg-zinc-100 text-zinc-700',
  RETURNED_TO_SENDER: 'bg-rose-50 text-rose-800',
  POSTPONED: 'bg-purple-50 text-purple-800',
};

const STATUS_LABELS: Record<string, string> = {
  BL: 'BL',
  OD: 'OD',
  OK: 'OK',
  CANCELLED: 'CANCELLED',
  CR: 'CR',
  COLLECTED: 'COLLECTED',
  RETURNED_TO_SENDER: 'مرتجع',
  POSTPONED: 'مؤجل',
};

const formatDate = (dateStr?: string) => {
  if (!dateStr) return '-';
  const d = dateStr.slice(0, 10);
  const t = dateStr.length > 11 ? dateStr.slice(11, 16) : '';
  return t ? `${d} ${t}` : d;
};

export const UnifiedOrderTable = React.memo<UnifiedOrderTableProps>(
  ({
    orders,
    couriers = [],
    onViewDetails,
    onSelectOrder,
    onSelectAll,
    selectedOrderIds = [],
    showSelection = false,
    showStatusBadge = true,
    compact = false,
    customColumns = [],
    statusColors = DEFAULT_STATUS_COLORS,
    emptyMessage = 'لا توجد أوردرات للعرض',
    loading = false,
    stickyHeader = true,
    maxHeight = '500px',
  }) => {
    const courierMap = useMemo(() => new Map(couriers.map(c => [c.id, c])), [couriers]);
    const selectedSet = useMemo(() => new Set(selectedOrderIds), [selectedOrderIds]);
    const allSelected = orders.length > 0 && orders.every(o => selectedSet.has(o.id));

    const handleToggleAll = () => {
      onSelectAll?.(!allSelected);
    };

    const handleToggle = useCallback(
      (id: string) => {
        onSelectOrder?.(id, !selectedOrderIds.includes(id));
      },
      [onSelectOrder, selectedOrderIds]
    );

    const defaultColumns = useMemo(
      () => [
        {
          key: 'selection',
          header: '',
          render: (order: OrderItem) =>
            showSelection && (
              <input
                type="checkbox"
                checked={selectedSet.has(order.id)}
                onChange={() => handleToggle(order.id)}
                className="w-4 h-4 rounded cursor-pointer accent-blue-600"
              />
            ),
        },
        {
          key: 'waybill',
          header: 'البوليصة',
          render: (order: OrderItem) => (
            <button
              onClick={() => onViewDetails?.(order.id)}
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
          header: 'العميل',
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
          render: (order: OrderItem) =>
            showStatusBadge && (
              <span
                className={`px-2 py-0.5 rounded text-[11px] font-bold ${statusColors[order.status] || 'bg-zinc-200 text-zinc-800'}`}
              >
                {STATUS_LABELS[order.status] || order.status}
              </span>
            ),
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
                <span className="text-[11px] text-zinc-600 truncate max-w-[120px] block">
                  {order.holdReason}
                </span>
              );
            }
            return <span className="text-[11px] text-zinc-400">-</span>;
          },
        },
        {
          key: 'courier',
          header: 'المندوب',
          render: (order: OrderItem) => {
            const courier = courierMap.get(order.courierId || '');
            return (
              <span className={courier ? 'font-bold text-zinc-800' : 'text-zinc-500'}>
                {courier?.name || order.courierName || 'غير موزع'}
              </span>
            );
          },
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
          render: (order: OrderItem) => {
            const last = order.timeline?.[order.timeline.length - 1];
            return <span className="text-[11px] font-mono text-zinc-500">{formatDate(last?.time)}</span>;
          },
        },
      ],
      [showSelection, selectedSet, onViewDetails, showStatusBadge, statusColors, courierMap, handleToggle]
    );

    const columns = customColumns.length > 0 ? customColumns : defaultColumns;
    const visibleColumns = columns.filter(c => c.key !== 'selection' || showSelection);

    if (loading) {
      return (
        <div className="bg-[#f8f8f6] rounded-lg border border-zinc-200 overflow-hidden">
          <div className="overflow-x-auto max-h-[500px]">
            <table className="w-full text-right text-xs">
              <thead className="bg-[#efefec] text-zinc-700 font-bold sticky top-0">
                <tr>
                  {visibleColumns.map(col => (
                    <th key={col.key} className="p-3 text-center">
                      {col.header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200">
                {[...Array(5)].map((_, i) => (
                  <tr key={i} className="animate-pulse bg-[#fbfbfa]">
                    {visibleColumns.map((_, ci) => (
                      <td key={ci} className="p-3">
                        <div className="h-4 bg-zinc-200 rounded w-3/4" />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      );
    }

    if (orders.length === 0) {
      return (
        <div className="bg-[#f8f8f6] p-8 rounded-lg border text-center text-zinc-400 text-xs font-bold">
          {emptyMessage}
        </div>
      );
    }

    return (
      <div className="bg-[#f8f8f6] rounded-lg border border-zinc-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto" style={{ maxHeight }}>
          <table className="w-full text-right text-xs">
            <thead className={`bg-[#efefec] text-zinc-700 font-bold ${stickyHeader ? 'sticky top-0' : ''}`}>
              <tr>
                {visibleColumns.map(col => (
                  <th key={col.key} className={`p-3 text-center ${col.key === 'selection' && 'w-10'}`}>
                    {col.key === 'selection' && showSelection && (
                      <input
                        type="checkbox"
                        checked={allSelected}
                        onChange={handleToggleAll}
                        className="w-4 h-4 rounded cursor-pointer accent-blue-600 mx-auto"
                      />
                    )}
                    {col.key !== 'selection' && col.header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200 font-bold">
              {orders.map(order => (
                <tr
                  key={order.id}
                  className={`transition-colors hover:bg-[#fbfbfa] ${
                    selectedSet.has(order.id) ? 'bg-blue-50/50' : ''
                  }`}
                >
                  {visibleColumns.map(col => (
                    <td
                      key={col.key}
                      className={`p-3 ${col.key === 'status' ? 'text-center' : ''} ${compact ? 'py-2' : ''}`}
                    >
                      {col.render(order)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }
);
