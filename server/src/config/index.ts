import 'dotenv/config';
import path from 'path';
import { logger } from './logger';

// Load .env from server root
const dotenvResult = require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });
if (dotenvResult.error) {
  logger.warn('Warning: .env file not found, using environment variables');
}

// Fail-closed: blank NODE_ENV means production. Dev fallback secrets are allowed
// ONLY when NODE_ENV is explicitly 'development' or 'test'. Anything else must
// provide real secrets, otherwise the server refuses to boot instead of signing
// tokens with a publicly known key.
const nodeEnv = process.env.NODE_ENV ?? 'production';
const allowDevSecrets = nodeEnv === 'development' || nodeEnv === 'test';

// In dev: use fixed fallback secrets so tokens survive server restarts
const DEV_JWT_SECRET = 'dev-secret-key-change-in-production-2026';
const DEV_JWT_REFRESH_SECRET = 'dev-refresh-secret-change-in-production-2026';
const KNOWN_PLACEHOLDER = 'your-super-secret-jwt-key-change-in-production';

// Validate critical env vars outside explicit dev/test (values only — never logged).
// Exported for unit tests; called once at module load below.
export function assertProductionSecrets(nodeEnv: string, env: NodeJS.ProcessEnv): void {
  if (nodeEnv === 'development' || nodeEnv === 'test') return;
  const jwt = env.JWT_SECRET || '';
  const refresh = env.JWT_REFRESH_SECRET || '';
  const weak =
    jwt.length < 32 ||
    refresh.length < 32 ||
    jwt === refresh ||
    jwt === DEV_JWT_SECRET ||
    refresh === DEV_JWT_REFRESH_SECRET ||
    jwt === KNOWN_PLACEHOLDER ||
    refresh === KNOWN_PLACEHOLDER;
  if (weak) {
    throw new Error('❌ JWT_SECRET and JWT_REFRESH_SECRET must be set to distinct values of at least 32 characters (not dev/placeholder values)');
  }
  if (!env.DATABASE_URL) {
    throw new Error('❌ DATABASE_URL must be set in production');
  }
}

assertProductionSecrets(nodeEnv, process.env);

export const config = {
  port: parseInt(process.env.PORT || '3001', 10),
  nodeEnv,

  // Database — no SQLite fallback: Prisma reads DATABASE_URL directly from the
  // environment, and config.databaseUrl was dead code ('file:./dev.db' remnant).
  databaseUrl: process.env.DATABASE_URL || '',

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
