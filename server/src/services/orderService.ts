import { prisma } from '../config/database';
import { Prisma, OrderStatus } from '@prisma/client';
import { logger } from '../config/logger';
import { ValidationError, AppError } from '../utils/errors';

// الحقول المالية والتعريفية المحمية بعد التقفيل/التوريد — لا يجوز تعديلها لأوردر
// يحمل settlementId (تسوية تاريخية) أو supplyId (توريد شركة جديد).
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
  'supplyId',
  'partialDetails',
]);

// COLLECTED لا تُكتب إلا عبر مسار مالي رسمي (تقفيل حساب الشركة أو توريد الشركة)
// — أي كتابة مباشرة مرفوضة دائما
function assertNoDirectCollected(data: Record<string, unknown>): void {
  const status = (data as { status?: unknown }).status;
  const statusValue =
    status !== null && typeof status === 'object' && 'set' in (status as Record<string, unknown>)
      ? (status as Record<string, unknown>).set
      : status;
  if (statusValue === 'COLLECTED') {
    throw new ValidationError('لا يمكن تعيين حالة COLLECTED يدويا — التوريد يتم فقط عبر تقفيل حساب الشركة أو توريد الشركة');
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

// الأوردر داخل إقفال شركة سارٍ: لقطته المالية ثابتة (CLOSURE_LOCKED).
// المسموح فقط حقول التواصل/الوصف التي لا تمس اللقطة؛ أي حقل مالي أو تعريفي
// أو حالة مرفوض. المسار النظامي للتصحيح: إبطال الإقفال (مدقق بسبب) ثم
// التصحيح ثم إقفال جديد — لا كتابة صامتة فوق لقطة مقفلة أبدا.
const CLOSED_PROTECTED_FIELDS = new Set([...SETTLED_PROTECTED_FIELDS, 'closureId']);

function assertClosedEditable(data: Record<string, unknown>, waybill: string, closureId: string): void {
  const blocked = Object.keys(data).filter(k => CLOSED_PROTECTED_FIELDS.has(k));
  if (blocked.length > 0) {
    throw new ValidationError(
      `لا يمكن تعديل بوليصة [${waybill}] — داخل إقفال شركة سارٍ [${closureId.slice(-6)}] ولقطته المالية ثابتة. الحقول المحمية: ${blocked.join('، ')}. للتصحيح: أبطل الإقفال بسبب مدقق ثم صحح ثم أقفل من جديد`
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
 * الحالات النهائية تشغيليا (CR/CANCELLED) لا تعود للتسليم (OK/OD) عبر مسار
 * تحديث عادي — إعادة التسليم تتم حصرا عبر عملية إعادة التفعيل الصريحة
 * (POST /api/orders/:id/reactivate). الانتقالات غير التسليمية (FOLLOW
 * وPOSTPONED) تبقى متاحة عاديا، ومسار المرتجعات مستقل تماما.
 */
const REDELIVERY_LOCKED_SOURCES = new Set(['CR', 'CANCELLED']);
const DELIVERY_TARGETS = new Set(['OK', 'OD']);

function assertNoOrdinaryRedelivery(
  existingStatus: string | null | undefined,
  newStatus: string | number | undefined,
  waybill: string
): void {
  if (!existingStatus || newStatus === undefined) return;
  if (
    REDELIVERY_LOCKED_SOURCES.has(existingStatus) &&
    DELIVERY_TARGETS.has(String(newStatus))
  ) {
    throw new ValidationError(
      `بوليصة [${waybill}] بحالة [${existingStatus}] لا تعود للتسليم بتحديث عادي — استخدم عملية إعادة التفعيل`
    );
  }
}

/**
 * الحالات الطرفية تشغيليا (COLLECTED بعد التقفيل، وRETURNED_TO_SENDER بعد
 * التنفيذ) لا تخرج منها البوليصة بتحديث عادي إطلاقا — لا فردي ولا جماعي.
 * الدخول إليها يتم حصرا عبر المسارات الرسمية (تقفيل التسوية، تنفيذ الإرجاع)
 * وهي تكتب مباشرة عبر prisma ولا تمر من هنا، فهذا الحارس لا يمنعها.
 * تغيير حقول غير الحالة على أوردر طرفي يبقى مسموحا (مع حماية حقول التسوية).
 */
const TERMINAL_LOCKED_SOURCES = new Set(['COLLECTED', 'RETURNED_TO_SENDER']);

export function assertNoTerminalTransition(
  existingStatus: string | null | undefined,
  newStatus: string | number | undefined,
  waybill: string
): void {
  if (!existingStatus || newStatus === undefined) return;
  const target = String(newStatus);
  if (TERMINAL_LOCKED_SOURCES.has(existingStatus) && target !== existingStatus) {
    throw new ValidationError(
      `بوليصة [${waybill}] بحالة طرفية [${existingStatus}] لا تُغيَّر بتحديث عادي — المسارات الرسمية فقط`
    );
  }
}

/**
 * تاريخ التسليم ملك النظام: يُسجل حصرا عند التحول إلى نتيجة مالية (OK/CR)
 * عبر applyDeliverySnapshot. أي تاريخ مرسل من العميل مع غير OK/CR يُتجاهل
 * (تُحفظ القيمة المخزنة) حتى لا يُزوَّر — بلا أي أثر على التدفقات الشرعية
 * التي ترسل القيمة الحالية نفسها دائما (echo).
 */
export function stripClientDeliveredAt(data: Record<string, unknown>): void {
  const newStatus = scalarOf(data.status);
  if (newStatus === undefined || (String(newStatus) !== 'OK' && String(newStatus) !== 'CR')) {
    delete data.deliveredAt;
  }
}

/**
 * لقطة التسليم الفعلية: عند التحول إلى نتيجة مالية (OK/CR) يُسجل المندوب الحالي
 * في deliveredBy* مع تاريخ التسليم الفعلي (deliveredAt) — ولا يتحرك أي منهما مع
 * أي إعادة تعيين لاحقة قبل التقفيل. تاريخ التسليم يُسجل مرة واحدة لكل حدث
 * تسليم (يُجدَّد عند إعادة التسليم عبر OK/CR صريح جديد).
 * يرمي عند غياب المندوب — العمولة لا تُسند لمجهول أبدا.
 */
function applyDeliverySnapshot(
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
  data.deliveredAt = new Date();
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
    const results = { created: 0, updated: 0, skipped: 0, errors: [] as string[], createdOrders: [] as Awaited<ReturnType<typeof prisma.order.create>>[] };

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

        // المبالغ يجب أن تكون أعدادا محدودة — NaN/Infinity يفسدان التخزين والحساب.
        // المحصل يقبل السالب (استبدال يدفع فيه المندوب)؛ الباقي غير سالب.
        const moneyFields: Array<{ key: string; allowNegative: boolean }> = [
          { key: 'collectedAmount', allowNegative: true },
          { key: 'codAmount', allowNegative: false },
          { key: 'companyCommission', allowNegative: false },
          { key: 'courierCommission', allowNegative: false },
        ];
        let badMoneyField: string | null = null;
        for (const { key, allowNegative } of moneyFields) {
          const v = (orderData as Record<string, unknown>)[key];
          if (v === undefined) continue;
          if (typeof v !== 'number' || !Number.isFinite(v) || (!allowNegative && v < 0)) {
            badMoneyField = key;
            break;
          }
        }
        if (badMoneyField) {
          results.errors.push(`تم تخطي ${waybill} — قيمة غير صالحة في [${badMoneyField}]`);
          continue;
        }

        // Upsert order individually to prevent transaction abort cascades.
        // المطابقة غير حساسة لحالة الأحرف (WB-1 و wb-1 نفس البوليصة) — المعرفات
        // المتشابهة فعلا (WB-1 و WB-10) تبقى أوردرات مستقلة.
        const existing = await prisma.order.findFirst({
          where: { waybill: { equals: waybill, mode: 'insensitive' } },
        });

        if (existing) {
          // الأوردر المتقفل حسابه أو المورَّد أو داخل إقفال شركة محمي من الاستيراد — يُتخطى مع تسجيل سبب واضح
          if (existing.settlementId || existing.supplyId) {
            results.skipped++;
            results.errors.push(`تم تخطي ${waybill} — متقفل حسابها ولا تقبل التعديل بالاستيراد`);
            continue;
          }
          if (existing.closureId) {
            results.skipped++;
            results.errors.push(`تم تخطي ${waybill} — داخل إقفال شركة سارٍ ولقطته ثابتة (أبطل الإقفال أولا للتصحيح)`);
            continue;
          }
          // الحالات الطرفية لا تُمس بالاستيراد — سجلها المالي/التشغيلي نهائي
          if (existing.status === 'COLLECTED' || existing.status === 'RETURNED_TO_SENDER') {
            results.skipped++;
            results.errors.push(`تم تخطي ${waybill} — بحالة طرفية [${existing.status}] ولا تُعدَّل بالاستيراد`);
            continue;
          }
          // تحديث الكتالوج فقط (مطابق للوضع المحلي): الحالة والمالية والمسار
          // الزمني والإسناد لا يمسها الاستيراد أبدا — إعادة رفع نفس الشيت لا
          // تُرجع المسلَّم إلى BL ولا تمس CR/الملغي.
          const catalogUpdate: Prisma.OrderUncheckedUpdateInput = {
            customerName: orderData.customerName,
            phone: orderData.phone,
            address: orderData.address,
            zone: orderData.zone,
            senderName: orderData.senderName,
            packageType: orderData.packageType,
            allowOpen: orderData.allowOpen,
            codAmount: orderData.codAmount,
            companyId: orderData.companyId,
            companyName: orderData.companyName,
            merchantCode: orderData.merchantCode,
            companyCommission: orderData.companyCommission,
          };
          // إسقاط الغائب حتى لا يمسح القائم (Prisma يتجاهل undefined أصلا — توكيد صريح)
          for (const k of Object.keys(catalogUpdate)) {
            if ((catalogUpdate as Record<string, unknown>)[k] === undefined) {
              delete (catalogUpdate as Record<string, unknown>)[k];
            }
          }
          const updated = await prisma.order.update({
            where: { id: existing.id },
            data: catalogUpdate,
          });
          results.updated++;
          results.createdOrders.push(updated);
        } else {
          // نتيجة مالية عند الإنشاء تتطلب مندوبا مسؤولا — وإلا يُتخطى بخطأ واضح
          // تاريخ التسليم ملك النظام — أي قيمة مرسلة مع غير OK/CR تُتجاهل
          stripClientDeliveredAt(orderData as Record<string, unknown>);
          try {
            applyDeliverySnapshot(orderData as Record<string, unknown>, null, waybill);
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
    existing: {
      status: string;
      subStatus: string | null;
      collectedAmount: number | null;
      postponedUntil?: Date | null;
      holdReason?: string | null;
      notes?: string | null;
    } | null,
    data: Prisma.OrderUpdateInput,
    timelineNotes?: string
  ): { title: string; notes?: string } | null {
    const parts: string[] = [];
    const getScalar = (v: unknown): string | undefined => {
      if (v === undefined || v === null) return undefined;
      if (typeof v === 'object') {
        if (v instanceof Date) return v.toISOString();
        const obj = v as Record<string, unknown>;
        if ('set' in obj) {
          if (obj.set === undefined || obj.set === null) return undefined;
          return obj.set instanceof Date ? obj.set.toISOString() : String(obj.set);
        }
        return undefined;
      }
      return String(v);
    };

    const newStatus = getScalar(data.status);
    const newSub = getScalar(data.subStatus);
    if (newStatus && (!existing || newStatus !== existing.status)) {
      parts.push(`تحديث الحالة إلى ${newStatus}${newSub ? `/${newSub}` : ''}`);
    } else if (newSub !== undefined && (!existing || newSub !== (existing.subStatus ?? undefined))) {
      parts.push(`تحديث نوع التسليم إلى ${newSub}`);
    }
    const newCollected = (data as Record<string, unknown>).collectedAmount;
    if (typeof newCollected === 'number' && (!existing || newCollected !== existing.collectedAmount)) {
      parts.push(`المحصل ${newCollected} ج.م`);
    }
    const newPostponed = getScalar((data as Record<string, unknown>).postponedUntil);
    const oldPostponedDate = existing?.postponedUntil ? existing.postponedUntil.toISOString().slice(0, 10) : undefined;
    if (newPostponed && (!existing || newPostponed.slice(0, 10) !== oldPostponedDate)) {
      parts.push(`تأجيل لتاريخ ${newPostponed.slice(0, 10)}`);
    }
    const newHoldReason = getScalar((data as Record<string, unknown>).holdReason);
    if (newHoldReason && (!existing || newHoldReason !== (existing.holdReason ?? undefined))) {
      parts.push(`السبب: ${newHoldReason}`);
    }
    const newCourier = getScalar((data as Record<string, unknown>).courierName);
    if (newCourier) parts.push(`المندوب: ${newCourier}`);

    const newNotes = getScalar((data as Record<string, unknown>).notes);
    const notesChanged = newNotes !== undefined && (!existing || newNotes !== (existing.notes ?? undefined));
    const cleanTimelineNotes = timelineNotes?.trim() || undefined;

    if (parts.length === 0) {
      if (cleanTimelineNotes || notesChanged) {
        return {
          title: 'تحديث ملاحظات الشحنة',
          notes: cleanTimelineNotes || newNotes || undefined,
        };
      }
      return null;
    }
    return {
      title: parts.join(' — '),
      notes: cleanTimelineNotes || (notesChanged ? newNotes : undefined),
    };
  }

  async update(id: string, data: Prisma.OrderUpdateInput, actorName?: string, timelineNotes?: string) {
    assertNoDirectCollected(data as Record<string, unknown>);
    const existing = await prisma.order.findUnique({ where: { id } });
    if (existing?.settlementId || existing?.supplyId) {
      assertSettledEditable(data as Record<string, unknown>, existing.waybill);
    }
    if (existing?.closureId) {
      assertClosedEditable(data as Record<string, unknown>, existing.waybill, existing.closureId);
    }
    // الإلغاء انتقالا يتطلب سببا مسجلا (holdReason) — تعديل الملاحظات على ملغي
    // قائم لا يتطلب إعادة إرساله (يُحفظ المخزن).
    const toStatus = scalarOf((data as Record<string, unknown>).status);
    if (toStatus === 'CANCELLED' && existing && existing.status !== 'CANCELLED') {
      const reason = scalarOf((data as Record<string, unknown>).holdReason);
      if (!reason || !String(reason).trim()) {
        throw new ValidationError('للإلغاء اكتب السبب أو ملاحظة سريعة');
      }
    }
    if (existing) {
      assertNoOrdinaryRedelivery(existing.status, scalarOf((data as Record<string, unknown>).status), existing.waybill);
      assertNoTerminalTransition(existing.status, scalarOf((data as Record<string, unknown>).status), existing.waybill);
    }
    // تاريخ التسليم ملك النظام — أي قيمة مرسلة مع غير OK/CR تُتجاهل
    stripClientDeliveredAt(data as Record<string, unknown>);
    applyDeliverySnapshot(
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
    const change = this.describeOrderChange(existing, data, timelineNotes);
    if (change) {
      const event = await prisma.timelineEvent.create({
        data: {
          orderId: id,
          title: change.title,
          time: new Date(),
          userName: actorName || undefined,
          notes: change.notes || undefined,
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
        where: { id: { in: orderIds }, OR: [{ settlementId: { not: null } }, { supplyId: { not: null } }] },
        select: { waybill: true },
      });
      if (settled) {
        throw new ValidationError(
          `لا يمكن تعديل بوليصة [${settled.waybill}] بعد تقفيل حسابها — استبعد الأوردرات المتقفلة أولا`
        );
      }
      const closed = await prisma.order.findFirst({
        where: { id: { in: orderIds }, closureId: { not: null } },
        select: { waybill: true, closureId: true },
      });
      if (closed?.closureId) {
        throw new ValidationError(
          `لا يمكن تعديل بوليصة [${closed.waybill}] — داخل إقفال شركة سارٍ [${closed.closureId.slice(-6)}]. للتصحيح: أبطل الإقفال بسبب مدقق ثم صحح ثم أقفل من جديد`
        );
      }
    }
    // التحول الجماعي إلى نتيجة مالية يتطلب لقطة مسلِّم لكل أوردر على حدة
    const snapStatus = scalarOf((data as Record<string, unknown>).status);
    const needsSnapshot =
      snapStatus !== undefined && COURIER_REQUIRED_STATUSES.has(String(snapStatus));
    // أي تحول جماعي نحو التسليم يفحص المصدر أولا (منع إعادة التسليم العادية)
    const needsSourceCheck =
      snapStatus !== undefined && DELIVERY_TARGETS.has(String(snapStatus));
    // أي تحول جماعي للحالة يفحص القفل الطرفي أولا — الجماعي لا يتجاوز الفردي
    const needsTerminalCheck = snapStatus !== undefined;
    let result = { count: 0 };
    let targets: Array<{ id: string; waybill: string; status: string; courierId: string | null; courierName: string | null }> = [];
    if (needsSnapshot || needsSourceCheck || needsTerminalCheck) {
      targets = await prisma.order.findMany({
        where: { id: { in: orderIds } },
        select: { id: true, waybill: true, status: true, courierId: true, courierName: true },
      });
      for (const t of targets) {
        if (needsSourceCheck) assertNoOrdinaryRedelivery(t.status, snapStatus, t.waybill);
        if (needsTerminalCheck) assertNoTerminalTransition(t.status, snapStatus, t.waybill);
      }
    }
    // الإلغاء الجماعي انتقالا يتطلب سببا — الأهداف الملغاة أصلا تُستثنى
    if (snapStatus === 'CANCELLED') {
      const reason = scalarOf((data as Record<string, unknown>).holdReason);
      const transitioning = targets.filter(t => t.status !== 'CANCELLED');
      if (transitioning.length > 0 && (!reason || !String(reason).trim())) {
        throw new ValidationError('للإلغاء اكتب السبب أو ملاحظة سريعة');
      }
    }
    if (needsSnapshot) {
      result = await prisma.$transaction(async tx => {
        let count = 0;
        for (const t of targets) {
          const row: Record<string, unknown> = { ...(data as Record<string, unknown>) };
          applyDeliverySnapshot(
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
      // المسار المباشر لا يستقبل OK/CR إطلاقا (لهما مسار اللقطة أعلاه) —
      // أي deliveredAt مرسلة هنا تُتجاهل (ملك النظام)
      stripClientDeliveredAt(data as Record<string, unknown>);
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

  /**
   * إعادة تفعيل مقصودة لأوردر CR/CANCELLED نحو التسليم (OD بمندوب، أو BL).
   * العملية الوحيدة المسموحة لهذا الاتجاه — كل مسارات التحديث العادية ترفضه.
   * تُصفَّر لقطة المسلِّم (دورة تسليم جديدة تُلتقط عند OK/CR التالي)، ويُحفَظ
   * الأصل في previousStatus مع حدث رحلة. تتطلب admin/manager (نفس نموذج الكتابة
   * القائم — لا صلاحية جديدة).
   */
  async reactivate(
    id: string,
    input: { to: 'OD' | 'BL'; courierId?: string; note?: string },
    actorName?: string
  ) {
    const existing = await prisma.order.findUnique({ where: { id } });
    if (!existing) {
      throw new AppError('الأوردر غير موجود', 404, 'NOT_FOUND');
    }
    if (existing.status !== 'CR' && existing.status !== 'CANCELLED') {
      throw new ValidationError(
        `إعادة التفعيل للأوردرات بحالة [CR/CANCELLED] فقط — الحالة الحالية [${existing.status}]`
      );
    }
    if (existing.settlementId || existing.supplyId) {
      throw new ValidationError(
        `لا يمكن إعادة تفعيل بوليصة [${existing.waybill}] بعد تقفيل حسابها`
      );
    }
    if (existing.closureId) {
      throw new ValidationError(
        `لا يمكن إعادة تفعيل بوليصة [${existing.waybill}] — داخل إقفال شركة سارٍ [${existing.closureId.slice(-6)}] (أبطل الإقفال أولا)`
      );
    }
    if (input.to !== 'OD' && input.to !== 'BL') {
      throw new ValidationError('وجهة إعادة التفعيل يجب أن تكون OD أو BL');
    }

    const data: Prisma.OrderUpdateInput = {
      status: input.to,
      previousStatus: existing.status,
      deliveredByCourierId: null,
      deliveredByCourierName: null,
    };
    if (input.to === 'OD') {
      if (!input.courierId) {
        throw new ValidationError('إعادة التفعيل إلى OD تتطلب مندوبا مسؤولا (courierId)');
      }
      const courier = await prisma.courier.findUnique({ where: { id: input.courierId } });
      if (!courier) {
        throw new ValidationError('المندوب المحدد غير موجود');
      }
      data.courier = { connect: { id: courier.id } };
      data.courierName = courier.name;
    }

    const order = await prisma.order.update({
      where: { id },
      data,
      include: { company: true, courier: true, timeline: { orderBy: { time: 'desc' } } },
    });
    await prisma.timelineEvent.create({
      data: {
        orderId: id,
        title: 'إعادة تفعيل الشحنة للتسليم',
        time: new Date(),
        userName: actorName || undefined,
        notes: `من [${existing.status}] إلى [${input.to}]${input.to === 'OD' ? ` — المندوب: ${order.courierName}` : ''}${input.note ? ` — ${input.note}` : ''}`,
      },
    });
    return order;
  }

  async delete(id: string) {
    const existing = await prisma.order.findUnique({ where: { id }, select: { waybill: true, settlementId: true, supplyId: true, closureId: true } });
    if (!existing) {
      throw new AppError('الأوردر غير موجود', 404, 'NOT_FOUND');
    }
    if (existing.settlementId || existing.supplyId) {
      throw new ValidationError(`لا يمكن حذف بوليصة [${existing.waybill}] بعد تقفيل حسابها — السجل المالي محفوظ دائما`);
    }
    if (existing.closureId) {
      throw new ValidationError(`لا يمكن حذف بوليصة [${existing.waybill}] — داخل إقفال شركة سارٍ [${existing.closureId.slice(-6)}] (أبطل الإقفال أولا)`);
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
