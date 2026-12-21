import { prisma } from '../config/database';
import { Prisma } from '@prisma/client';
import { AppError } from '../utils/errors';
import { cairoMidnightUTC, cairoToday } from './egyptTime';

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
    const normalized: Prisma.CompanyCreateInput = {
      ...data,
      name: data.name.trim(),
      code: typeof data.code === 'string' && data.code.trim() !== '' ? data.code.trim() : undefined,
      phone: typeof data.phone === 'string' && data.phone.trim() !== '' ? data.phone.trim() : undefined,
      notes: typeof data.notes === 'string' && data.notes.trim() !== '' ? data.notes.trim() : undefined,
    };
    return prisma.company.create({ data: normalized });
  }

  async update(id: string, data: Prisma.CompanyUpdateInput, changedBy?: string, commissionReason?: string) {
    const normalized: Prisma.CompanyUpdateInput = { ...data };
    if (typeof normalized.name === 'string') normalized.name = normalized.name.trim();
    if (normalized.code === null || (typeof normalized.code === 'string' && normalized.code.trim() === '')) {
      normalized.code = null;
    } else if (typeof normalized.code === 'string') {
      normalized.code = normalized.code.trim();
    }
    if (typeof normalized.phone === 'string') normalized.phone = normalized.phone.trim();
    if (typeof normalized.notes === 'string') normalized.notes = normalized.notes.trim();

    return prisma.$transaction(async tx => {
      const existing = await tx.company.findUnique({ where: { id } });
      if (!existing) {
        throw new AppError('الشركة غير موجودة', 404, 'NOT_FOUND');
      }
      const updated = await tx.company.update({ where: { id }, data: normalized });
      // سجل تدقيق العمولة: أي تغيير فعلي في السعر (حتى إلى/من الصفر الصريح)
      // يُسجَّل بالسابق والجديد وتاريخ السريان والسبب — ولا يعيد حساب أي تاريخ مالي.
      const prev = existing.commission ?? 0;
      const next = updated.commission ?? 0;
      if (Number(prev) !== Number(next)) {
        await tx.companyCommissionHistory.create({
          data: {
            companyId: updated.id,
            companyName: updated.name,
            previousCommission: Number(prev),
            newCommission: Number(next),
            effectiveDate: cairoMidnightUTC(cairoToday()),
            reason: (commissionReason || '').trim() || undefined,
            changedBy: changedBy || undefined,
          },
        });
      }
      return updated;
    });
  }

  async commissionHistory(companyId: string): Promise<Record<string, unknown>[]> {
    const rows = await prisma.companyCommissionHistory.findMany({
      where: { companyId },
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
    return rows as unknown as Record<string, unknown>[];
  }

  async delete(id: string) {
    return prisma.$transaction(async (tx) => {
      const company = await tx.company.findUnique({ where: { id }, select: { id: true, name: true } });
      if (!company) {
        throw new AppError('الشركة غير موجودة', 404, 'NOT_FOUND');
      }
      // منع السباق: قفل الكتابة على جداول الأوردرات طوال المعاملة حتى لا يُنشأ
      // أوردر مرتبط أثناء الفحص والحذف (FK هنا SET NULL فلا يمنع ذلك وحده).
      // عملية إدارية نادرة وسريعة — القفل لحظي.
      await tx.$executeRawUnsafe('LOCK TABLE "orders", "archive_orders" IN SHARE MODE');
      const name = company.name;
      const [orderCount, archiveCount, settlementCount, supplyCount, sheetCount] = await Promise.all([
        tx.order.count({
          where: { OR: [{ companyId: id }, { companyId: null, companyName: name }] },
        }),
        tx.archiveOrder.count({
          where: { OR: [{ companyId: id }, { companyId: null, companyName: name }] },
        }),
        tx.settlement.count({
          where: { OR: [{ companyId: id }, { companyName: name }] },
        }),
        tx.companySupply.count({
          where: { OR: [{ companyId: id }, { companyName: name }] },
        }),
        tx.sheet.count({ where: { companyId: id } }),
      ]);
      const parts: string[] = [];
      if (orderCount > 0) parts.push(`أوردرات نشطة/تشغيلية: ${orderCount}`);
      if (archiveCount > 0) parts.push(`سجلات أرشيف دائمة: ${archiveCount}`);
      if (settlementCount > 0) parts.push(`تسويات مالية محفوظة: ${settlementCount}`);
      if (supplyCount > 0) parts.push(`توريدات مسجلة: ${supplyCount}`);
      if (sheetCount > 0) parts.push(`شيتات مرتبطة: ${sheetCount}`);
      if (parts.length > 0) {
        throw new AppError(
          `لا يمكن حذف الشركة لأنها مرتبطة بأوردرات موجودة. يجب تصفية أوردراتها أولًا، وبعد عدم وجود أوردرات مرتبطة بها يمكن حذفها. (المرتبط حاليا: ${parts.join('، ')})`,
          409,
          'COMPANY_HAS_REFERENCES'
        );
      }
      return tx.company.delete({ where: { id } });
    });
  }
}

export const companyService = new CompanyService();
