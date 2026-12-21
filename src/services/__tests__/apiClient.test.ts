import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { apiClient } from '../apiClient';

describe('apiClient.updateProfile token rotation', () => {
  const realFetch = globalThis.fetch;

  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    apiClient.clearTokens();
    localStorage.clear();
    void realFetch;
  });

  function stubFetchOnce(payload: unknown) {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => payload,
      })
    );
  }

  it('stores fresh tokens returned with a profile update', async () => {
    stubFetchOnce({
      success: true,
      user: { id: 'u1', name: 'tester' },
      tokens: { accessToken: 'NEW_ACCESS', refreshToken: 'NEW_REFRESH' },
    });

    const res = await apiClient.updateProfile({ newPassword: 'x' });

    expect(res.success).toBe(true);
    expect(localStorage.getItem('api_access_token')).toBe('NEW_ACCESS');
    expect(localStorage.getItem('api_refresh_token')).toBe('NEW_REFRESH');
    expect(JSON.parse(localStorage.getItem('api_user') || '{}').name).toBe('tester');
  });

  it('keeps existing tokens when the response carries none', async () => {
    localStorage.setItem('api_access_token', 'OLD_ACCESS');
    localStorage.setItem('api_refresh_token', 'OLD_REFRESH');
    stubFetchOnce({ success: true, user: { id: 'u1', name: 'tester' } });

    await apiClient.updateProfile({ name: 'tester2' });

    expect(localStorage.getItem('api_access_token')).toBe('OLD_ACCESS');
    expect(localStorage.getItem('api_refresh_token')).toBe('OLD_REFRESH');
  });
});

describe('apiClient refresh timeout (no endless loading)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    apiClient.clearTokens();
    localStorage.clear();
  });

  it('a hanging refresh aborts and fails fast with a clear message', async () => {
    // زرع التوكنات عبر المسار العام (الـsingleton يقرأ التخزين عند الإنشاء فقط)
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          user: { id: 'u1', name: 'tester' },
          tokens: { accessToken: 'EXPIRED_ACCESS', refreshToken: 'STILL_VALID_REFRESH' },
        }),
      })
    );
    await apiClient.login('tester', 'x');

    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((url: string, init?: RequestInit) => {
        if (String(url).includes('/auth/refresh')) {
          // سيرفر يقبل الاتصال ولا يرد أبدا — يجب أن تُجهض المحاولة لا أن تعلق
          return new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              const e = new Error('aborted');
              e.name = 'AbortError';
              reject(e);
            });
          });
        }
        return Promise.resolve({ ok: false, status: 401, json: async () => ({}) });
      })
    );

    const pending = apiClient.request('/orders/1');
    // ربط المعالج قبل تقدم المؤقت حتى لا تُرصد الرفضات كغير معالجة
    const assertion = expect(pending).rejects.toThrow('انتهت صلاحية الجلسة');
    await vi.advanceTimersByTimeAsync(11000);
    await assertion;
    // انتهاء المهلة لا يمسح الجلسة — التوكن قد يكون صالحا والمستخدم يعيد المحاولة
    expect(localStorage.getItem('api_refresh_token')).toBe('STILL_VALID_REFRESH');
  }, 20000);

  it('a hanging normal request aborts with a server-unreachable message', async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
          return new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              const e = new Error('aborted');
              e.name = 'AbortError';
              reject(e);
            });
          });
        })
      );
      const pending = apiClient.request('/orders');
      const assertion = expect(pending).rejects.toThrow('تأكد من تشغيل السيرفر');
      await vi.advanceTimersByTimeAsync(11000);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  }, 20000);

  it('a network failure maps to a clear message, not the raw "Failed to fetch"', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    const pending = apiClient.request('/returns/eligible');
    const assertion = expect(pending).rejects.toThrow('تعذر الاتصال بالخادم');
    await assertion;
    await expect(apiClient.request('/returns/eligible')).rejects.not.toThrow('Failed to fetch');
  });

  it('expired access token rotates via refresh and the request succeeds', async () => {
    localStorage.setItem('api_access_token', 'OLD_ACCESS');
    localStorage.setItem('api_refresh_token', 'VALID_REFRESH');
    // زرع التوكنات في النسخة عبر دخول ناجح أولا
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          user: { id: 'u1', name: 'tester' },
          tokens: { accessToken: 'OLD_ACCESS', refreshToken: 'VALID_REFRESH' },
        }),
      })
    );
    await apiClient.login('tester', 'x');

    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((url: string) => {
        calls++;
        if (String(url).includes('/auth/refresh')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => ({
              success: true,
              tokens: { accessToken: 'NEW_ACCESS', refreshToken: 'NEW_REFRESH' },
            }),
          });
        }
        if (calls === 1) {
          return Promise.resolve({ ok: false, status: 401, json: async () => ({}) });
        }
        return Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: true }) });
      })
    );
    const res = (await apiClient.request('/orders')) as { ok: boolean };
    expect(res.ok).toBe(true);
    expect(localStorage.getItem('api_access_token')).toBe('NEW_ACCESS');
  });
});
