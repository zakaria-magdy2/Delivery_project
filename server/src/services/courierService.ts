import { prisma } from '../config/database';
import { Prisma } from '@prisma/client';
import { AppError } from '../utils/errors';

export class CourierService {
  async findMany(search?: string, pagination?: { page: number; limit: number }) {
    const page = pagination?.page || 1;
    const limit = Math.min(pagination?.limit || 50, 100);
    const where = search ? {
      OR: [
        { name: { contains: search, mode: 'insensitive' as const } },
        { phone: { contains: search } },
        { zone: { contains: search, mode: 'insensitive' as const } },
      ],
    } : {};

    const [data, total] = await Promise.all([
      prisma.courier.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { name: 'asc' },
      }),
      prisma.courier.count({ where }),
    ]);

    return {
      data,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async findAll(activeOnly = true) {
    return prisma.courier.findMany({
      where: activeOnly ? { isActive: true } : undefined,
      orderBy: { name: 'asc' },
    });
  }

  async findById(id: string) {
    return prisma.courier.findUnique({
      where: { id },
      include: { _count: { select: { orders: true } } },
    });
  }

  async create(data: Prisma.CourierCreateInput) {
    return prisma.courier.create({ data });
  }

  async update(id: string, data: Prisma.CourierUpdateInput) {
    return prisma.courier.update({ where: { id }, data });
  }

  async delete(id: string) {
    return prisma.$transaction(async (tx) => {
      const courier = await tx.courier.findUnique({ where: { id }, select: { id: true, name: true } });
      if (!courier) {
        throw new AppError('المندوب غير موجود', 404, 'NOT_FOUND');
      }
      // نفس حماية السباق في حذف الشركة: قفل الكتابة لحظيا (FK هنا SET NULL/RESTRICT
      // لا يغني عن الفحص الصريح برسالة واضحة).
      await tx.$executeRawUnsafe('LOCK TABLE "orders", "archive_orders", "sheets" IN SHARE MODE');
      const [orderCount, attributedCount, archiveCount, sheetCount] = await Promise.all([
        tx.order.count({ where: { courierId: id } }),
        tx.order.count({ where: { deliveredByCourierId: id } }),
        // الأرشيف بالمعرف فقط — الأسماء النصية (غير فريدة) تُحفظ للعرض ولا تمنع الحذف
        tx.archiveOrder.count({ where: { courierId: id } }),
        tx.sheet.count({ where: { courierId: id } }),
      ]);
      const parts: string[] = [];
      if (orderCount > 0) parts.push(`أوردرات مسندة: ${orderCount}`);
      if (attributedCount > 0) parts.push(`أوردرات بإسناد تسليم محفوظ: ${attributedCount}`);
      if (archiveCount > 0) parts.push(`سجلات أرشيف: ${archiveCount}`);
      if (sheetCount > 0) parts.push(`شيتات: ${sheetCount}`);
      if (parts.length > 0) {
        throw new AppError(
          `لا يمكن حذف المندوب لأنه مرتبط بأوردرات موجودة. يجب تصفية أوردراته أولًا، وبعد عدم وجود أوردرات مرتبطة به يمكن حذفه. (المرتبط حاليا: ${parts.join('، ')})`,
          409,
          'COURIER_HAS_REFERENCES'
        );
      }
      return tx.courier.delete({ where: { id } });
    });
  }
}

export const courierService = new CourierService();
