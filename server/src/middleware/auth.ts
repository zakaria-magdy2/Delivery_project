import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config';
import { prisma } from '../config/database';
import { AppError } from '../utils/errors';

// Extend Request type to include user
declare global {
  namespace Express {
    interface Request {
      user?: {
        id: string;
        name: string;
        email?: string;
        role: string;
      };
    }
  }
}

// Simple in-memory user cache (TTL: 60 seconds) to avoid DB hit on every request.
// tokenVersion is cached too so access tokens die immediately on password change/theft.
type CachedUser = { id: string; name: string; email?: string; role: string; tokenVersion: number };
const userCache = new Map<string, { user: CachedUser; expiresAt: number }>();
const USER_CACHE_TTL = 60 * 1000; // 60 seconds

/** Drop a cached user immediately (password change, refresh-theft, disable, role change). */
export function invalidateUserCache(userId: string): void {
  userCache.delete(userId);
}

// Prune expired entries every 5 minutes to prevent memory leak
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of userCache) {
    if (entry.expiresAt <= now) userCache.delete(key);
  }
}, 5 * 60 * 1000).unref();

const getCachedUser = async (id: string) => {
  const cached = userCache.get(id);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.user;
  }

  const user = await prisma.user.findUnique({
    where: { id },
    select: { id: true, name: true, email: true, role: true, isActive: true, tokenVersion: true }
  });

  if (!user || !user.isActive) {
    userCache.delete(id);
    return null;
  }

  const userData: CachedUser = {
    id: user.id,
    name: user.name,
    email: user.email || undefined,
    role: user.role,
    tokenVersion: user.tokenVersion,
  };

  userCache.set(id, { user: userData, expiresAt: Date.now() + USER_CACHE_TTL });
  return userData;
};

export const authMiddleware = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new AppError('غير مصرح - لا يوجد توكن', 401, 'UNAUTHORIZED');
    }

    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, config.jwtSecret, {
      algorithms: ['HS256'],
    }) as {
      id: string;
      name: string;
      email?: string;
      role: string;
      type?: string;
      tokenVersion?: number;
    };

    // Reject refresh tokens used as access tokens
    if (decoded.type === 'refresh') {
      throw new AppError('توكن غير صالح', 401, 'UNAUTHORIZED');
    }

    // Verify user still exists and is active (cached)
    const user = await getCachedUser(decoded.id);

    if (!user) {
      throw new AppError('المستخدم غير موجود أو غير نشط', 401, 'UNAUTHORIZED');
    }

    // Access tokens die on password change / refresh-theft: any version
    // mismatch — or a token carrying no version at all — is rejected.
    if (decoded.tokenVersion === undefined || decoded.tokenVersion !== user.tokenVersion) {
      throw new AppError('توكن غير صالح', 401, 'UNAUTHORIZED');
    }

    req.user = user;

    next();
  } catch (error) {
    // Auth failures keep the exact 401 shape the frontend relies on.
    if (error instanceof AppError) {
      return res.status(error.statusCode).json({
        success: false,
        error: error.message,
        code: error.code,
      });
    }
    // Invalid/expired JWT — generic message, no details leaked.
    // (TokenExpiredError extends JsonWebTokenError, so one check covers both.)
    if (error instanceof jwt.JsonWebTokenError) {
      return res.status(401).json({
        success: false,
        error: 'توكن غير صالح',
        code: 'UNAUTHORIZED',
      });
    }
    // Anything else (Prisma/DB, programming errors) is NOT an auth failure —
    // forward to errorHandler for a 500 without leaking internals.
    return next(error);
  }
};

// Role-based access control
export const requireRole = (...roles: string[]) => {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        error: 'غير مصرح',
        code: 'UNAUTHORIZED'
      });
    }

    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        error: 'ليس لديك صلاحية للوصول',
        code: 'FORBIDDEN'
      });
    }

    next();
  };
};
