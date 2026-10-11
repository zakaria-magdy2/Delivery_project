import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { nodeEnv, isProduction, allowDevSecrets } from './env';

describe('unified NODE_ENV resolution', () => {
  it('current test env is non-production test mode', () => {
    expect(nodeEnv).toBe('test');
    expect(isProduction).toBe(false);
    expect(allowDevSecrets).toBe(true);
  });

  it("empty NODE_ENV resolves to production (fail-closed)", async () => {
    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = '';
    vi.resetModules();
    const env = await import('./env');
    expect(env.nodeEnv).toBe('production');
    expect(env.isProduction).toBe(true);
    expect(env.allowDevSecrets).toBe(false);
    process.env.NODE_ENV = prevEnv;
    vi.resetModules();
  });

  it('explicit development/test keep dev behavior', async () => {
    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';
    vi.resetModules();
    const dev = await import('./env');
    expect(dev.nodeEnv).toBe('development');
    expect(dev.isProduction).toBe(false);
    expect(dev.allowDevSecrets).toBe(true);
    process.env.NODE_ENV = prevEnv;
    vi.resetModules();
  });
});
