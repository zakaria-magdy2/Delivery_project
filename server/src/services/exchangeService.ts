import { prisma } from '../config/database';
import { Prisma } from '@prisma/client';
import { AppError } from '../utils/errors';
import { round2 } from './finance';

/**
 * exchangeService — بند إرجاع الاستبدال (r).
 *
 * القاعدة: الأوردر الأصلي المسلَّم (OK) هو وحده موضوع التوصيل والعمولة
 * والإقفال. بند r (مثال 1234r بحرف r صغير) يتتبع بضاعة تعود للشركة فقط —
 * ليس تحصيلا ثانيا ولا عمولة ثانية ولا يدخل أي إقفال أو توريد (ليس أوردرا).
 *
 * الدلالتان منفصلتان صراحة بحقل kind (لا حقل مبلغ واحد لمعنيين):
 * - PARTIAL_REMAINDER: باقي جزء غير مسلَّم — returnAmount + cashCollected
 *   = originalAmount (مثال 700 + 300r = 1000). بلا سعر استبدال.
 * - EXCHANGE_ITEM: قيمة بضاعة أصلية تعود بعد استبدال كامل — مستقلة عن
 *   النقد (مثال: محصل 1000 + بند 1000r)، ولا تُطبَّق معادلة التقسيم.
 *   سعر الاستبدال (سعر البديل إن اختلف) اختياري مسجل لا يضاعف القيم.
 *
 * - لا يغيّر الأوردر الأصلي إطلاقا (لا حالة ولا مالية) — حدث رحلة توثيقي فقط،
 *   لذا إنشاؤه آمن حتى للأوردرات المقفلة ماليا ولا يمس أي لقطة.
 * - rBillNumber يُشتق خادميا دائما (الأصلي + 'r') — لا يقبل من العميل.
 * - الربط عبر originalOrderId (مفتاح خارجي) لا بمطابقة النصوص.
 * - سجل واحد لكل أصلي (فريد) + رفض التصادم مع بوليصة حقيقية.
 */

export type ExchangeReturnKind = 'PARTIAL_REMAINDER' | 'EXCHANGE_ITEM';

export interface ExchangeCreateInput {
  originalOrderId?: string;
  waybill?: string;
  kind: ExchangeReturnKind;
  cashCollected?: number;
  returnAmount: number;
  replacementPrice?: number;
  notes?: string;
}

const KIND_LABEL: Record<ExchangeReturnKind, string> = {
  PARTIAL_REMAINDER: 'باقي جزئي',
  EXCHANGE_ITEM: 'بند استبدال',
};

const TOLERANCE = 0.01;

function finiteNum(v: unknown, name: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    throw new AppError(`${name} يجب أن يكون رقما صالحا`, 400, 'VALIDATION_ERROR');
  }
  return v;
}

export class ExchangeService {
  private async loadOriginal(originalOrderId?: string, waybill?: string) {
    const oid = (originalOrderId || '').trim();
    const wb = (waybill || '').trim();
    if (!oid && !wb) {
      throw new AppError('حدد الأوردر الأصلي (originalOrderId أو البوليصة)', 400, 'VALIDATION_ERROR');
    }
    const order = oid
      ? await prisma.order.findUnique({ where: { id: oid } })
      : await prisma.order.findFirst({ where: { waybill: { equals: wb, mode: 'insensitive' } } });
    if (!order) {
      throw new AppError('الأوردر الأصلي غير موجود', 404, 'ORDER_NOT_FOUND');
    }
    return order;
  }

  async create(input: ExchangeCreateInput, actor?: string): Promise<Record<string, unknown>> {
    const kind = input.kind;
    if (kind !== 'PARTIAL_REMAINDER' && kind !== 'EXCHANGE_ITEM') {
      throw new AppError('نوع بند الإرجاع (kind) مطلوب: PARTIAL_REMAINDER أو EXCHANGE_ITEM', 400, 'VALIDATION_ERROR');
    }
    const order = await this.loadOriginal(input.originalOrderId, input.waybill);
    if (order.status !== 'OK') {
      throw new AppError(
        `بند الإرجاع r للمسلَّم فقط — حالة الأوردر [${order.waybill}] هي [${order.status}] وليست OK`,
        400,
        'EXCHANGE_NOT_DELIVERED'
      );
    }
    const rBillNumber = `${order.waybill}r`;
    // تصادم مع بوليصة حقيقية قائمة (أولوية السلامة على الاشتقاق)
    const collision = await prisma.order.findFirst({
      where: { waybill: { equals: rBillNumber, mode: 'insensitive' } },
      select: { id: true, waybill: true },
    });
    if (collision) {
      throw new AppError(
        `تعذّر إنشاء بند الإرجاع — توجد بوليصة حقيقية بنفس الرقم [${collision.waybill}]. راجع الدعم قبل المتابعة`,
        409,
        'R_COLLISION'
      );
    }
    const existing = await prisma.exchangeReturn.findUnique({ where: { originalOrderId: order.id } });
    if (existing) {
      throw new AppError(
        `يوجد بند إرجاع بالفعل للأوردر [${order.waybill}] برقم [${existing.rBillNumber}] وحالة [${existing.status}] — ممنوع التكرار`,
        409,
        'R_DUPLICATE'
      );
    }

    const originalAmount = finiteNum(order.codAmount, 'قيمة الأوردر الأصلية');
    // نفس قاعدة التحويل المعتمدة: المحصل الفعلي وإلا قيمة الأوردر (صفر صريح يُحفظ)
    const cashCollected = input.cashCollected !== undefined && input.cashCollected !== null
      ? finiteNum(input.cashCollected, 'المبلغ المحصل')
      : (order.collectedAmount ?? order.codAmount);
    if (!Number.isFinite(cashCollected)) {
      throw new AppError('المبلغ المحصل على الأوردر غير صالح — صححه أولا', 400, 'VALIDATION_ERROR');
    }
    const returnAmount = finiteNum(input.returnAmount, 'مبلغ الإرجاع');
    if (returnAmount <= 0) {
      throw new AppError('مبلغ الإرجاع يجب أن يكون موجبا', 400, 'VALIDATION_ERROR');
    }
    const replacementPrice = input.replacementPrice !== undefined && input.replacementPrice !== null
      ? finiteNum(input.replacementPrice, 'سعر الاستبدال')
      : null;
    if (replacementPrice !== null && replacementPrice <= 0) {
      throw new AppError('سعر الاستبدال يجب أن يكون موجبا', 400, 'VALIDATION_ERROR');
    }
    if (kind === 'PARTIAL_REMAINDER') {
      // تقسيم الأصلي إلى مسلَّم وغير مسلَّم — المعادلة هنا فقط، وبلا سعر بديل.
      if (replacementPrice !== null) {
        throw new AppError(
          'الباقي الجزئي تقسيم للأصلي (محصل + باقي = الأصلي) ولا يقبل سعر استبدال — استخدم نوع EXCHANGE_ITEM للاستبدال الكامل',
          400,
          'R_KIND_MISMATCH'
        );
      }
      const diff = round2(round2(cashCollected + returnAmount) - round2(originalAmount));
      if (Math.abs(diff) > TOLERANCE) {
        throw new AppError(
          `الباقي الجزئي لا يسوَّى مع الأصلي: المحصل (${cashCollected}) + الباقي (${returnAmount}) ≠ الأصلي (${originalAmount}) — الفرق ${diff}`,
          400,
          'R_RECONCILE'
        );
      }
    } else {
      // EXCHANGE_ITEM: قيمة بضاعة مستقلة عن النقد — بلا معادلة تقسيم.
      if (returnAmount > originalAmount + TOLERANCE) {
        throw new AppError(
          `قيمة البند (${returnAmount}) تتجاوز قيمة الأوردر الأصلية (${originalAmount})`,
          400,
          'R_RECONCILE'
        );
      }
    }

    try {
      return await prisma.$transaction(async tx => {
        const rec = await tx.exchangeReturn.create({
          data: {
            originalOrderId: order.id,
            rBillNumber,
            kind,
            originalAmount: round2(originalAmount),
            cashCollected: round2(cashCollected),
            returnAmount: round2(returnAmount),
            replacementPrice: replacementPrice !== null ? round2(replacementPrice) : undefined,
            status: 'Pending',
            createdBy: actor || undefined,
            notes: (input.notes || '').trim() || undefined,
          },
        });
        await tx.timelineEvent.create({
          data: {
            orderId: order.id,
            title: 'بند إرجاع استبدال',
            time: new Date(),
            userName: actor || undefined,
            notes: `سُجِّل [${rBillNumber}] (${KIND_LABEL[kind]}) — بضاعة تعود للشركة بقيمة ${round2(returnAmount)} (المحصل ${round2(cashCollected)} من أصل ${round2(originalAmount)}). ليس تحصيلا ثانيا ولا عمولة ثانية ولا يدخل إقفالا`,
          },
        });
        return rec as unknown as Record<string, unknown>;
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new AppError('بند إرجاع مكرر — سُجِّل بالفعل (سباق طلبات)', 409, 'R_DUPLICATE');
      }
      throw err;
    }
  }

  async resolve(id: string, to: 'Returned' | 'Cancelled', actor?: string, note?: string): Promise<Record<string, unknown>> {
    const rec = await prisma.exchangeReturn.findUnique({ where: { id } });
    if (!rec) throw new AppError('بند الإرجاع غير موجود', 404, 'EXCHANGE_NOT_FOUND');
    if (rec.status !== 'Pending') {
      throw new AppError(`بند الإرجاع بحالة [${rec.status}] — التسوية للمعلق فقط`, 400, 'INVALID_STATE');
    }
    const why = (note || '').trim();
    const updated = await prisma.$transaction(async tx => {
      const next = await tx.exchangeReturn.update({
        where: { id },
        data: to === 'Returned'
          ? { status: 'Returned', returnedAt: new Date(), returnedBy: actor || undefined }
          : { status: 'Cancelled', cancelledAt: new Date(), cancelledBy: actor || undefined },
      });
      await tx.timelineEvent.create({
        data: {
          orderId: rec.originalOrderId,
          title: to === 'Returned' ? 'اكتمال إرجاع الاستبدال' : 'إلغاء بند الإرجاع',
          time: new Date(),
          userName: actor || undefined,
          notes: `بند [${rec.rBillNumber}] → [${to === 'Returned' ? 'Returned' : 'Cancelled'}]${why ? ` — ${why}` : ''}`,
        },
      });
      return next;
    });
    return updated as unknown as Record<string, unknown>;
  }

  async get(id: string): Promise<Record<string, unknown>> {
    const rec = await prisma.exchangeReturn.findUnique({
      where: { id },
      include: { originalOrder: { select: { id: true, waybill: true, status: true, subStatus: true, companyName: true, codAmount: true, collectedAmount: true } } },
    });
    if (!rec) throw new AppError('بند الإرجاع غير موجود', 404, 'EXCHANGE_NOT_FOUND');
    return rec as unknown as Record<string, unknown>;
  }

  /**
   * بحث موحد: الرقم الأصلي أو رقم r — يعيد الأوردر وبند الإرجاع المرتبط
   * (أو null) مميَّزين صراحة، في الاتجاهين.
   */
  async lookup(bill: string): Promise<{ kind: 'ORDER' | 'EXCHANGE_RETURN'; order: Record<string, unknown>; exchangeReturn: Record<string, unknown> | null }> {
    const b = (bill || '').trim();
    if (!b) throw new AppError('أدخل رقم البوليصة', 400, 'VALIDATION_ERROR');
    const orderSelect = {
      id: true, waybill: true, status: true, subStatus: true, companyName: true,
      codAmount: true, collectedAmount: true, customerName: true, sheetNumber: true,
    };
    const order = await prisma.order.findFirst({
      where: { waybill: { equals: b, mode: 'insensitive' } },
      select: orderSelect,
    });
    if (order) {
      const ret = await prisma.exchangeReturn.findUnique({ where: { originalOrderId: order.id } });
      return {
        kind: 'ORDER',
        order: order as unknown as Record<string, unknown>,
        exchangeReturn: (ret as unknown as Record<string, unknown>) || null,
      };
    }
    const ret = await prisma.exchangeReturn.findFirst({
      where: { rBillNumber: { equals: b, mode: 'insensitive' } },
      include: { originalOrder: { select: orderSelect } },
    });
    if (!ret) throw new AppError(`لا يوجد أوردر أو بند إرجاع برقم [${b}]`, 404, 'NOT_FOUND');
    const { originalOrder, ...rest } = ret as unknown as { originalOrder: Record<string, unknown> } & Record<string, unknown>;
    return { kind: 'EXCHANGE_RETURN', order: originalOrder, exchangeReturn: rest };
  }

  async list(filter: { status?: string; take?: number }): Promise<Record<string, unknown>[]> {
    if (filter.status && !['Pending', 'Returned', 'Cancelled'].includes(filter.status)) {
      throw new AppError('حالة بند الإرجاع غير مدعومة', 400, 'VALIDATION_ERROR');
    }
    const rows = await prisma.exchangeReturn.findMany({
      where: filter.status ? { status: filter.status as 'Pending' | 'Returned' | 'Cancelled' } : {},
      include: { originalOrder: { select: { waybill: true, status: true, companyName: true } } },
      orderBy: { createdAt: 'desc' },
      take: Math.min(Math.max(filter.take || 200, 1), 1000),
    });
    return rows as unknown as Record<string, unknown>[];
  }

  async byOriginal(originalOrderId: string): Promise<Record<string, unknown> | null> {
    const rec = await prisma.exchangeReturn.findUnique({ where: { originalOrderId } });
    return (rec as unknown as Record<string, unknown>) || null;
  }
}

export const exchangeService = new ExchangeService();
