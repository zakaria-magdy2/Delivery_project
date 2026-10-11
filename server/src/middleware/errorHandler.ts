import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { AppError } from '../utils/errors';
import { logger } from '../config/logger';
import { isProduction } from '../config/env';

const isProd = isProduction;

// Async handler wrapper to catch async errors
export const asyncHandler = (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>) => {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
};

// Global error handler middleware
export const errorHandler = (err: Error, req: Request, res: Response, _next: NextFunction) => {
  logger.error(`${err.message}`, {
    path: req.path,
    method: req.method,
    stack: isProd ? undefined : err.stack,
  });

  // Prisma errors
  if (err.name === 'PrismaClientKnownRequestError') {
    const prismaErr = err as unknown as { code?: string; meta?: { target?: string[] } };
    if (prismaErr.code === 'P2002') {
      return res.status(409).json({
        success: false,
        error: isProd ? 'البيانات مكررة' : `البيانات مكررة في حقل "${prismaErr.meta?.target?.[0] || 'unknown'}"`,
        code: 'DUPLICATE_ENTRY',
      });
    }
    if (prismaErr.code === 'P2025') {
      return res.status(404).json({
        success: false,
        error: 'السجل غير موجود',
        code: 'NOT_FOUND',
      });
    }
    if (prismaErr.code === 'P2003') {
      return res.status(400).json({
        success: false,
        error: 'مرجع غير صالح',
        code: 'FOREIGN_KEY_ERROR',
      });
    }
  }

  // Zod validation errors (v3 and v4 shapes: .errors vs .issues)
  if (err instanceof z.ZodError || err.name === 'ZodError' || err.name === '$ZodError') {
    const zodErr = err as unknown as {
      errors?: Array<{ path: Array<string | number>; message: string }>;
      issues?: Array<{ path: Array<string | number>; message: string }>;
    };
    const issues = zodErr.issues ?? zodErr.errors ?? [];
    // In production: generic message only. In development: include field details.
    const details = isProd ? undefined : issues.map((e) => `${e.path.join('.')}: ${e.message}`);
    const response: Record<string, unknown> = {
      success: false,
      error: 'بيانات غير صالحة',
      code: 'VALIDATION_ERROR',
    };
    if (details) response.details = details;
    return res.status(400).json(response);
  }

  // Custom AppError
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({
      success: false,
      error: err.message,
      code: err.code,
    });
  }

  // Map known plain Error messages to proper status codes
  const authErrors: Record<string, { status: number; code: string }> = {
    'بيانات الدخول غير صحيحة': { status: 401, code: 'INVALID_CREDENTIALS' },
    'المستخدم موجود بالفعل': { status: 409, code: 'DUPLICATE_USER' },
    'توكن غير صالح': { status: 401, code: 'INVALID_TOKEN' },
    'المستخدم غير موجود أو غير نشط': { status: 401, code: 'USER_NOT_FOUND' },
    'كلمة المرور الحالية مطلوبة لأي تغيير': { status: 400, code: 'CURRENT_PASSWORD_REQUIRED' },
    'كلمة المرور الحالية غير صحيحة': { status: 400, code: 'WRONG_PASSWORD' },
  };

  if (authErrors[err.message]) {
    const mapped = authErrors[err.message];
    return res.status(mapped.status).json({
      success: false,
      error: err.message,
      code: mapped.code,
    });
  }

  // Default error — never leak stack trace or internal details in production
  return res.status(500).json({
    success: false,
    error: 'خطأ في الخادم',
    code: 'INTERNAL_ERROR',
  });
};

// 404 handler
export const notFoundHandler = (req: Request, res: Response) => {
  res.status(404).json({
    success: false,
    error: 'المسار غير موجود',
    code: 'NOT_FOUND',
  });
};
