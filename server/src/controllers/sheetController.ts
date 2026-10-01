import { Request, Response } from 'express';
import { sheetService } from '../services/sheetService';
import { schemas } from '../middleware/validation';
import { asyncHandler } from '../middleware/errorHandler';
import { Prisma } from '@prisma/client';
import { prisma } from '../config/database';

export class SheetController {
  getSheets = asyncHandler(async (req: Request, res: Response) => {
    const filters = {
      courierId: req.query.courierId as string | undefined,
      zone: req.query.zone as string | undefined,
      dateFrom: req.query.dateFrom as string | undefined,
      dateTo: req.query.dateTo as string | undefined,
    };
    const parsed = schemas.pagination.parse(req.query);
    const pagination = { page: parsed.page ?? 1, limit: parsed.limit ?? 50, sortBy: parsed.sortBy, sortOrder: parsed.sortOrder };
    const result = await sheetService.findMany(filters, pagination);
    res.json({ success: true, ...result });
  });

  getAllSheets = asyncHandler(async (req: Request, res: Response) => {
    const sheets = await sheetService.findAll();
    res.json({ success: true, data: sheets });
  });

  getSheetById = asyncHandler(async (req: Request, res: Response) => {
    const { id } = schemas.idParam.parse(req.params);
    const sheet = await sheetService.findById(id);
    if (!sheet) {
      return res.status(404).json({ success: false, error: 'الشيت غير موجود' });
    }
    res.json({ success: true, data: sheet });
  });

  getSheetByNumber = asyncHandler(async (req: Request, res: Response) => {
    const { sheetNumber } = req.params;
    const sheet = await sheetService.findBySheetNumber(sheetNumber);
    if (!sheet) {
      return res.status(404).json({ success: false, error: 'الشيت غير موجود' });
    }
    res.json({ success: true, data: sheet });
  });

  createSheet = asyncHandler(async (req: Request, res: Response) => {
    const data = schemas.sheetCreate.parse(req.body);

    let courierId = data.courierId;
    let courierExists = null;
    if (courierId && courierId.trim() !== '') {
      try {
        courierExists = await prisma.courier.findUnique({ where: { id: courierId } });
      } catch {
        courierExists = null;
      }
    }

    if (!courierExists) {
      const byName = await prisma.courier.findFirst({ where: { name: data.courierName } });
      if (byName) {
        courierId = byName.id;
      } else {
        const createdCour = await prisma.courier.create({
          data: {
            name: data.courierName || 'مندوب عام',
            phone: '01000000000',
            zone: data.zone || 'العامة',
            commission: 20,
          },
        });
        courierId = createdCour.id;
      }
    }

    const sheet = await sheetService.create({
      sheetNumber: data.sheetNumber,
      zone: data.zone,
      courierName: data.courierName,
      date: new Date(data.date),
      courier: { connect: { id: courierId } },
      orderIdsJson: JSON.stringify(data.orderIds || []),
    }, data.orderIds, req.user?.name);
    res.status(201).json({ success: true, data: sheet, message: 'تم إنشاء الشيت بنجاح' });
  });

  upsertSheet = asyncHandler(async (req: Request, res: Response) => {
    const data = schemas.sheetCreate.parse(req.body);

    let courierId = data.courierId;
    let courierExists = null;
    if (courierId && courierId.trim() !== '') {
      try {
        courierExists = await prisma.courier.findUnique({ where: { id: courierId } });
      } catch {
        courierExists = null;
      }
    }

    if (!courierExists) {
      const byName = await prisma.courier.findFirst({ where: { name: data.courierName } });
      if (byName) {
        courierId = byName.id;
      } else {
        const createdCour = await prisma.courier.create({
          data: {
            name: data.courierName || 'مندوب عام',
            phone: '01000000000',
            zone: data.zone || 'العامة',
            commission: 20,
          },
        });
        courierId = createdCour.id;
      }
    }

    const sheet = await sheetService.upsert({
      sheetNumber: data.sheetNumber,
      zone: data.zone,
      courierName: data.courierName,
      date: new Date(data.date),
      courier: { connect: { id: courierId } },
      orderIdsJson: JSON.stringify(data.orderIds || []),
    }, data.orderIds, req.user?.name);
    res.json({ success: true, data: sheet, message: 'تم حفظ الشيت بنجاح' });
  });

  updateSheet = asyncHandler(async (req: Request, res: Response) => {
    const { id } = schemas.idParam.parse(req.params);
    const data = schemas.sheetUpdate.parse(req.body);
    const updateData: Prisma.SheetUpdateInput = {};
    if (data.sheetNumber) updateData.sheetNumber = data.sheetNumber;
    if (data.courierName) updateData.courierName = data.courierName;
    if (data.date) updateData.date = new Date(data.date);
    if (data.zone) updateData.zone = data.zone;
    if (data.orderIds) updateData.orderIdsJson = JSON.stringify(data.orderIds);
    if (data.courierId) updateData.courier = { connect: { id: data.courierId } };

    const sheet = await sheetService.update(id, updateData);
    res.json({ success: true, data: sheet, message: 'تم تحديث الشيت بنجاح' });
  });

  deleteSheet = asyncHandler(async (req: Request, res: Response) => {
    const { id } = schemas.idParam.parse(req.params);
    await sheetService.delete(id);
    res.json({ success: true, message: 'تم حذف الشيت بنجاح' });
  });

  getNextSheetNumber = asyncHandler(async (req: Request, res: Response) => {
    const nextNumber = await sheetService.getNextSheetNumber();
    res.json({ success: true, data: nextNumber });
  });

  getSheetOrders = asyncHandler(async (req: Request, res: Response) => {
    const { id } = schemas.idParam.parse(req.params);
    const orders = await sheetService.getSheetOrders(id);
    res.json({ success: true, data: orders });
  });

  transferOrders = asyncHandler(async (req: Request, res: Response) => {
    const data = schemas.bulkTransfer.parse(req.body);
    const result = await sheetService.transferOrders(
      data.sourceSheetNumber,
      data.targetSheetNumber,
      data.orderIds,
      req.user?.name
    );
    res.json({ ...result, message: `تم نقل ${result.transferred} أوردر بنجاح` });
  });
}

export const sheetController = new SheetController();
