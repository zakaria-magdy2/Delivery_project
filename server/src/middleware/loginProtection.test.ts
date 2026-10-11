import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Request, Response } from 'express';
import {
  getClientIp,
  normalizeUsername,
  isLoopbackSocketAddress,
  recordFailedLogin,
  clearFailedLogins,
  isLoginBlocked,
  loginBlockMiddleware,
} from './loginProtection';

const tag = `LP${Date.now()}`;

function mockReq(opts: {
  bodyName?: string;
  headers?: Record<string, string>;
  socketAddress?: string;
  ip?: string;
}): Request {
  return {
    body: { name: opts.bodyName || 'someuser' },
    headers: opts.headers || {},
    socket: { remoteAddress: opts.socketAddress || '10.0.0.5' },
    ip: opts.ip || opts.socketAddress || '10.0.0.5',
  } as unknown as Request;
}

function mockRes(): Response & { statusCode: number; payload: unknown } {
  const res = {
    statusCode: 0,
    payload: null as unknown,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(body: unknown) {
      res.payload = body;
      return res;
    },
  };
  return res as unknown as Response & { statusCode: number; payload: unknown };
}

describe('loginProtection hardening', () => {
  it('getClientIp never reads forwarding headers', () => {
    const ip = getClientIp(
      mockReq({
        headers: { 'x-forwarded-for': '9.9.9.9, 8.8.8.8', 'x-real-ip': '7.7.7.7' },
        socketAddress: '10.0.0.5',
        ip: '10.0.0.5',
      })
    );
    expect(ip).toBe('10.0.0.5');
  });

  it('normalizeUsername trims and lowercases', () => {
    expect(normalizeUsername('  Admin ')).toBe('admin');
    expect(normalizeUsername('USER')).toBe('user');
  });

  it('isLoopbackSocketAddress covers ipv4/ipv6/mapped forms only', () => {
    expect(isLoopbackSocketAddress('127.0.0.1')).toBe(true);
    expect(isLoopbackSocketAddress('::1')).toBe(true);
    expect(isLoopbackSocketAddress('::ffff:127.0.0.1')).toBe(true);
    expect(isLoopbackSocketAddress('10.0.0.5')).toBe(false);
    expect(isLoopbackSocketAddress(undefined)).toBe(false);
  });

  describe('middleware enforcement (production mode)', () => {
    const prevEnv = process.env.NODE_ENV;
    beforeAll(() => {
      process.env.NODE_ENV = 'production';
    });
    afterAll(() => {
      process.env.NODE_ENV = prevEnv;
    });

    it('(a) rotating spoofed X-Forwarded-For does not evade lockout', () => {
      const user = `spoof-${tag}`;
      for (let i = 0; i < 10; i++) {
        recordFailedLogin('10.0.0.5', user);
      }
      // attacker rotates the header on every attempt — bucket key stays on the socket
      const res = mockRes();
      let nextCalled = false;
      loginBlockMiddleware(
        mockReq({ bodyName: user, headers: { 'x-forwarded-for': `99.99.99.${1}` }, socketAddress: '10.0.0.5' }),
        res,
        () => {
          nextCalled = true;
        }
      );
      expect(nextCalled).toBe(false);
      expect(res.statusCode).toBe(429);
      expect((res.payload as { code: string }).code).toBe('ACCOUNT_LOCKED');
      clearFailedLogins('10.0.0.5', user);
    });

    it('(b) header 127.0.0.1 does not bypass; loopback via getClientIp does', () => {
      const user = `hdr-${tag}`;
      for (let i = 0; i < 10; i++) {
        recordFailedLogin('10.0.0.9', user);
      }
      // spoofed loopback header, resolved client is remote → still blocked
      const res = mockRes();
      let nextCalled = false;
      loginBlockMiddleware(
        mockReq({
          bodyName: user,
          headers: { 'x-forwarded-for': '127.0.0.1' },
          socketAddress: '10.0.0.9',
          ip: '10.0.0.9',
        }),
        res,
        () => {
          nextCalled = true;
        }
      );
      expect(nextCalled).toBe(false);
      expect(res.statusCode).toBe(429);
      clearFailedLogins('10.0.0.9', user);

      // loopback resolved through getClientIp (req.ip) → bypass regardless of headers
      const res2 = mockRes();
      let nextCalled2 = false;
      loginBlockMiddleware(
        mockReq({ bodyName: `other-${tag}`, headers: {}, socketAddress: '127.0.0.1', ip: '127.0.0.1' }),
        res2,
        () => {
          nextCalled2 = true;
        }
      );
      expect(nextCalled2).toBe(true);
    });

    it('same-machine proxy: loopback socket but external req.ip is NOT exempted', () => {
      // trust proxy مفعّل والـXFF الموثوق يحمل عميلا خارجيا — الـsocket حلقة محلية
      // لكن req.ip (بعد trust proxy) خارجي → يُطبق الحظر ولا إعفاء.
      const user = `proxy-${tag}`;
      for (let i = 0; i < 10; i++) {
        recordFailedLogin('198.51.100.23', user);
      }
      const res = mockRes();
      let nextCalled = false;
      loginBlockMiddleware(
        mockReq({
          bodyName: user,
          headers: { 'x-forwarded-for': '198.51.100.23' },
          socketAddress: '127.0.0.1',
          ip: '198.51.100.23',
        }),
        res,
        () => {
          nextCalled = true;
        }
      );
      expect(nextCalled).toBe(false);
      expect(res.statusCode).toBe(429);
      expect((res.payload as { code: string }).code).toBe('ACCOUNT_LOCKED');
      clearFailedLogins('198.51.100.23', user);
    });

    it('(c) username is normalized in block/clear checks', () => {
      const ip = '10.0.0.7';
      for (let i = 0; i < 10; i++) {
        recordFailedLogin(ip, '  Admin ');
      }
      expect(isLoginBlocked(ip, 'admin')).toBe(true);
      expect(isLoginBlocked(ip, 'ADMIN')).toBe(true);
      clearFailedLogins(ip, 'ADMIN');
      expect(isLoginBlocked(ip, 'admin')).toBe(false);
    });
  });
});
