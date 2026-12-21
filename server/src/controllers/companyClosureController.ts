import { Request, Response } from 'express';
import { companyClosureService } from '../services/companyClosureService';
import { schemas, firstParam } from '../middleware/validation';
import { asyncHandler } from '../middleware/errorHandler';
import { auditFromReq } from '../services/auditService';
import { AppError } from '../utils/errors';

export class CompanyClosureController {
  eligible = asyncHandler(async (req: Request, res: Response) => {
    const data = schemas.closureEligible.parse(req.body);
    try {
      const result = await companyClosureService.eligible(data);
      res.json({ success: true, ...result });
    } catch (err) {
      if (err instanceof AppError) {
        res.status(err.statusCode).json({ success: false, error: err.message, code: err.code });
        return;
      }
      throw err;
    }
  });

  preview = asyncHandler(async (req: Request, res: Response) => {
    const data = schemas.closurePreview.parse(req.body);
    try {
      const result = await companyClosureService.preview(data);
      res.json({ success: true, ...result });
    } catch (err) {
      if (err instanceof AppError) {
        res.status(err.statusCode).json({ success: false, error: err.message, code: err.code });
        return;
      }
      throw err;
    }
  });

  create = asyncHandler(async (req: Request, res: Response) => {
    const data = schemas.closureCreate.parse(req.body);
    try {
      const result = await companyClosureService.create(data, req.user?.name);
      const closure = result.closure as Record<string, unknown>;
      auditFromReq(req, 'CLOSURE_CREATE', 'company_closure', String(closure.id), {
        companyName: closure.companyName,
        ordersCount: closure.ordersCount,
        companyNet: closure.companyNet,
      });
      res.status(201).json({ success: true, ...result, message: 'تم إنشاء إقفال الشركة بنجاح' });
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
      const record = await companyClosureService.get(firstParam(req.params.id));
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
    const rows = await companyClosureService.list({
      companyId: str(q.companyId),
      companyName: str(q.companyName),
      status: str(q.status),
    });
    res.json({ success: true, data: rows });
  });

  account = asyncHandler(async (req: Request, res: Response) => {
    const data = schemas.supplyEligible.parse(req.body);
    try {
      const result = await companyClosureService.account(data);
      res.json({ success: true, ...result });
    } catch (err) {
      if (err instanceof AppError) {
        res.status(err.statusCode).json({ success: false, error: err.message, code: err.code });
        return;
      }
      throw err;
    }
  });

  statement = asyncHandler(async (req: Request, res: Response) => {
    const data = schemas.supplyEligible.parse(req.body);
    try {
      const result = await companyClosureService.statement(data);
      res.json({ success: true, ...result });
    } catch (err) {
      if (err instanceof AppError) {
        res.status(err.statusCode).json({ success: false, error: err.message, code: err.code });
        return;
      }
      throw err;
    }
  });

  void = asyncHandler(async (req: Request, res: Response) => {
    const data = schemas.closureVoid.parse(req.body);
    try {
      const record = await companyClosureService.void(firstParam(req.params.id), data.reason, req.user?.name);
      auditFromReq(req, 'CLOSURE_VOID', 'company_closure', String(record.id), { reason: data.reason });
      res.json({ success: true, data: record, message: 'تم إبطال الإقفال وأُخرجت أوردراته' });
    } catch (err) {
      if (err instanceof AppError) {
        res.status(err.statusCode).json({ success: false, error: err.message, code: err.code });
        return;
      }
      throw err;
    }
  });
}

export const companyClosureController = new CompanyClosureController();
