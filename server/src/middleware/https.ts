import { Request, Response, NextFunction } from 'express';
import { isProduction } from '../config/env';

// Trust proxy (for reverse proxies like nginx, Cloudflare)
// عدد القفزات الموثوقة من TRUST_PROXY_HOPS (الافتراضي 0 = لا ثقة بأي بروكسي).
// القيمة 0 تعني أن req.ip يساوي عنوان الـ socket دائما ولا تُقرأ هيدرز التوجيه.
export function trustProxy(req: Request, _res: Response, next: NextFunction) {
  const raw = process.env.TRUST_PROXY_HOPS;
  const parsed = raw === undefined || raw === '' ? 0 : Number.parseInt(raw, 10);
  const hops = Number.isNaN(parsed) || parsed < 0 ? 0 : parsed;
  req.app.set('trust proxy', hops);
  next();
}

// Force HTTPS in production (when behind a reverse proxy)
export function httpsEnforcement(req: Request, res: Response, next: NextFunction) {
  // Skip unless explicitly production
  if (!isProduction) {
    return next();
  }

  // Never enforce HTTPS on localhost, 127.0.0.1, or local IP addresses
  const host = (req.headers.host || req.hostname || '').toLowerCase();
  if (
    host.includes('localhost') ||
    host.startsWith('127.') ||
    host.startsWith('192.168.') ||
    host.startsWith('10.') ||
    host.startsWith('172.16.') ||
    host.includes('::1')
  ) {
    return next();
  }

  // Check if the request was forwarded over HTTPS by a proxy
  const proto = req.headers['x-forwarded-proto'];
  if (proto && proto !== 'https') {
    return res.redirect(301, `https://${req.headers.host}${req.url}`);
  }

  // Check for direct HTTPS
  if (req.secure) {
    return next();
  }

  next();
}
