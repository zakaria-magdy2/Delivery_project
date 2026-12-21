import { Request, Response } from 'express';
import { financeLedgerService } from '../services/financeLedgerService';
import { schemas } from '../middleware/validation';
import { asyncHandler } from '../middleware/errorHandler';
import { AppError } from '../utils/errors';

export class FinanceLedgerController {
  // الدفتر المالي الموحد — قراءة فقط، نشاط الفترة منفصل عن الرصيد الحالي
  ledger = asyncHandler(async (req: Request, res: Response) => {
    const q = req.query;
    const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
    const data = schemas.ledgerQuery.parse({
      companyId: str(q.companyId),
      companyName: str(q.companyName),
      from: str(q.from),
      to: str(q.to),
    });
    try {
      const result = await financeLedgerService.ledger(data);
      res.json({ success: true, ...result });
    } catch (err) {
      if (err instanceof AppError) {
        res.status(err.statusCode).json({ success: false, error: err.message, code: err.code });
        return;
      }
      throw err;
    }
  });
}

export const financeLedgerController = new FinanceLedgerController();
