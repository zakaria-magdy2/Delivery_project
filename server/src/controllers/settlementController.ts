import { Request, Response } from 'express';
import { settlementService } from '../services/settlementService';
import { schemas } from '../middleware/validation';
import { asyncHandler } from '../middleware/errorHandler';
import { auditFromReq } from '../services/auditService';
import { AppError } from '../utils/errors';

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
      res.status(201).json({ success: true, ...result, message: 'تم تقفيل حساب الشركة بنجاح' });
    } catch (err) {
      // أخطاء الشغل المهيكلة (مثل STALE_PREVIEW) تمر بحالتها وكودها كما هي
      if (err instanceof AppError) {
        res.status(err.statusCode).json({ success: false, error: err.message, code: err.code });
        return;
      }
      const message = err instanceof Error ? err.message : 'فشل التقفيل';
      // سباق تقفيل متزامن: قيد القاعدة الفريد يرفض الثاني — يُترجم لنفس كود التكرار
      const isUniqueViolation =
        (err as { code?: string }).code === 'P2002' || message.includes('settlements_scope_key');
      const already = message.includes('من قبل') || isUniqueViolation;
      res.status(already ? 409 : 400).json({
        success: false,
        error: isUniqueViolation && !message.includes('من قبل')
          ? 'تم تقفيل هذه الشركة لهذا الشيت من قبل — لا يمكن التقفيل مرتين'
          : message,
        code: already ? 'ALREADY_SETTLED' : 'SETTLEMENT_ERROR',
      });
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
