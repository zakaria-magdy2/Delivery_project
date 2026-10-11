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

/**
 * عنوان العميل من الـ socket فقط — لا تُقرأ أي هيدرز هنا إطلاقا.
 * الهيدرز (X-Forwarded-For وX-Real-IP) يكتبها العميل نفسه ولا تصلح مفتاح حظر.
 * ملاحظة: req.ip يعكس إعداد trust proxy، وهو 0 افتراضيا (انظر TRUST_PROXY_HOPS).
 */
export function getClientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

/** تطبيع اسم المستخدم لمفتاح الحظر فقط (لا يمس البحث في القاعدة — يبقى حساسا كما هو). */
export function normalizeUsername(username: string): string {
  return (username || '').trim().toLowerCase();
}

/** عناوين الحلقة المحلية بصيغها المختلفة — تُفحص من الـ socket الفعلي فقط. */
export function isLoopbackSocketAddress(address: string | undefined): boolean {
  if (!address) return false;
  const a = address.trim().toLowerCase();
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1' || a === 'localhost';
}

export function recordFailedLogin(ip: string, username: string): boolean {
  const key = `login:${ip}:${normalizeUsername(username)}`;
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
  failedAttempts.delete(`login:${ip}:${normalizeUsername(username)}`);
}

export function isLoginBlocked(ip: string, username: string): boolean {
  const key = `login:${ip}:${normalizeUsername(username)}`;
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
  // التخطي الكامل للتطوير والاختبار فقط — أي قيمة أخرى تعني التفعيل
  if (process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test') {
    return next();
  }

  // استثناء الحلقة المحلية يُحسب من getClientIp (أي req.ip بعد trust proxy)،
  // لا من الـ socket الخام: بروكسي على نفس الجهاز يجعل كل العملاء loopback
  // على مستوى الـ socket، فيُعفى الجميع خطأ. مع TRUST_PROXY_HOPS=0 يساوي
  // req.ip عنوان الـ socket فعليا، ومع بروكسي موثوق يعكس العميل الحقيقي.
  const ip = getClientIp(req);
  if (isLoopbackSocketAddress(ip)) {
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
