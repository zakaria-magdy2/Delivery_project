import { describe, it, expect } from 'vitest';
import { assertProductionSecrets } from './index';

const STRONG_A = 'a'.repeat(32);
const STRONG_B = 'b'.repeat(32);

describe('config fail-closed secret validation', () => {
  it('allows anything in explicit development/test', () => {
    expect(() => assertProductionSecrets('development', {})).not.toThrow();
    expect(() => assertProductionSecrets('test', {})).not.toThrow();
  });

  it('rejects missing/short/equal secrets outside dev/test', () => {
    expect(() => assertProductionSecrets('production', {})).toThrow();
    expect(() => assertProductionSecrets('staging', {})).toThrow();
    expect(() =>
      assertProductionSecrets('production', { JWT_SECRET: 'short', JWT_REFRESH_SECRET: STRONG_B })
    ).toThrow();
    expect(() =>
      assertProductionSecrets('production', { JWT_SECRET: STRONG_A, JWT_REFRESH_SECRET: STRONG_A })
    ).toThrow();
  });

  it('rejects dev and placeholder values outside dev/test', () => {
    expect(() =>
      assertProductionSecrets('production', {
        JWT_SECRET: 'dev-secret-key-change-in-production-2026',
        JWT_REFRESH_SECRET: STRONG_B,
        DATABASE_URL: 'postgresql://x',
      })
    ).toThrow();
    expect(() =>
      assertProductionSecrets('production', {
        JWT_SECRET: 'your-super-secret-jwt-key-change-in-production',
        JWT_REFRESH_SECRET: STRONG_B,
        DATABASE_URL: 'postgresql://x',
      })
    ).toThrow();
  });

  it('rejects missing DATABASE_URL outside dev/test', () => {
    expect(() =>
      assertProductionSecrets('production', { JWT_SECRET: STRONG_A, JWT_REFRESH_SECRET: STRONG_B })
    ).toThrow();
  });

  it('accepts strong distinct secrets with DATABASE_URL', () => {
    expect(() =>
      assertProductionSecrets('production', {
        JWT_SECRET: STRONG_A,
        JWT_REFRESH_SECRET: STRONG_B,
        DATABASE_URL: 'postgresql://x',
      })
    ).not.toThrow();
  });

  it('blank NODE_ENV defaults to production (fail-closed)', () => {
    const rawEnv: { NODE_ENV?: string } = {};
    const nodeEnv = rawEnv.NODE_ENV ?? 'production';
    expect(nodeEnv).toBe('production');
    expect(() => assertProductionSecrets(nodeEnv, {})).toThrow();
  });
});
