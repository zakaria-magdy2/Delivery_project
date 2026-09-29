import { prisma } from '../config/database';
import { Prisma } from '@prisma/client';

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

export class CompanyService {
  async findMany(search?: string, pagination?: { page: number; limit: number }) {
    const page = pagination?.page || 1;
    const limit = Math.min(pagination?.limit || 50, 100);
    const where = search ? {
      OR: [
        { name: { contains: search, mode: 'insensitive' as const } },
        { code: { contains: search, mode: 'insensitive' as const } },
      ],
    } : {};

    const [data, total] = await Promise.all([
      prisma.company.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
      prisma.company.count({ where }),
    ]);

    return {
      data,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async findAll() {
    return prisma.company.findMany({
      orderBy: { name: 'asc' },
    });
  }

  async findById(id: string) {
    return prisma.company.findUnique({
      where: { id },
      include: { _count: { select: { orders: true } } },
    });
  }

  async create(data: Prisma.CompanyCreateInput) {
    return prisma.company.create({ data });
  }

  async update(id: string, data: Prisma.CompanyUpdateInput) {
    return prisma.company.update({ where: { id }, data });
  }

  async delete(id: string) {
    return prisma.$transaction(async (tx) => {
      const orderCount = await tx.order.count({ where: { companyId: id } });
      if (orderCount > 0) {
        throw new Error('لا يمكن حذف الشركة لوجود أوردرات مرتبطة بها');
      }
      return tx.company.delete({ where: { id } });
    });
  }
}

export const companyService = new CompanyService();
