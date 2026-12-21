import { Request, Response } from 'express';
import { orderService } from '../services/orderService';
import { schemas, firstParam } from '../middleware/validation';
import { asyncHandler } from '../middleware/errorHandler';
import { ValidationError, ConflictError } from '../utils/errors';
import { auditFromReq } from '../services/auditService';

export class OrderController {
  // Get orders with filters and pagination
  getOrders = asyncHandler(async (req: Request, res: Response) => {
    const filters = schemas.orderFilters.parse(req.query);
    const pagination = schemas.pagination.parse(req.query) as { page: number; limit: number; sortBy?: string; sortOrder?: 'asc' | 'desc' };
    
    const result = await orderService.findMany(filters, pagination);
    res.json({ success: true, ...result });
  });
  
  // Get order by ID
  getOrderById = asyncHandler(async (req: Request, res: Response) => {
    const { id } = schemas.idParam.parse(req.params);
    const order = await orderService.findById(id);
    
    if (!order) {
      return res.status(404).json({ success: false, error: 'الأوردر غير موجود' });
    }
    
    res.json({ success: true, data: order });
  });
  
  // Get order by waybill
  getOrderByWaybill = asyncHandler(async (req: Request, res: Response) => {
    const waybill = firstParam(req.params.waybill);
    const order = await orderService.findByWaybill(waybill);
    
    if (!order) {
      return res.status(404).json({ success: false, error: 'البوليصة غير موجودة' });
    }
    
    res.json({ success: true, data: order });
  });
  
  // Create order
  createOrder = asyncHandler(async (req: Request, res: Response) => {
    const data = schemas.orderCreate.parse(req.body);
    
    // Check if waybill already exists
    const existing = await orderService.findByWaybill(data.waybill);
    if (existing) {
      throw new ConflictError('البوليصة موجودة مسبقاً');
    }
    
    const order = await orderService.create({
      waybill: data.waybill,
      companyName: data.companyName,
      customerName: data.customerName,
      phone: data.phone,
      address: data.address,
      zone: data.zone,
      senderName: data.senderName,
      packageType: data.packageType,
      allowOpen: data.allowOpen ?? true,
      codAmount: data.codAmount,
      shippingDate: new Date(data.shippingDate),
      companyId: data.companyId,
      merchantCode: data.merchantCode,
      pieceCount: data.pieceCount,
      description: data.description,
      notes: data.notes,
      companyCommission: data.companyCommission,
      timeline: {
        create: {
          title: 'استلام الشحنة بالفرع',
          time: new Date(),
          userId: req.user?.id,
          userName: req.user?.name,
          notes: 'تم استلام الشحنة وإضافتها للنظام',
        },
      },
    });

    auditFromReq(req, 'CREATE', 'order', order.id, { waybill: data.waybill });

    res.status(201).json({ success: true, data: order, message: 'تم إنشاء الأوردر بنجاح' });
  });
  
  // Bulk create/upsert orders — per-row reporting (created/updated/skipped/errors).
  // Row-level problems (missing waybill, bad amounts) are reported per row by
  // the service instead of aborting the whole batch.
  bulkCreateOrders = asyncHandler(async (req: Request, res: Response) => {
    const data = req.body;
    if (!Array.isArray(data.orders) || data.orders.length === 0) {
      throw new ValidationError('قائمة الأوردرات مطلوبة');
    }

    const validatedOrders = data.orders.map((o: Record<string, unknown>) => {
      // Allowlist: only accept known fields to prevent mass assignment
      const allowed: Record<string, unknown> = {};
      const allowKeys = ['waybill','companyName','merchantCode','pieceCount','description','notes','customerName','phone','address','zone','senderName','packageType','allowOpen','codAmount','shippingDate','companyId','companyCommission','status','subStatus','collectedAmount','sheetNumber','courierId','courierName'];
      for (const key of allowKeys) {
        if (key in o) allowed[key] = o[key];
      }
      return {
        ...allowed,
        shippingDate: new Date(String(allowed.shippingDate || new Date())),
      };
    });
    
    const result = await orderService.bulkUpsert(validatedOrders);
    
    res.json({ success: true, ...result });
  });
  
  // Update order
  updateOrder = asyncHandler(async (req: Request, res: Response) => {
    const { id } = schemas.idParam.parse(req.params);
    const data = schemas.orderUpdate.parse(req.body);
    if (data.status === 'RETURNED_TO_SENDER') {
      res.status(400).json({
        success: false,
        error: 'الإرجاع يتم فقط عبر معاملة إرجاع — استخدم مسار المرتجعات',
        code: 'USE_RETURN_TRANSACTION',
      });
      return;
    }

    // Prepare update data with date conversions; keep timelineNotes separate from Order columns
    const { timelineNotes, ...rest } = data;
    const updateData: Record<string, unknown> = { ...rest };
    if (rest.postponedUntil) updateData.postponedUntil = new Date(rest.postponedUntil);
    if (rest.deliveredAt) updateData.deliveredAt = new Date(rest.deliveredAt);
    
    const order = await orderService.update(id, updateData, req.user?.name, timelineNotes);
    res.json({ success: true, data: order, message: 'تم تحديث الأوردر بنجاح' });
  });
  
  // Bulk update orders
  bulkUpdateOrders = asyncHandler(async (req: Request, res: Response) => {
    const data = schemas.bulkOrderUpdate.parse(req.body);
    const { orderIds, mainAction, subAction, amount, cancelReason, postponeDate, selectedCourierId, selectedSheetNumber } = data;

    if (mainAction === 'RETURNED_TO_SENDER') {
      res.status(400).json({
        success: false,
        error: 'الإرجاع يتم فقط عبر معاملة إرجاع — استخدم مسار المرتجعات',
        code: 'USE_RETURN_TRANSACTION',
      });
      return;
    }

    // Translate action-based schema into Prisma update fields
    const updateData: Record<string, unknown> = {};
    if (mainAction) updateData.status = mainAction;
    if (subAction) updateData.subStatus = subAction;
    if (amount !== undefined) updateData.collectedAmount = amount;
    if (cancelReason) updateData.holdReason = cancelReason;
    if (postponeDate) updateData.postponedUntil = new Date(postponeDate);
    if (selectedCourierId) updateData.courierId = selectedCourierId;
    if (selectedSheetNumber) updateData.sheetNumber = selectedSheetNumber;

    const result = await orderService.bulkUpdate(orderIds, updateData, req.user?.name);
    auditFromReq(req, 'BULK_UPDATE', 'order', undefined, { count: result.count, mainAction, orderIds: orderIds.slice(0, 5) });
    res.json({ success: true, ...result, message: `تم تحديث ${result.count} أوردر` });
  });
  
  // Reactivate a CR/CANCELLED order toward delivery (OD with courier, or BL).
  // The only allowed path back to delivery — ordinary updates/imports/sheets refuse it.
  reactivateOrder = asyncHandler(async (req: Request, res: Response) => {
    const { id } = schemas.idParam.parse(req.params);
    const data = schemas.reactivateOrder.parse(req.body);
    const order = await orderService.reactivate(
      id,
      { to: data.to, courierId: data.courierId, note: data.note },
      req.user?.name
    );
    auditFromReq(req, 'REACTIVATE', 'order', id, { from: order.previousStatus, to: data.to });
    res.json({ success: true, data: order, message: 'تمت إعادة تفعيل الشحنة للتسليم' });
  });

  // Delete order
  deleteOrder = asyncHandler(async (req: Request, res: Response) => {
    const { id } = schemas.idParam.parse(req.params);
    await orderService.delete(id);
    auditFromReq(req, 'DELETE', 'order', id);
    res.json({ success: true, message: 'تم حذف الأوردر بنجاح' });
  });
  
  // Get order stats
  getStats = asyncHandler(async (req: Request, res: Response) => {
    const stats = await orderService.getStats();
    res.json({ success: true, data: stats });
  });
  
}

export const orderController = new OrderController();