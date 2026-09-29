import { Request, Response } from 'express';
import { courierService } from '../services/courierService';
import { schemas } from '../middleware/validation';
import { asyncHandler } from '../middleware/errorHandler';
import { auditFromReq } from '../services/auditService';

export class CourierController {
  getCouriers = asyncHandler(async (req: Request, res: Response) => {
    const pagination = schemas.pagination.parse(req.query) as { page: number; limit: number };
    const result = await courierService.findMany(req.query.search as string, pagination);
    res.json({ success: true, ...result });
  });
  
  getAllCouriers = asyncHandler(async (req: Request, res: Response) => {
    const activeOnly = req.query.activeOnly !== 'false';
    const couriers = await courierService.findAll(activeOnly);
    res.json({ success: true, data: couriers });
  });
  
  getCourierById = asyncHandler(async (req: Request, res: Response) => {
    const { id } = schemas.idParam.parse(req.params);
    const courier = await courierService.findById(id);
    if (!courier) {
      return res.status(404).json({ success: false, error: 'المندوب غير موجود' });
    }
    res.json({ success: true, data: courier });
  });
  
  createCourier = asyncHandler(async (req: Request, res: Response) => {
    const data = schemas.courierCreate.parse(req.body) as { name: string; phone: string; zone: string; commission?: number };
    const courier = await courierService.create(data);
    auditFromReq(req, 'CREATE', 'courier', courier.id, { name: courier.name });
    res.status(201).json({ success: true, data: courier, message: 'تم إضافة المندوب بنجاح' });
  });
  
  updateCourier = asyncHandler(async (req: Request, res: Response) => {
    const { id } = schemas.idParam.parse(req.params);
    const data = schemas.courierUpdate.parse(req.body);
    const courier = await courierService.update(id, data);
    auditFromReq(req, 'UPDATE', 'courier', id, { name: courier.name });
    res.json({ success: true, data: courier, message: 'تم تحديث المندوب بنجاح' });
  });
  
  deleteCourier = asyncHandler(async (req: Request, res: Response) => {
    const { id } = schemas.idParam.parse(req.params);
    await courierService.delete(id);
    auditFromReq(req, 'DELETE', 'courier', id);
    res.json({ success: true, message: 'تم حذف المندوب بنجاح' });
  });
}

export const courierController = new CourierController();