import React from 'react';
import type { OrderItem } from '../../types';
import { formatDisplayDateTime } from '../../utils/dateUtils';

interface OrderDetailsPageProps {
  orderId: string;
  orders: OrderItem[];
  onBack: () => void;
}

export const OrderDetailsPage: React.FC<OrderDetailsPageProps> = ({ orderId, orders, onBack }) => {
  const order = orders.find(o => o.id === orderId || o.waybill.toUpperCase() === orderId.toUpperCase());

  if (!order) {
    return (
      <div className="bg-[#f8f8f6] p-8 rounded-lg border text-center space-y-3">
        <div className="text-sm font-bold text-zinc-800">الأوردر غير موجود أو تم حذفه</div>
        <button onClick={onBack} className="px-4 py-2 bg-zinc-800 text-zinc-100 rounded-md text-xs font-bold">
          رجوع
        </button>
      </div>
    );
  }

  const timeline =
    order.timeline && order.timeline.length > 0
      ? order.timeline
      : [
          {
            title: 'استلام الشحنة بالفرع',
            time: order.shippingDate ? `${order.shippingDate} 08:00 ص` : '',
            user: 'النظام',
            notes: 'استلام وتخزين',
          },
        ];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between bg-[#f8f8f6] p-4 rounded-lg border border-zinc-200 shadow-sm">
        <button
          onClick={onBack}
          className="px-4 py-2 bg-[#efefec] hover:bg-zinc-200 text-zinc-800 rounded-lg text-xs font-bold transition-all"
        >
          ← رجوع للوراء
        </button>
        <div className="flex items-center gap-2">
          <span className="font-mono text-base font-semibold text-zinc-800 bg-zinc-100 px-3 py-1 rounded-md">
            {order.waybill}
          </span>
          <span className="bg-[#efefec] text-zinc-800 font-bold text-xs px-3 py-1 rounded-md">
            الحالة: {order.status}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
        <div className="bg-[#f8f8f6] p-5 rounded-lg border border-zinc-200 shadow-sm space-y-2">
          <strong className="block text-sm text-zinc-900 border-b border-zinc-200 pb-1">
            العميل والتوصيل
          </strong>
          <div>
            <strong>الاسم:</strong> {order.customerName}
          </div>
          <div>
            <strong>الهاتف:</strong> <span className="font-mono font-bold">{order.phone}</span>
          </div>
          <div>
            <strong>العنوان:</strong> {order.address} ({order.zone})
          </div>
          <div>
            <strong>خط السير:</strong> <span className="font-bold text-blue-800">{order.zone || '-'}</span>
          </div>
        </div>

        <div className="bg-[#f8f8f6] p-5 rounded-lg border border-zinc-200 shadow-sm space-y-2">
          <strong className="block text-sm text-zinc-900 border-b border-zinc-200 pb-1">
            الشركة والراسل
          </strong>
          <div>
            <strong>الشركة:</strong>{' '}
            <span className="font-bold text-blue-800">{order.companyName || 'غير محددة'}</span>
          </div>
          {order.merchantCode && (
            <div>
              <strong>كود التاجر الفرعي:</strong>{' '}
              <span className="font-mono font-bold text-purple-700">{order.merchantCode}</span>
            </div>
          )}
          <div>
            <strong>الراسل:</strong> {order.senderName}
          </div>
          <div>
            <strong>النوع:</strong> {order.packageType}
          </div>
          <div>
            <strong>المعاينة:</strong> {order.allowOpen ? 'مسموح الفتح' : 'ممنوع الفتح'}
          </div>
        </div>

        <div className="bg-[#f8f8f6] p-5 rounded-lg border border-zinc-200 shadow-sm space-y-2">
          <strong className="block text-sm text-zinc-900 border-b border-zinc-200 pb-1">
            الماليات والمندوب
          </strong>
          <div>
            <strong>السعر الأساسي:</strong>{' '}
            <span className="font-mono font-semibold text-zinc-900">{order.codAmount}</span>
          </div>
          <div>
            <strong>المحصّل:</strong>{' '}
            <span className="font-mono font-semibold text-zinc-900">
              {order.status === 'OK'
                ? (order.collectedAmount ?? order.codAmount)
                : order.status === 'POSTPONED'
                  ? 'لم يتم التحصيل بعد'
                  : '-'}
            </span>
          </div>
          <div>
            <strong>المندوب:</strong> {order.courierName || 'غير موزع'}
          </div>
          {order.sheetNumber && (
            <div>
              <strong>الشيت:</strong> رقم {order.sheetNumber}
            </div>
          )}
          {order.reverseWaybill && (
            <div>
              <strong>البوليصة العكسية:</strong>{' '}
              <span className="font-mono font-bold text-zinc-800 bg-zinc-100 px-1.5 py-0.5 rounded">
                {order.reverseWaybill}
              </span>
            </div>
          )}
          {order.partialDetails && (
            <div className="text-zinc-600">
              <strong>تفاصيل الإرجاع:</strong> {order.partialDetails}
            </div>
          )}
        </div>
      </div>

      <div className="bg-[#f8f8f6] p-6 rounded-lg border border-zinc-200 shadow-sm space-y-4 text-xs">
        <h3 className="text-sm font-semibold text-zinc-900 border-b pb-2">
          تاريخ الأوردر ورحلته (Audit Trail / مسار الحركات):
        </h3>

        <div className="border-r-2 border-zinc-200 pr-4 mr-2 space-y-3">
          {timeline.map((item, idx) => (
            <div key={idx} className="bg-[#fbfbfa] p-3.5 rounded-lg border border-zinc-200 space-y-1">
              <div className="flex justify-between items-center">
                <strong className="text-zinc-900 font-bold">{item.title}</strong>
                <span className="font-mono text-zinc-500 text-[11px]">
                  {formatDisplayDateTime(item.time)}
                </span>
              </div>
              <div className="text-zinc-600">
                بواسطة: <strong className="text-blue-900">{item.user}</strong>
                {item.notes && <span className="mr-2 text-zinc-500">({item.notes})</span>}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
