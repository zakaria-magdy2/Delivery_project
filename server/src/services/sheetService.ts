import { prisma } from '../config/database';
import { Prisma } from '@prisma/client';
import { ValidationError } from '../utils/errors';

export interface SheetFilters {
  courierId?: string;
  zone?: string;
  dateFrom?: string;
  dateTo?: string;
}

export interface PaginationParams {
  page: number;
  limit: number;
}

export class SheetService {
  async findMany(filters: SheetFilters = {}, pagination?: PaginationParams) {
    const page = pagination?.page || 1;
    const limit = Math.min(pagination?.limit || 50, 100);
    const where: Prisma.SheetWhereInput = {};

    if (filters.courierId) where.courierId = filters.courierId;
    if (filters.zone) where.zone = filters.zone;
    if (filters.dateFrom || filters.dateTo) {
      where.date = {};
      if (filters.dateFrom) where.date.gte = new Date(filters.dateFrom);
      if (filters.dateTo) where.date.lte = new Date(filters.dateTo);
    }

    const [data, total] = await Promise.all([
      prisma.sheet.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { date: 'desc' },
        include: {
          courier: true,
          _count: { select: { orders: true } },
        },
      }),
      prisma.sheet.count({ where }),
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
    return prisma.sheet.findMany({
      orderBy: { sheetNumber: 'asc' },
      include: { courier: true },
    });
  }

  async findById(id: string) {
    return prisma.sheet.findUnique({
      where: { id },
      include: {
        courier: true,
        orders: { orderBy: { shippingDate: 'asc' } },
      },
    });
  }

  async findBySheetNumber(sheetNumber: string) {
    return prisma.sheet.findUnique({
      where: { sheetNumber },
      include: { courier: true, orders: true },
    });
  }

  // تسجيل حدث التوزيع في رحلة الأوردرات حتى يظهر أنها محدثة على كل الأجهزة
  private async logDistribution(
    tx: Omit<Prisma.TransactionClient, '$connect'>,
    orderIds: string[],
    title: string,
    notes: string,
    userName?: string
  ) {
    if (orderIds.length === 0) return;
    const matched = await tx.order.findMany({
      where: { OR: [{ id: { in: orderIds } }, { waybill: { in: orderIds } }] },
      select: { id: true },
    });
    if (matched.length === 0) return;
    await tx.timelineEvent.createMany({
      data: matched.map(o => ({
        orderId: o.id,
        title,
        time: new Date(),
        userName: userName || undefined,
        notes,
      })),
    });
  }

  // الأوردرات المتقفلة لا يعاد تعيينها لشيت/مندوب آخر من أي مسار
  private async assertNoSettledOrders(
    tx: Prisma.TransactionClient,
    idsToUpdate: string[]
  ): Promise<void> {
    if (idsToUpdate.length === 0) return;
    const settled = await tx.order.findFirst({
      where: {
        OR: [{ id: { in: idsToUpdate } }, { waybill: { in: idsToUpdate } }],
        settlementId: { not: null },
      },
      select: { waybill: true },
    });
    if (settled) {
      throw new ValidationError(
        `لا يمكن إسناد بوليصة [${settled.waybill}] لشيت آخر بعد تقفيل حسابها`
      );
    }
  }

  async create(data: Prisma.SheetCreateInput, orderIds?: string[], userName?: string) {
    return prisma.$transaction(async (tx) => {
      const sheet = await tx.sheet.create({ data });
      const idsToUpdate: string[] = orderIds && orderIds.length > 0
        ? orderIds
        : JSON.parse(sheet.orderIdsJson || '[]');
      await this.assertNoSettledOrders(tx, idsToUpdate);
      if (idsToUpdate.length > 0) {
        await tx.order.updateMany({
          where: {
            OR: [
              { id: { in: idsToUpdate } },
              { waybill: { in: idsToUpdate } },
            ],
          },
          data: {
            sheetNumber: sheet.sheetNumber,
            courierId: sheet.courierId,
            courierName: sheet.courierName,
            status: 'OD',
          },
        });
        await this.logDistribution(
          tx,
          idsToUpdate,
          `ضرب على المندوب (${sheet.courierName})`,
          `شيت رقم ${sheet.sheetNumber}`,
          userName
        );
      }
      return sheet;
    });
  }

  async upsert(data: Prisma.SheetCreateInput & { id?: string }, orderIds?: string[], userName?: string) {
    const { id, ...rest } = data;
    return prisma.$transaction(async (tx) => {
      const sheet = id
        ? await tx.sheet.update({ where: { id }, data: rest })
        : await tx.sheet.upsert({
            where: { sheetNumber: rest.sheetNumber },
            update: rest,
            create: rest,
          });

      const idsToUpdate: string[] = orderIds && orderIds.length > 0
        ? orderIds
        : JSON.parse(sheet.orderIdsJson || '[]');
      await this.assertNoSettledOrders(tx, idsToUpdate);
      if (idsToUpdate.length > 0) {
        await tx.order.updateMany({
          where: {
            OR: [
              { id: { in: idsToUpdate } },
              { waybill: { in: idsToUpdate } },
            ],
          },
          data: {
            sheetNumber: sheet.sheetNumber,
            courierId: sheet.courierId,
            courierName: sheet.courierName,
            status: 'OD',
          },
        });
        await this.logDistribution(
          tx,
          idsToUpdate,
          `ضرب على المندوب (${sheet.courierName})`,
          `شيت رقم ${sheet.sheetNumber}`,
          userName
        );
      }
      return sheet;
    });
  }

  async update(id: string, data: Prisma.SheetUpdateInput) {
    return prisma.sheet.update({ where: { id }, data });
  }

  async delete(id: string) {
    return prisma.$transaction(async (tx) => {
      const sheet = await tx.sheet.findUnique({ where: { id } });
      if (!sheet) throw new Error('الشيت غير موجود');

      // Unlink orders before deleting sheet — preserve courier info.
      // الأوردرات المتقفلة تحتفظ برقم شيتها دائما (مرجع السجل المالي) ولا تُفك
      await tx.order.updateMany({
        where: { sheetNumber: sheet.sheetNumber, settlementId: null },
        data: { sheetNumber: null },
      });

      return tx.sheet.delete({ where: { id } });
    });
  }

  async getNextSheetNumber(): Promise<string> {
    return prisma.$transaction(async (tx) => {
      const lastSheet = await tx.sheet.findFirst({
        orderBy: { createdAt: 'desc' },
        select: { sheetNumber: true },
      });

      if (!lastSheet) return '1';

      const num = parseInt(lastSheet.sheetNumber.replace(/\D/g, ''), 10);
      if (isNaN(num)) return '1';

      // Verify the number isn't already taken (handles concurrent requests)
      const existing = await tx.sheet.findFirst({
        where: { sheetNumber: String(num + 1) },
        select: { id: true },
      });
      if (existing) {
        // Find the actual max and increment from there
        const allSheets = await tx.sheet.findMany({ select: { sheetNumber: true } });
        let maxNum = 0;
        for (const s of allSheets) {
          const n = parseInt(s.sheetNumber.replace(/\D/g, ''), 10);
          if (!isNaN(n) && n > maxNum) maxNum = n;
        }
        return String(maxNum + 1);
      }

      return String(num + 1);
    });
  }

  async getSheetOrders(sheetId: string) {
    const sheet = await prisma.sheet.findUnique({
      where: { id: sheetId },
      include: { orders: true },
    });
    return sheet?.orders || [];
  }

  async transferOrders(
    sourceSheetNumber: string,
    targetSheetNumber: string,
    orderIds: string[],
    userName?: string
  ) {
    return prisma.$transaction(async (tx) => {
      const [targetSheet, sourceSheet] = await Promise.all([
        tx.sheet.findUnique({ where: { sheetNumber: targetSheetNumber } }),
        tx.sheet.findUnique({ where: { sheetNumber: sourceSheetNumber } }),
      ]);

      if (!sourceSheet) {
        throw new ValidationError(`الشيت المصدر رقم [${sourceSheetNumber}] غير موجود`);
      }

      if (!targetSheet) {
        throw new ValidationError(`الشيت الهدف رقم [${targetSheetNumber}] غير موجود`);
      }

      // Verify orders belong to source sheet
      let sourceOrderIds: string[] = [];
      try {
        sourceOrderIds = JSON.parse(sourceSheet.orderIdsJson || '[]');
      } catch {
        sourceOrderIds = [];
      }
      const validOrderIds = orderIds.filter((id) => sourceOrderIds.includes(id));
      if (validOrderIds.length === 0) {
        throw new ValidationError('لا توجد أوردرات صالحة للنقل');
      }

      // لا يجوز نقل أوردر متقفل حسابه بدون تسوية مالية صريحة
      const settled = await tx.order.findMany({
        where: { id: { in: validOrderIds }, settlementId: { not: null } },
        select: { waybill: true },
      });
      if (settled.length > 0) {
        throw new ValidationError(
          `لا يمكن نقل أوردرات متقفل حسابها: ${settled.map(o => o.waybill).join('، ')}`
        );
      }

      // النقل قبل التسليم فقط — المسلّم (OK) لا يُنقل لمندوب آخر ولا يُصفّر لـOD
      const delivered = await tx.order.findMany({
        where: { id: { in: validOrderIds }, status: { notIn: ['BL', 'OD', 'POSTPONED', 'FOLLOW'] } },
        select: { waybill: true, status: true },
      });
      if (delivered.length > 0) {
        throw new ValidationError(
          `لا يمكن نقل أوردرات منتهية/مسلمة: ${delivered.map(o => `[${o.waybill}:${o.status}]`).join('، ')} — النقل متاح فقط للحالات قبل التسليم`
        );
      }

      // Update orders
      await tx.order.updateMany({
        where: { id: { in: validOrderIds } },
        data: {
          sheetNumber: targetSheetNumber,
          courierId: targetSheet.courierId,
          courierName: targetSheet.courierName,
          status: 'OD',
        },
      });

      // Update source sheet
      const newSourceIds = sourceOrderIds.filter((id) => !validOrderIds.includes(id));
      await tx.sheet.update({
        where: { sheetNumber: sourceSheetNumber },
        data: { orderIdsJson: JSON.stringify(newSourceIds) },
      });

      // Update target sheet
      const targetIds: string[] = JSON.parse(targetSheet.orderIdsJson || '[]');
      await tx.sheet.update({
        where: { sheetNumber: targetSheetNumber },
        data: { orderIdsJson: JSON.stringify([...targetIds, ...validOrderIds]) },
      });

      await this.logDistribution(
        tx,
        validOrderIds,
        `نقل من شيت ${sourceSheetNumber} إلى شيت ${targetSheetNumber}`,
        `المندوب: ${targetSheet.courierName}`,
        userName
      );

      return { success: true, transferred: validOrderIds.length };
    });
  }
}

export const sheetService = new SheetService();
