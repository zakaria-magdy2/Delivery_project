import { Request, Response, NextFunction } from 'express';

// Trust proxy (for reverse proxies like nginx, Cloudflare)
// Set to true or specific number of proxies
export function trustProxy(req: Request, _res: Response, next: NextFunction) {
  // Trust first proxy (common for Docker/k8s setups)
  req.app.set('trust proxy', 1);
  next();
}

// Force HTTPS in production (when behind a reverse proxy)
export function httpsEnforcement(req: Request, res: Response, next: NextFunction) {
  // Skip in development or test
  if (process.env.NODE_ENV !== 'production') {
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
