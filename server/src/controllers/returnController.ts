import { Request, Response } from 'express';
import { returnService } from '../services/returnService';
import { schemas } from '../middleware/validation';
import { asyncHandler } from '../middleware/errorHandler';
import { auditFromReq } from '../services/auditService';

function toError(res: Response, err: unknown) {
  const message = err instanceof Error ? err.message : 'خطأ في معاملة الإرجاع';
  const duplicate = message.includes('نشطة بالفعل');
  const notFound =
    message.includes('غير موجود') || message.includes('ليست نشطة') || message.includes('غير نشطة');
  const code = duplicate ? 'DUPLICATE_RETURN' : notFound ? 'NOT_FOUND' : 'RETURN_ERROR';
  const status = duplicate ? 409 : notFound ? 404 : 400;
  return res.status(status).json({ success: false, error: message, code });
}

export class ReturnController {
  // الأوردرات المؤهلة للإرجاع — قراءة فقط، لا تنشئ شيئا
  eligible = asyncHandler(async (req: Request, res: Response) => {
    const data = await returnService.eligible({
      companyId: typeof req.query.companyId === 'string' ? req.query.companyId : undefined,
      sheetNumber: typeof req.query.sheetNumber === 'string' ? req.query.sheetNumber : undefined,
    });
    res.json({ success: true, data });
  });

  // إنشاء معاملة إرجاع (Pending) — لا ترجع الأوردر تلقائيا
  create = asyncHandler(async (req: Request, res: Response) => {
    const data = schemas.returnCreate.parse(req.body);
    try {
      const records = await returnService.create(data.orderIds, {
        reason: data.reason,
        notes: data.notes,
        by: req.user?.name,
      });
      auditFromReq(req, 'RETURN_CREATE', 'return', undefined, {
        reason: data.reason,
        count: records.length,
      });
      res.status(201).json({ success: true, data: records, message: 'تم إنشاء معاملة الإرجاع' });
    } catch (err) {
      return toError(res, err);
    }
  });

  // تنفيذ الإرجاع — يقلب حالة الأوردر الأصلي فقط، بلا أوردر ثانٍ
  complete = asyncHandler(async (req: Request, res: Response) => {
    const { id } = schemas.idParam.parse(req.params);
    try {
      const record = await returnService.complete(id, req.user?.name);
      auditFromReq(req, 'RETURN_COMPLETE', 'return', id, {});
      res.json({ success: true, data: record, message: 'تم تنفيذ الإرجاع' });
    } catch (err) {
      return toError(res, err);
    }
  });

  // إلغاء المعاملة — تبقى في السجل ويمكن إنشاء غيرها لاحقا
  cancel = asyncHandler(async (req: Request, res: Response) => {
    const { id } = schemas.idParam.parse(req.params);
    try {
      const record = await returnService.cancel(id, req.user?.name);
      auditFromReq(req, 'RETURN_CANCEL', 'return', id, {});
      res.json({ success: true, data: record, message: 'تم إلغاء معاملة الإرجاع' });
    } catch (err) {
      return toError(res, err);
    }
  });

  list = asyncHandler(async (req: Request, res: Response) => {
    const data = await returnService.list({
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      companyId: typeof req.query.companyId === 'string' ? req.query.companyId : undefined,
      orderId: typeof req.query.orderId === 'string' ? req.query.orderId : undefined,
    });
    res.json({ success: true, data });
  });
}

export const returnController = new ReturnController();
