import { Request, Response, NextFunction } from 'express';
import { isProduction } from '../config/env';

// Trust proxy (for reverse proxies like nginx, Cloudflare)
// عدد القفزات الموثوقة من TRUST_PROXY_HOPS (الافتراضي 0 = لا ثقة بأي بروكسي).
// القيمة 0 تعني أن req.ip يساوي عنوان الـ socket دائما ولا تُقرأ هيدرز التوجيه.
export function getTrustProxyHops(): number {
  const raw = process.env.TRUST_PROXY_HOPS;
  const parsed = raw === undefined || raw === '' ? 0 : Number.parseInt(raw, 10);
  return Number.isNaN(parsed) || parsed < 0 ? 0 : parsed;
}

export function trustProxy(req: Request, _res: Response, next: NextFunction) {
  req.app.set('trust proxy', getTrustProxyHops());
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

  const hops = getTrustProxyHops();

  if (hops === 0) {
    // No trusted proxy: forwarding headers are client-writable and MUST NOT
    // be honored. Decide from the direct connection only.
    if (req.secure) {
      return next();
    }
    // Forwarding evidence exists but is untrusted (e.g. TLS-terminating proxy
    // ahead of us while hops=0): redirecting blindly would loop forever
    // (proxy keeps forwarding plain http), so pass through without redirect.
    const viaProxy =
      req.headers['x-forwarded-proto'] ||
      req.headers['x-forwarded-for'] ||
      req.headers['x-real-ip'] ||
      req.headers.forwarded;
    if (viaProxy) {
      return next();
    }
    return res.redirect(301, `https://${req.headers.host}${req.url}`);
  }

  // Trusted proxy configured: req.secure already reflects the proxy-resolved
  // scheme (Express honors X-Forwarded-Proto), so it is safe to enforce.
  if (req.secure) {
    return next();
  }

  return res.redirect(301, `https://${req.headers.host}${req.url}`);
}
