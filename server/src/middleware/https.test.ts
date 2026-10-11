import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import type { Request, Response } from 'express';
import { httpsEnforcement } from './https';

function mockReq(opts: {
  host?: string;
  secure?: boolean;
  headers?: Record<string, string>;
  url?: string;
}): Request {
  return {
    headers: { host: opts.host || 'example.com', ...(opts.headers || {}) },
    hostname: opts.host || 'example.com',
    secure: opts.secure ?? false,
    url: opts.url || '/x',
    socket: { remoteAddress: '203.0.113.7' },
  } as unknown as Request;
}

function mockRes(): Response & { redirected?: { code: number; url: string } } {
  const res = {
    redirected: undefined as { code: number; url: string } | undefined,
    redirect(code: number, url: string) {
      res.redirected = { code, url };
      return res;
    },
  };
  return res as unknown as Response & { redirected?: { code: number; url: string } };
}

describe('httpsEnforcement', () => {
  it('skips entirely outside production', () => {
    // statically imported under NODE_ENV=test
    const res = mockRes();
    let nextCalled = false;
    httpsEnforcement(mockReq({ secure: false }), res, () => {
      nextCalled = true;
    });
    expect(nextCalled).toBe(true);
    expect(res.redirected).toBeUndefined();
  });

  describe('production mode', () => {
    const prevEnv = process.env.NODE_ENV;
    const prevHops = process.env.TRUST_PROXY_HOPS;
    let https: typeof import('./https');
    beforeAll(async () => {
      process.env.NODE_ENV = 'production';
      vi.resetModules();
      https = await import('./https');
    });
    afterAll(() => {
      process.env.NODE_ENV = prevEnv;
      if (prevHops === undefined) delete process.env.TRUST_PROXY_HOPS;
      else process.env.TRUST_PROXY_HOPS = prevHops;
      vi.resetModules();
    });

    it('hops=0: direct plain http with no proxy evidence redirects to https', () => {
      delete process.env.TRUST_PROXY_HOPS;
      const res = mockRes();
      let nextCalled = false;
      https.httpsEnforcement(mockReq({ secure: false }), res, () => {
        nextCalled = true;
      });
      expect(nextCalled).toBe(false);
      expect(res.redirected).toEqual({ code: 301, url: 'https://example.com/x' });
    });

    it('hops=0: untrusted forwarding headers do NOT cause a redirect (no loop)', () => {
      delete process.env.TRUST_PROXY_HOPS;
      const res = mockRes();
      let nextCalled = false;
      https.httpsEnforcement(
        mockReq({ secure: false, headers: { 'x-forwarded-for': '198.51.100.23', 'x-forwarded-proto': 'http' } }),
        res,
        () => {
          nextCalled = true;
        }
      );
      expect(nextCalled).toBe(true);
      expect(res.redirected).toBeUndefined();
    });

    it('hops=0: direct https passes through', () => {
      delete process.env.TRUST_PROXY_HOPS;
      const res = mockRes();
      let nextCalled = false;
      https.httpsEnforcement(mockReq({ secure: true }), res, () => {
        nextCalled = true;
      });
      expect(nextCalled).toBe(true);
      expect(res.redirected).toBeUndefined();
    });

    it('hops>0: trusted secure passes, plain redirects', () => {
      process.env.TRUST_PROXY_HOPS = '1';
      const resOk = mockRes();
      let nextCalled = false;
      https.httpsEnforcement(mockReq({ secure: true }), resOk, () => {
        nextCalled = true;
      });
      expect(nextCalled).toBe(true);
      expect(resOk.redirected).toBeUndefined();

      const resRedir = mockRes();
      let nextCalled2 = false;
      https.httpsEnforcement(mockReq({ secure: false }), resRedir, () => {
        nextCalled2 = true;
      });
      expect(nextCalled2).toBe(false);
      expect(resRedir.redirected).toEqual({ code: 301, url: 'https://example.com/x' });
    });

    it('localhost and private hosts are always exempt', () => {
      delete process.env.TRUST_PROXY_HOPS;
      for (const host of ['localhost:3001', '127.0.0.1:3001', '192.168.1.5']) {
        const res = mockRes();
        let nextCalled = false;
        https.httpsEnforcement(mockReq({ host, secure: false }), res, () => {
          nextCalled = true;
        });
        expect(nextCalled).toBe(true);
        expect(res.redirected).toBeUndefined();
      }
    });

    it('trustProxy middleware applies TRUST_PROXY_HOPS (invalid falls back to 0)', () => {
      const calls: Array<[string, unknown]> = [];
      const req = { app: { set: (k: string, v: unknown) => calls.push([k, v]) } };
      process.env.TRUST_PROXY_HOPS = '2';
      https.trustProxy(req as never, {} as never, () => {});
      expect(calls).toEqual([['trust proxy', 2]]);
      calls.length = 0;
      process.env.TRUST_PROXY_HOPS = 'bogus';
      https.trustProxy(req as never, {} as never, () => {});
      expect(calls).toEqual([['trust proxy', 0]]);
      delete process.env.TRUST_PROXY_HOPS;
    });
  });
});
