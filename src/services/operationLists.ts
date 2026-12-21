import type { OrderItem } from '../types';

// الحالات النهائية التي خرجت من التشغيل اليومي وتعيش في الأرشيف:
// COLLECTED (وُرّدت فلوسه للشركة) وRETURNED_TO_SENDER (أُرجع فعليا للشركة).
// محليا تُنقل هذه الحالات خارج `orders` تلقائيا، وخادميا تبقى في الجدول —
// هذا الفلتر يوحد سلوك الصفحات التشغيلية في الوضعين.
const TERMINAL_ARCHIVED: ReadonlyArray<string> = ['COLLECTED', 'RETURNED_TO_SENDER'];

export const isOperationalOrder = (o: Pick<OrderItem, 'status'>): boolean =>
  !TERMINAL_ARCHIVED.includes(o.status);

export const operationalOrders = <T extends Pick<OrderItem, 'status'>>(list: T[]): T[] =>
  list.filter(isOperationalOrder);

// صف الأوكيهات التشغيلي = OK فقط — COLLECTED ليست OK ولا تدخل قوائم التشغيل
// اليومية ولا قوائم المرتجعات (سجلها التاريخي في أرشيف المرتجعات عند إرجاعها فعليا).
export const isOkOperational = (o: Pick<OrderItem, 'status'>): boolean => o.status === 'OK';
