import { Request, Response, NextFunction } from 'express';
import { logger } from '../config/logger';

interface LoginAttempt {
  count: number;
  firstAttemptAt: number;
  lastAttemptAt: number;
  blockedUntil?: number;
}

// In-memory store for failed login attempts
const failedAttempts = new Map<string, LoginAttempt>();

const MAX_FAILED_ATTEMPTS = 10;
const WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const LOCKOUT_MS = 30 * 60 * 1000; // 30 minutes lockout after max attempts

// Prune old entries every 5 minutes
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of failedAttempts) {
    if (entry.blockedUntil && entry.blockedUntil < now) {
      failedAttempts.delete(key);
    } else if (now - entry.firstAttemptAt > WINDOW_MS * 2) {
      failedAttempts.delete(key);
    }
  }
}, 5 * 60 * 1000).unref();

function getClientIp(req: Request): string {
  return (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim()
    || req.headers['x-real-ip'] as string
    || req.socket.remoteAddress
    || 'unknown';
}

export function recordFailedLogin(ip: string, username: string): boolean {
  const key = `login:${ip}:${username}`;
  const now = Date.now();
  const existing = failedAttempts.get(key);

  if (existing) {
    // Reset window if enough time has passed
    if (now - existing.firstAttemptAt > WINDOW_MS) {
      existing.count = 1;
      existing.firstAttemptAt = now;
      existing.lastAttemptAt = now;
      existing.blockedUntil = undefined;
    } else {
      existing.count++;
      existing.lastAttemptAt = now;

      if (existing.count >= MAX_FAILED_ATTEMPTS) {
        existing.blockedUntil = now + LOCKOUT_MS;
        logger.warn(`Account locked: ${MAX_FAILED_ATTEMPTS} failed attempts`, {
          ip, username, lockoutMinutes: LOCKOUT_MS / 60000,
        });
        return true; // locked
      }
    }
  } else {
    failedAttempts.set(key, {
      count: 1,
      firstAttemptAt: now,
      lastAttemptAt: now,
    });
  }

  return false; // not locked
}

export function clearFailedLogins(ip: string, username: string): void {
  failedAttempts.delete(`login:${ip}:${username}`);
}

export function isLoginBlocked(ip: string, username: string): boolean {
  const key = `login:${ip}:${username}`;
  const entry = failedAttempts.get(key);
  if (!entry) return false;

  const now = Date.now();

  // Check if lockout has expired
  if (entry.blockedUntil && entry.blockedUntil < now) {
    failedAttempts.delete(key);
    return false;
  }

  if (entry.blockedUntil && entry.blockedUntil >= now) {
    return true;
  }

  // Check if too many attempts in window
  if (now - entry.firstAttemptAt <= WINDOW_MS && entry.count >= MAX_FAILED_ATTEMPTS) {
    entry.blockedUntil = now + LOCKOUT_MS;
    return true;
  }

  return false;
}

export function loginBlockMiddleware(req: Request, res: Response, next: NextFunction) {
  if (process.env.NODE_ENV !== 'production') {
    return next();
  }

  const ip = getClientIp(req);
  if (ip === '127.0.0.1' || ip === '::1' || ip.includes('localhost')) {
    return next();
  }

  const username = (req.body as unknown as { name?: string } | undefined)?.name || 'unknown';

  if (isLoginBlocked(ip, username)) {
    logger.warn('Blocked login attempt', { ip, username });
    return res.status(429).json({
      success: false,
      error: 'تم حظر هذا الحساب مؤقتاً بسبب محاولات دخول كثيرة. حاول مرة أخرى بعد 30 دقيقة',
      code: 'ACCOUNT_LOCKED',
    });
  }

  next();
}
