import { prisma } from '../config/database';
import { Prisma, OrderStatus } from '@prisma/client';
import { logger } from '../config/logger';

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
  'customerName', 'companyName', 'codAmount', 'shippingFee',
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

        // Upsert order individually to prevent transaction abort cascades
        const existing = await prisma.order.findUnique({
          where: { waybill },
        });

        if (existing) {
          const updated = await prisma.order.update({
            where: { waybill },
            data: orderData,
          });
          results.updated++;
          results.createdOrders.push(updated);
        } else {
          const created = await prisma.order.create({
            data: orderData,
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

  async update(id: string, data: Prisma.OrderUpdateInput) {
    return prisma.order.update({
      where: { id },
      data,
      include: {
        company: true,
        courier: true,
        timeline: { orderBy: { time: 'desc' } },
      },
    });
  }

  async bulkUpdate(orderIds: string[], data: Prisma.OrderUpdateInput) {
    const result = await prisma.order.updateMany({
      where: { id: { in: orderIds } },
      data,
    });
    return result;
  }

  async delete(id: string) {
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
