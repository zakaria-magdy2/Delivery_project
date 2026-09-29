import 'dotenv/config';
import path from 'path';
import { logger } from './logger';

// Load .env from server root
const dotenvResult = require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });
if (dotenvResult.error) {
  logger.warn('Warning: .env file not found, using environment variables');
}

// Validate critical env vars in production
if (process.env.NODE_ENV === 'production') {
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET === 'your-super-secret-jwt-key-change-in-production') {
    throw new Error('❌ JWT_SECRET must be set in production');
  }
  if (!process.env.JWT_REFRESH_SECRET) {
    throw new Error('❌ JWT_REFRESH_SECRET must be set in production');
  }
  if (!process.env.DATABASE_URL) {
    throw new Error('❌ DATABASE_URL must be set in production');
  }
}

const isDev = process.env.NODE_ENV !== 'production';

// In dev: use fixed fallback secrets so tokens survive server restarts
const DEV_JWT_SECRET = 'dev-secret-key-change-in-production-2026';
const DEV_JWT_REFRESH_SECRET = 'dev-refresh-secret-change-in-production-2026';

export const config = {
  port: parseInt(process.env.PORT || '3001', 10),
  nodeEnv: process.env.NODE_ENV || 'development',

  // Database
  databaseUrl: process.env.DATABASE_URL || 'file:./dev.db',

  // JWT - use env vars or fixed dev secrets (never random in dev)
  jwtSecret: process.env.JWT_SECRET || (isDev ? DEV_JWT_SECRET : ''),
  jwtRefreshSecret: process.env.JWT_REFRESH_SECRET || (isDev ? DEV_JWT_REFRESH_SECRET : ''),

  // CORS
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',

  // Pagination
  defaultPageSize: 50,
  maxPageSize: 100,
};

export default config;
