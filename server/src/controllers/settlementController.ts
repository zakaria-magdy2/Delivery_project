import { Request, Response } from 'express';
import { settlementService, closeErrorInfo } from '../services/settlementService';
import { schemas } from '../middleware/validation';
import { asyncHandler } from '../middleware/errorHandler';
import { auditFromReq } from '../services/auditService';

function resolveSheets(data: { sheetNumber?: string; sheetNumbers?: string[] }): string[] {
  const list = [...(data.sheetNumbers || [])];
  if (data.sheetNumber && !list.includes(data.sheetNumber)) list.push(data.sheetNumber);
  return list;
}

export class SettlementController {
  // معاينة محسوبة بدون أي تغيير — تجميع حسب الشركة
  preview = asyncHandler(async (req: Request, res: Response) => {
    const data = schemas.settlementScope.parse(req.body);
    const result = await settlementService.preview({
      sheetNumbers: resolveSheets(data),
      companyId: data.companyId,
      companyName: data.companyName,
    });
    res.json({ success: true, ...result });
  });

  // تقفيل شركة داخل شيتات محددة — سجل مستقل لكل (شيت + شركة)
  close = asyncHandler(async (req: Request, res: Response) => {
    const data = schemas.settlementScope.parse(req.body);
    const sheetNumbers = resolveSheets(data);
    if (sheetNumbers.length === 0) {
      res.status(400).json({ success: false, error: 'حدد شيتا واحدا على الأقل للتقفيل', code: 'VALIDATION_ERROR' });
      return;
    }
    try {
      const result = await settlementService.close(
        { sheetNumbers, companyId: data.companyId, companyName: data.companyName },
        req.user?.name
      );
      auditFromReq(req, 'SETTLE', 'settlement', undefined, {
        companyId: data.companyId,
        companyName: data.companyName,
        sheets: sheetNumbers,
        records: result.records.length,
      });
      // نجاح كامل → 201 بنفس الشكل القديم (+results/errors للتوسع).
      // نجاح جزئي (دفعة متعددة) → 200 مع تفاصيل كل شيت.
      if (result.errors.length === 0) {
        res.status(201).json({ success: true, ...result, message: 'تم تقفيل حساب الشركة بنجاح' });
        return;
      }
      res.status(200).json({
        success: true,
        ...result,
        message: `تم تقفيل ${result.records.length} سجل مع ${result.errors.length} أخطاء — راجع تفاصيل كل شيت`,
      });
    } catch (err) {
      // نطاق الشيت الواحد يرمي (السلوك القديم) — يُترجم عبر نفس المترجم الموحد
      const info = closeErrorInfo(err);
      res.status(info.status).json({ success: false, error: info.message, code: info.code });
    }
  });

  // سجل التقفيلات
  list = asyncHandler(async (req: Request, res: Response) => {
    const data = await settlementService.list({
      sheetNumber: typeof req.query.sheetNumber === 'string' ? req.query.sheetNumber : undefined,
      companyId: typeof req.query.companyId === 'string' ? req.query.companyId : undefined,
    });
    res.json({ success: true, data });
  });
}

export const settlementController = new SettlementController();
