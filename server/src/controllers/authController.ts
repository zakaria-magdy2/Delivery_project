import { Request, Response } from 'express';
import { authService } from '../services/authService';
import { schemas } from '../middleware/validation';
import { asyncHandler } from '../middleware/errorHandler';
import { recordFailedLogin, clearFailedLogins, getClientIp } from '../middleware/loginProtection';
import { auditFromReq } from '../services/auditService';
import { z } from 'zod';

const loginSchema = z.object({
  name: z.string().min(1),
  password: z.string().min(1),
});

const registerSchema = z.object({
  name: z.string().min(2).max(50),
  email: z.string().email().optional(),
  password: z.string().min(6),
});

const refreshTokenSchema = z.object({
  refreshToken: z.string().min(1),
});

const updateProfileSchema = z.object({
  name: z.string().min(2).max(50).optional(),
  email: z.string().email().optional(),
  currentPassword: z.string().optional(),
  newPassword: z.string().min(6).optional(),
});

export class AuthController {
  register = asyncHandler(async (req: Request, res: Response) => {
    const data = registerSchema.parse(req.body);
    const result = await authService.register(data as { name: string; email?: string; password: string });
    auditFromReq(req, 'REGISTER', 'user', result.user.id, { name: result.user.name });
    res.status(201).json({ success: true, ...result, message: 'تم إنشاء الحساب بنجاح' });
  });

  login = asyncHandler(async (req: Request, res: Response) => {
    const data = loginSchema.parse(req.body);
    const ip = getClientIp(req);

    try {
      const result = await authService.login(data.name, data.password);
      clearFailedLogins(ip, data.name);
      auditFromReq(req, 'LOGIN', 'user', result.user.id, { name: data.name });
      res.json({ success: true, ...result });
    } catch (err) {
      const locked = recordFailedLogin(ip, data.name);
      if (locked) {
        res.status(429).json({
          success: false,
          error: 'تم حظر هذا الحساب مؤقتاً بسبب محاولات دخول كثيرة. حاول مرة أخرى بعد 30 دقيقة',
          code: 'ACCOUNT_LOCKED',
        });
      } else {
        throw err;
      }
    }
  });

  refreshToken = asyncHandler(async (req: Request, res: Response) => {
    const { refreshToken } = refreshTokenSchema.parse(req.body);
    const tokens = await authService.refreshToken(refreshToken);
    res.json({ success: true, tokens });
  });

  getProfile = asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) {
      return res.status(401).json({ success: false, error: 'غير مصرح' });
    }
    const user = await authService.getProfile(req.user.id);
    res.json({ success: true, user, data: user });
  });

  updateProfile = asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) {
      return res.status(401).json({ success: false, error: 'غير مصرح' });
    }
    const data = updateProfileSchema.parse(req.body);
    const result = await authService.updateProfile(req.user.id, data);
    // Same shape as before ({ data: user }); fresh tokens are added ONLY on
    // password change so the caller session survives tokenVersion rotation.
    res.json({
      success: true,
      data: result.user,
      ...('tokens' in result && result.tokens ? { tokens: result.tokens } : {}),
      message: 'تم تحديث الملف الشخصي',
    });
  });
}

export const authController = new AuthController();
