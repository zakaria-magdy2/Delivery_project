import 'dotenv/config';
import path from 'path';
import { logger } from './logger';

// Load .env from server root
const dotenvResult = require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });
if (dotenvResult.error) {
  logger.warn('Warning: .env file not found, using environment variables');
}

// Dev fallback secrets are allowed ONLY in explicit development/test environments.
// Any other NODE_ENV (production, staging, blank in deployment, ...) must provide real secrets,
// otherwise the server refuses to boot instead of signing tokens with a public known key.
const nodeEnv = process.env.NODE_ENV || 'development';
const allowDevSecrets = nodeEnv === 'development' || nodeEnv === 'test';

// In dev: use fixed fallback secrets so tokens survive server restarts
const DEV_JWT_SECRET = 'dev-secret-key-change-in-production-2026';
const DEV_JWT_REFRESH_SECRET = 'dev-refresh-secret-change-in-production-2026';

// Validate critical env vars outside explicit dev/test
if (!allowDevSecrets) {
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

export const config = {
  port: parseInt(process.env.PORT || '3001', 10),
  nodeEnv,

  // Database
  databaseUrl: process.env.DATABASE_URL || 'file:./dev.db',

  // JWT - use env vars or fixed dev secrets (never random in dev)
  jwtSecret: process.env.JWT_SECRET || (allowDevSecrets ? DEV_JWT_SECRET : ''),
  jwtRefreshSecret: process.env.JWT_REFRESH_SECRET || (allowDevSecrets ? DEV_JWT_REFRESH_SECRET : ''),

  // CORS
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',

  // Pagination
  defaultPageSize: 50,
  maxPageSize: 100,
};

export default config;
