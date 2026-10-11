import { Request, Response } from 'express';
import { reportingService } from '../services/reportingService';
import { schemas } from '../middleware/validation';
import { asyncHandler } from '../middleware/errorHandler';

function toFilter(data: { from: string; to: string; companyId?: string; companyName?: string; sheetNumber?: string }) {
  return {
    from: data.from,
    to: data.to,
    companyId: data.companyId,
    companyName: data.companyName,
    sheetNumber: data.sheetNumber,
  };
}

export class ReportingController {
  // كشف حساب يومي/فتري — تقرير قراءة فقط (kind: report, finalized: false)، لا ينشئ أي قيد مالي
  accounting = asyncHandler(async (req: Request, res: Response) => {
    try {
      const data = schemas.reportRange.parse(req.body);
      const result = await reportingService.accountingSummary(toFilter(data));
      res.json({ success: true, ...result });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'فشل التقرير المحاسبي';
      res.status(400).json({ success: false, error: message, code: 'REPORT_ERROR' });
    }
  });

  // أداء الشركات — تقرير قراءة فقط بنفس الفلاتر ونفس البيانات الموحدة
  performance = asyncHandler(async (req: Request, res: Response) => {
    try {
      const data = schemas.reportRange.parse(req.body);
      const result = await reportingService.performanceSummary(toFilter(data));
      res.json({ success: true, ...result });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'فشل تقرير الأداء';
      res.status(400).json({ success: false, error: message, code: 'REPORT_ERROR' });
    }
  });
}

export const reportingController = new ReportingController();
