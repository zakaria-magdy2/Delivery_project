import { Request, Response } from 'express';
import { companySupplyService } from '../services/companySupplyService';
import { schemas, firstParam } from '../middleware/validation';
import { asyncHandler } from '../middleware/errorHandler';
import { auditFromReq } from '../services/auditService';
import { AppError } from '../utils/errors';

export class CompanySupplyController {
  // الأوردرات المؤهلة للتوريد لشركة — OK فقط، بلا مورَّد/مسوَّى
  eligible = asyncHandler(async (req: Request, res: Response) => {
    const data = schemas.supplyEligible.parse(req.body);
    try {
      const result = await companySupplyService.eligible(data);
      res.json({ success: true, ...result });
    } catch (err) {
      if (err instanceof AppError) {
        res.status(err.statusCode).json({ success: false, error: err.message, code: err.code });
        return;
      }
      throw err;
    }
  });

  // معاينة توريد محسوبة بدون أي تغيير — شركة واحدة ومجاميع خادمية
  preview = asyncHandler(async (req: Request, res: Response) => {
    const data = schemas.supplyPreview.parse(req.body);
    try {
      const result = await companySupplyService.preview(data.orderIds);
      res.json({ success: true, ...result });
    } catch (err) {
      if (err instanceof AppError) {
        res.status(err.statusCode).json({ success: false, error: err.message, code: err.code });
        return;
      }
      throw err;
    }
  });

  // إنشاء توريد شركة — ذري: إما الكل أو لا شيء
  create = asyncHandler(async (req: Request, res: Response) => {
    const data = schemas.supplyCreate.parse(req.body);
    try {
      const result = await companySupplyService.supply(data, req.user?.name);
      const supply = result.supply as Record<string, unknown>;
      auditFromReq(req, 'SUPPLY_CREATE', 'company_supply', String(supply.id), {
        companyName: supply.companyName,
        ordersCount: supply.ordersCount,
        proceedsTotal: supply.proceedsTotal,
        amountReceived: supply.amountReceived,
        paymentState: supply.paymentState,
      });
      res.status(201).json({ success: true, ...result, message: 'تم تسجيل توريد الشركة بنجاح' });
    } catch (err) {
      if (err instanceof AppError) {
        res.status(err.statusCode).json({ success: false, error: err.message, code: err.code });
        return;
      }
      throw err;
    }
  });

  get = asyncHandler(async (req: Request, res: Response) => {
    try {
      const record = await companySupplyService.get(firstParam(req.params.id));
      res.json({ success: true, data: record });
    } catch (err) {
      if (err instanceof AppError) {
        res.status(err.statusCode).json({ success: false, error: err.message, code: err.code });
        return;
      }
      throw err;
    }
  });

  list = asyncHandler(async (req: Request, res: Response) => {
    const q = req.query;
    const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
    try {
      const rows = await companySupplyService.list({
        companyId: str(q.companyId),
        companyName: str(q.companyName),
        status: str(q.status),
        from: str(q.from),
        to: str(q.to),
      });
      res.json({ success: true, data: rows });
    } catch (err) {
      if (err instanceof AppError) {
        res.status(err.statusCode).json({ success: false, error: err.message, code: err.code });
        return;
      }
      throw err;
    }
  });

  // إلغاء صريح مدقق — يعيد الأوردرات ويبقي السجل واللقطة كدليل
  void = asyncHandler(async (req: Request, res: Response) => {
    const data = schemas.supplyVoid.parse(req.body);
    try {
      const record = await companySupplyService.void(firstParam(req.params.id), data.reason, req.user?.name);
      auditFromReq(req, 'SUPPLY_VOID', 'company_supply', String(record.id), { reason: data.reason });
      res.json({ success: true, data: record, message: 'تم إلغاء التوريد وأُعيدت الأوردرات للتشغيل' });
    } catch (err) {
      if (err instanceof AppError) {
        res.status(err.statusCode).json({ success: false, error: err.message, code: err.code });
        return;
      }
      throw err;
    }
  });
}

export const companySupplyController = new CompanySupplyController();
