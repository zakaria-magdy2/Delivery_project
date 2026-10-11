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
