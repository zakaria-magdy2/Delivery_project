import { Request, Response, NextFunction } from 'express';

export const ensureJsonBody = (req: Request, _res: Response, next: NextFunction) => {
  // Verify Content-Type header
  if (!req.is('application/json')) {
    return _res.status(400).json({
      success: false,
      error: 'يجب إرسال الطلب بصيغة JSON',
      code: 'INVALID_CONTENT_TYPE',
    });
  }
  // Ensure body is parsed and not empty
  if (!req.body || Object.keys(req.body).length === 0) {
    return _res.status(400).json({
      success: false,
      error: 'الطلب لا يحتوي على بيانات JSON صالحة',
      code: 'EMPTY_BODY',
    });
  }
  next();
};
