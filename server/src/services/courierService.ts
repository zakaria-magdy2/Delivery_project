import { prisma } from '../config/database';
import { Prisma } from '@prisma/client';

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
      const orderCount = await tx.order.count({ where: { courierId: id } });
      if (orderCount > 0) {
        throw new Error('لا يمكن حذف المندوب لوجود أوردرات مرتبطة به');
      }
      return tx.courier.delete({ where: { id } });
    });
  }
}

export const courierService = new CourierService();
