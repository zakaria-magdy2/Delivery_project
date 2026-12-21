import { Request, Response } from 'express';
import { supplyPaymentService } from '../services/supplyPaymentService';
import { schemas, firstParam } from '../middleware/validation';
import { asyncHandler } from '../middleware/errorHandler';
import { auditFromReq } from '../services/auditService';
import { AppError } from '../utils/errors';

export class SupplyPaymentController {
  create = asyncHandler(async (req: Request, res: Response) => {
    const data = schemas.paymentCreate.parse(req.body);
    try {
      const result = await supplyPaymentService.create(data, req.user?.name);
      const payment = result.payment as Record<string, unknown>;
      auditFromReq(req, 'PAYMENT_CREATE', 'supply_payment', String(payment.id), {
        closureId: payment.closureId,
        direction: payment.direction,
        amount: payment.amount,
      });
      res.status(201).json({ success: true, ...result, message: 'تم تسجيل الدفعة بنجاح' });
    } catch (err) {
      if (err instanceof AppError) {
        res.status(err.statusCode).json({ success: false, error: err.message, code: err.code });
        return;
      }
      throw err;
    }
  });

  balance = asyncHandler(async (req: Request, res: Response) => {
    try {
      const result = await supplyPaymentService.balance(firstParam(req.params.closureId));
      res.json({ success: true, data: result });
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
    const rows = await supplyPaymentService.list({
      closureId: str(q.closureId),
      companyId: str(q.companyId),
      companyName: str(q.companyName),
      status: str(q.status),
    });
    res.json({ success: true, data: rows });
  });

  void = asyncHandler(async (req: Request, res: Response) => {
    const data = schemas.paymentVoid.parse(req.body);
    try {
      const result = await supplyPaymentService.void(firstParam(req.params.id), data.reason, req.user?.name);
      auditFromReq(req, 'PAYMENT_VOID', 'supply_payment', String((result.payment as Record<string, unknown>).id), { reason: data.reason });
      res.json({ success: true, ...result, message: 'تم إبطال الدفعة وأُخرجت من الأرصدة' });
    } catch (err) {
      if (err instanceof AppError) {
        res.status(err.statusCode).json({ success: false, error: err.message, code: err.code });
        return;
      }
      throw err;
    }
  });
}

export const supplyPaymentController = new SupplyPaymentController();
