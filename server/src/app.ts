import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import compression from 'compression';
import { config } from './config';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { loginBlockMiddleware } from './middleware/loginProtection';
import { httpsEnforcement, trustProxy } from './middleware/https';
import routes from './routes';

const app = express();

// Trust proxy (for reverse proxies like nginx, Docker)
app.use(trustProxy);

// HTTPS enforcement in production
app.use(httpsEnforcement);

// Security headers — API server so CSP is permissive (no HTML served), but all other headers active
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:', 'blob:'],
      connectSrc: ["'self'"],
      fontSrc: ["'self'"],
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"],
    },
  },
  crossOriginEmbedderPolicy: false,
}));

// Compression
app.use(compression());

// CORS
app.use(cors({
  origin: config.corsOrigin,
  credentials: true,
}));

// Body parsing
app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true, limit: '5mb' }));

// Rate limit for auth endpoints
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: process.env.NODE_ENV === 'production' ? 100 : 1000,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'تم تجاوز الحد المسموح لمحاولة تسجيل الدخول' },
  skip: (req) => {
    const ip = req.ip || req.socket.remoteAddress || '';
    return ip === '127.0.0.1' || ip === '::1' || ip.includes('localhost') || process.env.NODE_ENV !== 'production';
  },
});
app.use('/api/auth/login', authLimiter, loginBlockMiddleware);
app.use('/api/auth/register', authLimiter);
app.use('/api/auth/refresh', authLimiter);

// Global rate limit - 1000 requests per 15 minutes (production only,
// localhost/development is skipped so local use never gets locked out)
const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 1000,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'تم تجاوز الحد المسموح من الطلبات' },
  skip: (req) => {
    const ip = req.ip || req.socket.remoteAddress || '';
    return (
      ip === '127.0.0.1' ||
      ip === '::1' ||
      ip.includes('localhost') ||
      process.env.NODE_ENV !== 'production'
    );
  },
});
app.use('/api', globalLimiter);

// Routes
app.use('/api', routes);

// 404 handler
app.use(notFoundHandler);

// Error handler
app.use(errorHandler);

export default app;
