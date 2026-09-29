import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config';
import { prisma } from '../config/database';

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

// Simple in-memory user cache (TTL: 60 seconds) to avoid DB hit on every request
const userCache = new Map<string, { user: { id: string; name: string; email?: string; role: string }; expiresAt: number }>();
const USER_CACHE_TTL = 60 * 1000; // 60 seconds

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
    select: { id: true, name: true, email: true, role: true, isActive: true }
  });

  if (!user || !user.isActive) {
    userCache.delete(id);
    return null;
  }

  const userData = {
    id: user.id,
    name: user.name,
    email: user.email || undefined,
    role: user.role
  };

  userCache.set(id, { user: userData, expiresAt: Date.now() + USER_CACHE_TTL });
  return userData;
};

export const authMiddleware = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new Error('غير مصرح - لا يوجد توكن');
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
    };

    // Reject refresh tokens used as access tokens
    if (decoded.type === 'refresh') {
      throw new Error('توكن غير صالح');
    }

    // Verify user still exists and is active (cached)
    const user = await getCachedUser(decoded.id);

    if (!user) {
      throw new Error('المستخدم غير موجود أو غير نشط');
    }

    req.user = user;

    next();
  } catch (error) {
    res.status(401).json({
      success: false,
      error: error instanceof Error ? error.message : 'غير مصرح',
      code: 'UNAUTHORIZED'
    });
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
