import { Request, Response } from 'express';
import { exchangeService } from '../services/exchangeService';
import { schemas, firstParam } from '../middleware/validation';
import { asyncHandler } from '../middleware/errorHandler';
import { auditFromReq } from '../services/auditService';
import { AppError } from '../utils/errors';

export class ExchangeController {
  create = asyncHandler(async (req: Request, res: Response) => {
    const data = schemas.exchangeCreate.parse(req.body);
    try {
      const record = await exchangeService.create(data, req.user?.name);
      auditFromReq(req, 'EXCHANGE_CREATE', 'exchange_return', String(record.id), {
        rBillNumber: record.rBillNumber,
        returnAmount: record.returnAmount,
      });
      res.status(201).json({ success: true, data: record, message: 'تم تسجيل بند الإرجاع (r) — بضاعة للشركة، ليس تحصيلا ولا عمولة' });
    } catch (err) {
      if (err instanceof AppError) {
        res.status(err.statusCode).json({ success: false, error: err.message, code: err.code });
        return;
      }
      throw err;
    }
  });

  resolve = asyncHandler(async (req: Request, res: Response) => {
    const data = schemas.exchangeResolve.parse(req.body);
    try {
      const record = await exchangeService.resolve(firstParam(req.params.id), data.to, req.user?.name, data.note);
      auditFromReq(req, 'EXCHANGE_RESOLVE', 'exchange_return', String(record.id), { to: data.to });
      res.json({ success: true, data: record, message: 'تمت تسوية بند الإرجاع' });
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
      const record = await exchangeService.get(firstParam(req.params.id));
      res.json({ success: true, data: record });
    } catch (err) {
      if (err instanceof AppError) {
        res.status(err.statusCode).json({ success: false, error: err.message, code: err.code });
        return;
      }
      throw err;
    }
  });

  lookup = asyncHandler(async (req: Request, res: Response) => {
    const q = req.query;
    const bill = typeof q.bill === 'string' ? q.bill : '';
    try {
      const result = await exchangeService.lookup(bill);
      res.json({ success: true, ...result });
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
      const rows = await exchangeService.list({ status: str(q.status) });
      res.json({ success: true, data: rows });
    } catch (err) {
      if (err instanceof AppError) {
        res.status(err.statusCode).json({ success: false, error: err.message, code: err.code });
        return;
      }
      throw err;
    }
  });
}

export const exchangeController = new ExchangeController();
