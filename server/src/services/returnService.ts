import { prisma } from '../config/database';
import { Prisma } from '@prisma/client';

// أسباب الإرجاع المنظمة — لا يعتمد على نصوص حرة في المنطق
export const RETURN_REASONS = [
  'FOLLOW_OVER_3_DAYS',
  'SHIPPING_ONLY',
  'PARTIAL',
  'EXCHANGE',
  'CR',
  'CANCEL_SHIPMENT',
] as const;

export type ReturnReason = (typeof RETURN_REASONS)[number];
export type ReturnStatus = 'Pending' | 'Returned' | 'Cancelled';

const FOLLOW_OVERDUE_MS = 3 * 24 * 60 * 60 * 1000;

type OrderWithTimeline = Prisma.OrderGetPayload<{ include: { timeline: true } }>;

// بداية فترة المتابعة الحالية = أحدث حدث دخول فعلي إلى FOLLOW.
// عناوين الدخول المعتمدة فقط:
// - «تحديث الحالة إلى FOLLOW» (حدث تغير الحالة في السيرفر)
// - «متابعة (FOLLOW)» (إجراء المتابعة في الواجهة)
// - «تحديث من شيت X (FOLLOW)» (التحديث الجماعي من الشيت)
// أي ملاحظة يدوية أخرى تبدأ بـ«متابعة» لا تعيد ضبط المؤقت.
// لا تحسب من الإنشاء أو الشيت أو التعيين إطلاقا.
export function isFollowEntryTitle(title: string): boolean {
  const t = (title || '').trim();
  if (!t.includes('FOLLOW')) return false;
  if (t === 'متابعة (FOLLOW)') return true;
  if (t.includes('تحديث الحالة إلى FOLLOW')) return true;
  if (/تحديث من شيت .+\(FOLLOW\)/.test(t)) return true;
  return false;
}

export function getFollowStart(order: {
  timeline?: Array<{ title: string; time: Date | string }> | null;
}): Date | null {
  const events = order.timeline || [];
  let latest: Date | null = null;
  for (const e of events) {
    if (!isFollowEntryTitle(e.title || '')) continue;
    const t = e.time instanceof Date ? e.time : new Date(e.time);
    if (isNaN(t.getTime())) continue;
    if (!latest || t > latest) latest = t;
  }
  return latest;
}

export function isFollowOverdue(
  order: { status: string; timeline?: Array<{ title: string; time: Date | string }> | null },
  now: Date = new Date()
): boolean {
  if (order.status !== 'FOLLOW') return false;
  const start = getFollowStart(order);
  if (!start) return false;
  return now.getTime() - start.getTime() > FOLLOW_OVERDUE_MS;
}

// الأسباب المنطبقة على الأوردر — فارغة تعني غير مؤهل.
// CR المتقفل ماليا (COLLECTED بأصل CR) يبقى قابلا للإرجاع الفيزيائي —
// التنفيذ لا يمس التسوية المغلقة (لا عكس تلقائي).
export function applicableReturnReasons(order: {
  status: string;
  subStatus: string | null;
  previousStatus?: string | null;
  timeline?: Array<{ title: string; time: Date | string }> | null;
}): ReturnReason[] {
  if (order.status === 'CR') return ['CR'];
  if (order.status === 'CANCELLED') return ['CANCEL_SHIPMENT'];
  if (order.status === 'COLLECTED' && order.previousStatus === 'CR') return ['CR'];
  if (order.status === 'OK' || order.status === 'COLLECTED') {
    if (order.subStatus === 'PARTIAL') return ['PARTIAL'];
    if (order.subStatus === 'SHIPPING_ONLY') return ['SHIPPING_ONLY'];
    if (order.subStatus === 'EXCHANGE') return ['EXCHANGE'];
    return [];
  }
  if (order.status === 'FOLLOW' && isFollowOverdue(order)) return ['FOLLOW_OVER_3_DAYS'];
  return [];
}

export class ReturnService {
  async eligible(filter: { companyId?: string; sheetNumber?: string }): Promise<
    Array<{
      order: OrderRowLight;
      reasons: ReturnReason[];
      followOverdue: boolean;
      hasActiveReturn: boolean;
    }>
  > {
    const where: Prisma.OrderWhereInput = {
      status: { in: ['CR', 'CANCELLED', 'OK', 'COLLECTED', 'FOLLOW'] },
    };
    if (filter.companyId) where.companyId = filter.companyId;
    if (filter.sheetNumber) where.sheetNumber = filter.sheetNumber;

    const orders = await prisma.order.findMany({
      where,
      orderBy: { shippingDate: 'asc' },
      include: { timeline: { orderBy: { time: 'desc' } } },
    });

    const ids = orders.map(o => o.id);
    const activeMap = new Map<string, boolean>();
    if (ids.length > 0) {
      const actives = await prisma.returnTransaction.findMany({
        where: { orderId: { in: ids }, status: 'Pending' },
        select: { orderId: true },
      });
      for (const a of actives) activeMap.set(a.orderId, true);
    }

    const out: Array<{
      order: OrderRowLight;
      reasons: ReturnReason[];
      followOverdue: boolean;
      hasActiveReturn: boolean;
    }> = [];
    for (const o of orders) {
      // OK بدون نوع مرتجع جزئي غير مؤهل — فقط أنواع الإرجاع الجزئي
      const reasons = applicableReturnReasons(o);
      if (reasons.length === 0) continue;
      // المستبعد الوحيد هنا: لا شيء — حتى المتقفل ماليا يمكن إرجاعه فيزيائيا
      // (التسوية المالية لا تتأثر — قاعدة عدم العكس التلقائي)
      out.push({
        order: {
          id: o.id,
          waybill: o.waybill,
          customerName: o.customerName,
          phone: o.phone,
          companyId: o.companyId,
          companyName: o.companyName,
          courierName: o.courierName,
          sheetNumber: o.sheetNumber,
          status: o.status,
          subStatus: o.subStatus,
          codAmount: o.codAmount,
          collectedAmount: o.collectedAmount,
        },
        reasons,
        followOverdue: o.status === 'FOLLOW' && isFollowOverdue(o),
        hasActiveReturn: activeMap.get(o.id) || false,
      });
    }
    return out;
  }

  async create(
    orderIds: string[],
    input: { reason: ReturnReason; notes?: string; by?: string }
  ): Promise<Record<string, unknown>[]> {
    if (!orderIds || orderIds.length === 0) {
      throw new Error('حدد أوردرا واحدا على الأقل للإرجاع');
    }
    if (!RETURN_REASONS.includes(input.reason)) {
      throw new Error('سبب الإرجاع غير صالح');
    }

    const created: Record<string, unknown>[] = [];
    await prisma.$transaction(async tx => {
      for (const orderId of orderIds) {
        const order = await tx.order.findUnique({
          where: { id: orderId },
          include: { timeline: { orderBy: { time: 'desc' } } },
        });
        if (!order) {
          throw new Error('الأوردر غير موجود');
        }
        const allowed = applicableReturnReasons(order);
        if (!allowed.includes(input.reason)) {
          throw new Error(
            `البوليصة [${order.waybill}] غير مؤهلة للإرجاع بهذا السبب في حالتها الحالية`
          );
        }
        const active = await tx.returnTransaction.findFirst({
          where: { orderId, status: 'Pending' },
        });
        if (active) {
          throw new Error(`البوليصة [${order.waybill}] لها معاملة إرجاع نشطة بالفعل`);
        }

        const rec = await tx.returnTransaction.create({
          data: {
            orderId: order.id,
            companyId: order.companyId,
            companyName: order.companyName,
            sheetNumber: order.sheetNumber,
            courierId: order.courierId,
            courierName: order.courierName,
            reason: input.reason,
            status: 'Pending',
            notes: input.notes || undefined,
            createdBy: input.by || undefined,
          },
        });
        await tx.timelineEvent.create({
          data: {
            orderId: order.id,
            title: 'إنشاء معاملة إرجاع',
            time: new Date(),
            userName: input.by || undefined,
            notes: `سبب الإرجاع: ${input.reason}${input.notes ? ` — ${input.notes}` : ''}`,
          },
        });
        created.push({ ...rec });
      }
    });
    return created;
  }

  async complete(id: string, by?: string): Promise<Record<string, unknown>> {
    return prisma.$transaction(async tx => {
      const rec = await tx.returnTransaction.findUnique({ where: { id } });
      if (!rec) {
        throw new Error('معاملة الإرجاع غير موجودة');
      }
      if (rec.status !== 'Pending') {
        throw new Error('هذه المعاملة ليست نشطة ولا يمكن تنفيذها');
      }
      const order = await tx.order.findUnique({ where: { id: rec.orderId } });
      if (!order) {
        throw new Error('الأوردر الأصلي غير موجود');
      }

      await tx.order.update({
        where: { id: order.id },
        data: {
          previousStatus: order.status,
          status: 'RETURNED_TO_SENDER',
          returnedAt: new Date(),
          returnedDate: new Date(),
          returnedBy: by || undefined,
        },
      });
      await tx.timelineEvent.create({
        data: {
          orderId: order.id,
          title: 'إرجاع الشحنة للشركة الراسلة',
          time: new Date(),
          userName: by || undefined,
          notes: `تم تنفيذ الإرجاع — السبب: ${rec.reason}`,
        },
      });
      return tx.returnTransaction.update({
        where: { id },
        data: { status: 'Returned', returnedAt: new Date(), returnedBy: by || undefined },
      });
    });
  }

  async cancel(id: string, by?: string): Promise<Record<string, unknown>> {
    return prisma.$transaction(async tx => {
      const rec = await tx.returnTransaction.findUnique({ where: { id } });
      if (!rec) {
        throw new Error('معاملة الإرجاع غير موجودة');
      }
      if (rec.status !== 'Pending') {
        throw new Error('لا يمكن إلغاء معاملة غير نشطة');
      }
      await tx.timelineEvent.create({
        data: {
          orderId: rec.orderId,
          title: 'إلغاء معاملة الإرجاع',
          time: new Date(),
          userName: by || undefined,
          notes: 'ألغيت المعاملة وبقيت في السجل — يمكن إنشاء معاملة جديدة لاحقا',
        },
      });
      return tx.returnTransaction.update({
        where: { id },
        data: { status: 'Cancelled', cancelledAt: new Date(), cancelledBy: by || undefined },
      });
    });
  }

  async list(filter: {
    status?: string;
    companyId?: string;
    orderId?: string;
  }): Promise<Record<string, unknown>[]> {
    const rows = await prisma.returnTransaction.findMany({
      where: {
        // reason/status أعمدة enum على مستوى القاعدة — القيم القادمة من الاستعلام تُمرر كما هي
        // وPostgres يرفض أي قيمة خارج المجموعة المسموحة
        ...(filter.status ? { status: filter.status as ReturnStatus } : {}),
        ...(filter.companyId ? { companyId: filter.companyId } : {}),
        ...(filter.orderId ? { orderId: filter.orderId } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return rows as unknown as Record<string, unknown>[];
  }
}

interface OrderRowLight {
  id: string;
  waybill: string;
  customerName: string;
  phone: string;
  companyId: string | null;
  companyName: string;
  courierName: string | null;
  sheetNumber: string | null;
  status: string;
  subStatus: string | null;
  codAmount: number;
  collectedAmount: number | null;
}

export const returnService = new ReturnService();
