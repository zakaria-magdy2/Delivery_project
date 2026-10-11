import { prisma } from '../config/database';
import { Prisma, OrderStatus } from '@prisma/client';
import { logger } from '../config/logger';
import { ValidationError, AppError } from '../utils/errors';

// الحقول المالية والتعريفية المحمية بعد التقفيل — لا يجوز تعديلها لأوردر يحمل settlementId.
// المسموح فقط: بيانات وصفية غير مؤثرة ماليا (notes, description, ...).
const SETTLED_PROTECTED_FIELDS = new Set([
  'status',
  'subStatus',
  'collectedAmount',
  'codAmount',
  'courierId',
  'courierName',
  'sheetNumber',
  'companyId',
  'companyName',
  'companyCommission',
  'courierCommission',
  'shippingDate',
  'deliveredAt',
  'returnedAt',
  'returnedDate',
  'returnedBy',
  'previousStatus',
  'settlementId',
  'partialDetails',
]);

// COLLECTED لا تُكتب إلا عبر مسار التقفيل المالي — أي كتابة مباشرة مرفوضة دائما
function assertNoDirectCollected(data: Record<string, unknown>): void {
  const status = (data as { status?: unknown }).status;
  const statusValue =
    status !== null && typeof status === 'object' && 'set' in (status as Record<string, unknown>)
      ? (status as Record<string, unknown>).set
      : status;
  if (statusValue === 'COLLECTED') {
    throw new ValidationError('لا يمكن تعيين حالة COLLECTED يدويا — التوريد يتم فقط عبر تقفيل حساب الشركة');
  }
}

function assertSettledEditable(data: Record<string, unknown>, waybill: string): void {
  const blocked = Object.keys(data).filter(k => SETTLED_PROTECTED_FIELDS.has(k));
  if (blocked.length > 0) {
    throw new ValidationError(
      `لا يمكن تعديل بوليصة [${waybill}] بعد تقفيل حسابها — الحقول المحمية: ${blocked.join('، ')}`
    );
  }
}

const scalarOf = (v: unknown): string | number | undefined => {
  if (v === undefined || v === null) return undefined;
  if (typeof v === 'object') {
    const obj = v as Record<string, unknown>;
    if ('set' in obj) {
      const s = obj.set;
      return s === undefined || s === null ? undefined : (s as string | number);
    }
    return undefined;
  }
  return v as string | number;
};

/** النتائج المالية التي تتطلب مندوبا مسؤولا مسجلا (OK بكل أنواعه + CR). */
const COURIER_REQUIRED_STATUSES = new Set(['OK', 'CR']);

/**
 * لقطة المسلِّم الفعلي: عند التحول إلى نتيجة مالية (OK/CR) يُسجل المندوب الحالي
 * في deliveredBy* ولا يتحرك مع أي إعادة تعيين لاحقة قبل التقفيل.
 * يرمي عند غياب المندوب — العمولة لا تُسند لمجهول أبدا.
 */
function applyDeliveredBySnapshot(
  data: Record<string, unknown>,
  existing: { courierId: string | null; courierName: string | null } | null,
  waybill: string
): void {
  const newStatus = scalarOf(data.status);
  if (newStatus === undefined || !COURIER_REQUIRED_STATUSES.has(String(newStatus))) return;
  const courierId = (scalarOf(data.courierId) as string | undefined) ?? existing?.courierId ?? null;
  const courierName =
    (scalarOf(data.courierName) as string | undefined) ?? existing?.courierName ?? null;
  if (!courierId && !courierName) {
    throw new ValidationError(
      `بوليصة [${waybill}] لا يمكن تحويلها إلى [${newStatus}] بدون مندوب مسؤول مسجل — حدد المندوب أولا`
    );
  }
  data.deliveredByCourierId = courierId;
  data.deliveredByCourierName = courierName;
}

export interface OrderFilters {
  query?: string;
  status?: string;
  companyId?: string;
  courierId?: string;
  sheetNumber?: string;
  zone?: string;
  dateFrom?: string;
  dateTo?: string;
  dateField?: 'shippingDate' | 'addedAt' | 'deliveredAt' | 'returnedAt';
}

export interface PaginationParams {
  page: number;
  limit: number;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
}

export interface PaginatedResult<T> {
  data: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

const ALLOWED_SORT_FIELDS = [
  'shippingDate', 'addedAt', 'deliveredAt', 'returnedAt',
  'createdAt', 'updatedAt', 'status', 'waybill',
  'customerName', 'companyName', 'codAmount',
];

export class OrderService {
  private buildWhere(filters: OrderFilters): Prisma.OrderWhereInput {
    const where: Prisma.OrderWhereInput = {};

    if (filters.query) {
      const q = filters.query;
      where.OR = [
        { waybill: { contains: q, mode: 'insensitive' } },
        { customerName: { contains: q, mode: 'insensitive' } },
        { phone: { contains: q } },
        { companyName: { contains: q, mode: 'insensitive' } },
        { merchantCode: { contains: q, mode: 'insensitive' } },
        { senderName: { contains: q, mode: 'insensitive' } },
        { description: { contains: q, mode: 'insensitive' } },
        { notes: { contains: q, mode: 'insensitive' } },
      ];
    }

    if (filters.status && filters.status !== 'ALL') {
      where.status = filters.status as OrderStatus;
    }

    if (filters.companyId) {
      where.companyId = filters.companyId;
    }

    if (filters.courierId) {
      where.courierId = filters.courierId;
    }

    if (filters.sheetNumber) {
      where.sheetNumber = filters.sheetNumber;
    }

    if (filters.zone) {
      where.zone = filters.zone;
    }

    if (filters.dateFrom || filters.dateTo) {
      const dateField = (filters.dateField || 'shippingDate') as keyof Prisma.OrderWhereInput;
      const dateFilter: Prisma.DateTimeFilter = {};
      if (filters.dateFrom) dateFilter.gte = new Date(filters.dateFrom);
      if (filters.dateTo) dateFilter.lte = new Date(filters.dateTo);
      (where as Record<string, unknown>)[dateField] = dateFilter;
    }

    return where;
  }

  async findMany(filters: OrderFilters, pagination: PaginationParams): Promise<PaginatedResult<unknown>> {
    const where = this.buildWhere(filters);
    const { page, limit, sortBy = 'shippingDate', sortOrder = 'desc' } = pagination;

    // Validate sort field to prevent injection
    const safeSortBy = ALLOWED_SORT_FIELDS.includes(sortBy) ? sortBy : 'shippingDate';

    const [data, total] = await Promise.all([
      prisma.order.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { [safeSortBy]: sortOrder },
        include: {
          company: { select: { id: true, name: true, code: true, commission: true } },
          courier: { select: { id: true, name: true, phone: true, zone: true, commission: true } },
          timeline: { orderBy: { time: 'desc' } },
        },
      }),
      prisma.order.count({ where }),
    ]);

    return {
      data,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async findById(id: string) {
    return prisma.order.findUnique({
      where: { id },
      include: {
        company: true,
        courier: true,
        timeline: { orderBy: { time: 'desc' } },
      },
    });
  }

  async findByWaybill(waybill: string) {
    return prisma.order.findUnique({
      where: { waybill },
      include: {
        company: true,
        courier: true,
        timeline: { orderBy: { time: 'desc' } },
      },
    });
  }

  async create(data: Prisma.OrderUncheckedCreateInput) {
    const orderData = { ...data };
    if (orderData.companyId) {
      const companyExists = await prisma.company.findUnique({ where: { id: orderData.companyId } });
      if (!companyExists) {
        if (orderData.companyName) {
          const byName = await prisma.company.findFirst({ where: { name: orderData.companyName } });
          if (byName) {
            orderData.companyId = byName.id;
          } else {
            const newComp = await prisma.company.create({
              data: { name: orderData.companyName, commission: Number(orderData.companyCommission) || 0 },
            }).catch(() => null);
            orderData.companyId = newComp?.id || undefined;
          }
        } else {
          orderData.companyId = undefined;
        }
      }
    }
    return prisma.order.create({
      data: orderData,
      include: {
        company: true,
        courier: true,
      },
    });
  }

  async bulkUpsert(orders: Prisma.OrderUncheckedCreateInput[]) {
    const results = { created: 0, updated: 0, errors: [] as string[], createdOrders: [] as Awaited<ReturnType<typeof prisma.order.create>>[] };

    // Fetch existing companies, couriers, and sheets once
    const [allCompanies, allCouriers, allSheets] = await Promise.all([
      prisma.company.findMany(),
      prisma.courier.findMany(),
      prisma.sheet.findMany(),
    ]);

    const companyById = new Map(allCompanies.map(c => [c.id, c]));
    const companyByName = new Map(allCompanies.map(c => [c.name.trim().toLowerCase(), c]));
    const courierById = new Map(allCouriers.map(c => [c.id, c]));
    const sheetByNum = new Map(allSheets.map(s => [s.sheetNumber, s]));

    for (const rawOrder of orders) {
      const orderData = { ...rawOrder };
      try {
        const waybill = orderData.waybill?.trim();
        if (!waybill) {
          results.errors.push(`بيانات غير مكتملة - رقم بوليصة مفقود`);
          continue;
        }
        orderData.waybill = waybill;

        // Resolve or auto-create company to ensure foreign key integrity
        if (orderData.companyId && companyById.has(orderData.companyId)) {
          // valid ID
        } else if (orderData.companyName && companyByName.has(orderData.companyName.trim().toLowerCase())) {
          orderData.companyId = companyByName.get(orderData.companyName.trim().toLowerCase())!.id;
        } else if (orderData.companyName && orderData.companyName.trim()) {
          try {
            const newComp = await prisma.company.create({
              data: {
                name: orderData.companyName.trim(),
                commission: Number(orderData.companyCommission) || 0,
              },
            });
            companyById.set(newComp.id, newComp);
            companyByName.set(newComp.name.trim().toLowerCase(), newComp);
            orderData.companyId = newComp.id;
          } catch {
            const existingComp = await prisma.company.findFirst({
              where: { name: orderData.companyName.trim() },
            });
            if (existingComp) {
              orderData.companyId = existingComp.id;
              companyById.set(existingComp.id, existingComp);
            } else {
              orderData.companyId = undefined;
            }
          }
        } else {
          orderData.companyId = undefined;
        }

        // Validate courierId
        if (orderData.courierId && !courierById.has(orderData.courierId)) {
          orderData.courierId = undefined;
        }

        // Validate sheetNumber
        if (orderData.sheetNumber && !sheetByNum.has(orderData.sheetNumber)) {
          orderData.sheetNumber = undefined;
        }

        // COLLECTED لا تُكتب إلا عبر التقفيل المالي — تُجرد من أي استيراد
        if ((orderData as Record<string, unknown>).status === 'COLLECTED') {
          delete (orderData as Record<string, unknown>).status;
        }

        // Upsert order individually to prevent transaction abort cascades
        const existing = await prisma.order.findUnique({
          where: { waybill },
        });

        if (existing) {
          // الأوردر المتقفل حسابه محمي من الاستيراد — يُتخطى مع تسجيل سبب واضح
          if (existing.settlementId) {
            results.errors.push(`تم تخطي ${waybill} — متقفل حسابها ولا تقبل التعديل بالاستيراد`);
            continue;
          }
          try {
            applyDeliveredBySnapshot(
              orderData as Record<string, unknown>,
              { courierId: existing.courierId, courierName: existing.courierName },
              waybill
            );
          } catch (e) {
            results.errors.push(e instanceof Error ? e.message : `فشل في ${waybill}`);
            continue;
          }
          const updated = await prisma.order.update({
            where: { waybill },
            data: orderData,
          });
          results.updated++;
          results.createdOrders.push(updated);
        } else {
          // نتيجة مالية عند الإنشاء تتطلب مندوبا مسؤولا — وإلا يُتخطى بخطأ واضح
          try {
            applyDeliveredBySnapshot(orderData as Record<string, unknown>, null, waybill);
          } catch (e) {
            results.errors.push(e instanceof Error ? e.message : `فشل في ${waybill}`);
            continue;
          }
          const created = await prisma.order.create({
            data: {
              ...orderData,
              timeline: {
                create: {
                  title: 'استلام الشحنة بالفرع',
                  time: new Date(),
                  notes: 'تم استلام الشحنة وإضافتها للنظام',
                },
              },
            },
          });
          results.created++;
          results.createdOrders.push(created);
        }
      } catch (error) {
        logger.error(`Bulk upsert error for ${orderData.waybill}:`, error);
        results.errors.push(`فشل في ${orderData.waybill}: ${error instanceof Error ? error.message : 'خطأ غير معروف'}`);
      }
    }

    return results;
  }

  // وصف التغيير لحدث الرحلة — يقارن القديم بالجديد
  private describeOrderChange(
    existing: { status: string; subStatus: string | null; collectedAmount: number | null } | null,
    data: Prisma.OrderUpdateInput
  ): { title: string; notes?: string } | null {
    const parts: string[] = [];
    const getScalar = (v: unknown): string | undefined => {
      if (v === undefined || v === null) return undefined;
      if (typeof v === 'object') {
        const obj = v as Record<string, unknown>;
        if ('set' in obj) return obj.set === undefined || obj.set === null ? undefined : String(obj.set);
        return undefined;
      }
      return String(v);
    };

    const newStatus = getScalar(data.status);
    if (newStatus && (!existing || newStatus !== existing.status)) {
      const newSub = getScalar(data.subStatus);
      parts.push(`تحديث الحالة إلى ${newStatus}${newSub ? `/${newSub}` : ''}`);
    }
    const newCollected = (data as Record<string, unknown>).collectedAmount;
    if (typeof newCollected === 'number' && (!existing || newCollected !== existing.collectedAmount)) {
      parts.push(`المحصل ${newCollected} ج.م`);
    }
    const newCourier = getScalar((data as Record<string, unknown>).courierName);
    if (newCourier) parts.push(`المندوب: ${newCourier}`);

    if (parts.length === 0) return null;
    return { title: parts.join(' — ') };
  }

  async update(id: string, data: Prisma.OrderUpdateInput, actorName?: string) {
    assertNoDirectCollected(data as Record<string, unknown>);
    const existing = await prisma.order.findUnique({ where: { id } });
    if (existing?.settlementId) {
      assertSettledEditable(data as Record<string, unknown>, existing.waybill);
    }
    applyDeliveredBySnapshot(
      data as Record<string, unknown>,
      existing ? { courierId: existing.courierId, courierName: existing.courierName } : null,
      existing?.waybill || id
    );
    const order = await prisma.order.update({
      where: { id },
      data,
      include: {
        company: true,
        courier: true,
        timeline: { orderBy: { time: 'desc' } },
      },
    });
    const change = this.describeOrderChange(existing, data);
    if (change) {
      const event = await prisma.timelineEvent.create({
        data: {
          orderId: id,
          title: change.title,
          time: new Date(),
          userName: actorName || undefined,
        },
      });
      (order as unknown as { timeline: unknown[] }).timeline = [
        { ...event, userName: event.userName || undefined },
        ...order.timeline,
      ];
    }
    return order;
  }

  async bulkUpdate(orderIds: string[], data: Prisma.OrderUpdateInput, actorName?: string) {
    assertNoDirectCollected(data as Record<string, unknown>);
    const needsGuard = Object.keys(data).some(k => SETTLED_PROTECTED_FIELDS.has(k));
    if (needsGuard && orderIds.length > 0) {
      const settled = await prisma.order.findFirst({
        where: { id: { in: orderIds }, settlementId: { not: null } },
        select: { waybill: true },
      });
      if (settled) {
        throw new ValidationError(
          `لا يمكن تعديل بوليصة [${settled.waybill}] بعد تقفيل حسابها — استبعد الأوردرات المتقفلة أولا`
        );
      }
    }
    // التحول الجماعي إلى نتيجة مالية يتطلب لقطة مسلِّم لكل أوردر على حدة
    const snapStatus = scalarOf((data as Record<string, unknown>).status);
    const needsSnapshot =
      snapStatus !== undefined && COURIER_REQUIRED_STATUSES.has(String(snapStatus));
    let result = { count: 0 };
    if (needsSnapshot) {
      const targets = await prisma.order.findMany({
        where: { id: { in: orderIds } },
        select: { id: true, waybill: true, courierId: true, courierName: true },
      });
      result = await prisma.$transaction(async tx => {
        let count = 0;
        for (const t of targets) {
          const row: Record<string, unknown> = { ...(data as Record<string, unknown>) };
          applyDeliveredBySnapshot(
            row,
            { courierId: t.courierId, courierName: t.courierName },
            t.waybill
          );
          await tx.order.update({
            where: { id: t.id },
            data: row as Prisma.OrderUpdateInput,
          });
          count += 1;
        }
        return { count };
      });
    } else {
      result = await prisma.order.updateMany({
        where: { id: { in: orderIds } },
        data,
      });
    }
    if (result.count > 0) {
      const change = this.describeOrderChange(null, data);
      if (change) {
        const matched = await prisma.order.findMany({
          where: { id: { in: orderIds } },
          select: { id: true },
        });
        if (matched.length > 0) {
          await prisma.timelineEvent.createMany({
            data: matched.map(o => ({
              orderId: o.id,
              title: change.title,
              time: new Date(),
              userName: actorName || undefined,
            })),
          });
        }
      }
    }
    return result;
  }

  async delete(id: string) {
    const existing = await prisma.order.findUnique({ where: { id }, select: { waybill: true, settlementId: true } });
    if (!existing) {
      throw new AppError('الأوردر غير موجود', 404, 'NOT_FOUND');
    }
    if (existing.settlementId) {
      throw new ValidationError(`لا يمكن حذف بوليصة [${existing.waybill}] بعد تقفيل حسابها — السجل المالي محفوظ دائما`);
    }
    const activeReturn = await prisma.returnTransaction.findFirst({
      where: { orderId: id, status: 'Pending' },
      select: { id: true },
    });
    if (activeReturn) {
      throw new ValidationError(`لا يمكن حذف بوليصة [${existing.waybill}] — لها معاملة إرجاع نشطة`);
    }
    return prisma.order.delete({ where: { id } });
  }

  async getStats() {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const [
      total, od, ok, cancelled, cr, collected, postponed, follow,
      todayReceived,
    ] = await Promise.all([
      prisma.order.count(),
      prisma.order.count({ where: { status: 'OD' } }),
      prisma.order.count({ where: { status: 'OK' } }),
      prisma.order.count({ where: { status: 'CANCELLED' } }),
      prisma.order.count({ where: { status: 'CR' } }),
      prisma.order.count({ where: { status: 'COLLECTED' } }),
      prisma.order.count({ where: { status: 'POSTPONED' } }),
      prisma.order.count({ where: { status: 'FOLLOW' } }),
      prisma.order.count({ where: { addedAt: { gte: today } } }),
    ]);

    const totalAmount = await prisma.order.aggregate({
      _sum: { codAmount: true },
    });

    return {
      total, od, ok, cancelled, cr, collected, postponed, follow,
      todayReceived,
      totalAmount: totalAmount._sum.codAmount || 0,
    };
  }
}

export const orderService = new OrderService();
