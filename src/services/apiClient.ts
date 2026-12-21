// API Client — handles HTTP requests with JWT auth and token refresh
import { API_BASE_URL } from '../config/dataMode';

interface ApiRequestOptions {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
  _retry?: boolean;
}

// Subscribers for auth events (e.g., auto-logout on failed refresh)
type AuthListener = () => void;
const authListeners: AuthListener[] = [];

export function onAuthFailed(listener: AuthListener) {
  authListeners.push(listener);
  return () => {
    const idx = authListeners.indexOf(listener);
    if (idx >= 0) authListeners.splice(idx, 1);
  };
}

class ApiClient {
  private accessToken: string | null = null;
  private refreshToken: string | null = null;
  private refreshPromise: Promise<boolean> | null = null;

  constructor() {
    this.accessToken = localStorage.getItem('api_access_token');
    this.refreshToken = localStorage.getItem('api_refresh_token');
  }

  private saveTokens(accessToken: string, refreshToken: string) {
    this.accessToken = accessToken;
    this.refreshToken = refreshToken;
    localStorage.setItem('api_access_token', accessToken);
    localStorage.setItem('api_refresh_token', refreshToken);
  }

  clearTokens() {
    this.accessToken = null;
    this.refreshToken = null;
    localStorage.removeItem('api_access_token');
    localStorage.removeItem('api_refresh_token');
    localStorage.removeItem('api_user');
  }

  getIsAuthenticated(): boolean {
    return !!this.accessToken;
  }

  getCurrentUser() {
    try {
      const raw = localStorage.getItem('api_user');
      return raw ? JSON.parse(raw) : null;
    } catch {
      localStorage.removeItem('api_user');
      return null;
    }
  }

  saveCurrentUser(user: unknown) {
    localStorage.setItem('api_user', JSON.stringify(user));
  }

  private notifyAuthFailed() {
    authListeners.forEach(fn => fn());
  }

  private async tryRefreshToken(): Promise<boolean> {
    if (!this.refreshToken) return false;
    // نفس مهلة الطلبات العادية — بلا مهلة قد يعلق التحديث للأبد
    // (سيرفر يقبل الاتصال ولا يرد) ويترك أي شاشة تحميل تدور بلا نهاية
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000);
    try {
      const res = await fetch(`${API_BASE_URL}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: this.refreshToken }),
        signal: controller.signal,
      });
      if (!res.ok) {
        // Refresh failed — clear tokens and notify
        this.clearTokens();
        this.notifyAuthFailed();
        return false;
      }
      const data = await res.json();
      if (data.success && data.tokens) {
        this.saveTokens(data.tokens.accessToken, data.tokens.refreshToken);
        return true;
      }
      this.clearTokens();
      this.notifyAuthFailed();
      return false;
    } catch (err: unknown) {
      // انتهت المهلة: لا نمسح الجلسة (التوكن قد يكون صالحا والسيرفر بطيئا) —
      // الطلب الأصلي يفشل برسالة واضحة والمستخدم يعيد المحاولة
      if (err instanceof Error && err.name === 'AbortError') return false;
      this.clearTokens();
      this.notifyAuthFailed();
      return false;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  async request<T = unknown>(path: string, options: ApiRequestOptions = {}): Promise<T> {
    const { method = 'GET', body, headers: extraHeaders = {}, _retry = false } = options;

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...extraHeaders,
    };

    if (this.accessToken) {
      headers['Authorization'] = `Bearer ${this.accessToken}`;
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000);

    let res: Response;
    try {
      res = await fetch(`${API_BASE_URL}${path}`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
    } catch (err: unknown) {
      // فشل على مستوى الشبكة (سيرفر متوقف/انقطاع اتصال) — رسالة عربية واضحة
      // بدلا من TypeError الخام ("Failed to fetch") الذي لا يفهمه المستخدم
      if (err instanceof Error && err.name === 'AbortError') {
        throw new Error('انتهت مهلة الاتصال بالخادم — يرجى التأكد من تشغيل السيرفر وإعادة المحاولة');
      }
      throw new Error('تعذر الاتصال بالخادم — تأكد من تشغيل السيرفر وإعادة المحاولة');
    } finally {
      clearTimeout(timeoutId);
    }

    // If 401, try refresh token once
    if (res.status === 401 && this.refreshToken && !_retry) {
      if (!this.refreshPromise) {
        this.refreshPromise = this.tryRefreshToken();
      }
      const refreshed = await this.refreshPromise;
      this.refreshPromise = null;

      if (refreshed && this.accessToken) {
        return this.request<T>(path, { method, body, headers: extraHeaders, _retry: true });
      }
      // Refresh failed — throw and notify
      this.notifyAuthFailed();
      throw new Error('انتهت صلاحية الجلسة، يرجى تسجيل الدخول مجددًا');
    }

    if (!res.ok) {
      const errorData = (await res.json().catch(() => ({ error: 'Network error' }))) as {
        error?: string;
        details?: unknown;
      };
      const baseError = errorData.error || `HTTP ${res.status}`;
      const details = Array.isArray(errorData.details)
        ? errorData.details.filter((d): d is string => typeof d === 'string' && d.trim() !== '')
        : [];
      const fullError = details.length > 0 ? `${baseError} (${details.join('، ')})` : baseError;
      throw new Error(fullError);
    }

    return res.json();
  }

  // Auth methods
  async login(name: string, password: string) {
    const data = await this.request<{
      success: boolean;
      tokens: { accessToken: string; refreshToken: string };
      user: unknown;
    }>('/auth/login', {
      method: 'POST',
      body: { name, password },
    });
    if (data.success) {
      this.saveTokens(data.tokens.accessToken, data.tokens.refreshToken);
      this.saveCurrentUser(data.user);
    }
    return data;
  }

  async register(name: string, password: string, email?: string) {
    const data = await this.request<{
      success: boolean;
      tokens: { accessToken: string; refreshToken: string };
      user: unknown;
    }>('/auth/register', {
      method: 'POST',
      body: { name, password, email },
    });
    if (data.success) {
      this.saveTokens(data.tokens.accessToken, data.tokens.refreshToken);
      this.saveCurrentUser(data.user);
    }
    return data;
  }

  async getProfile() {
    return this.request<{ success: boolean; user: unknown }>('/auth/me');
  }

  // Profile update — stores fresh tokens when the server rotates them
  // (e.g. after a password change), so the session survives.
  async updateProfile(body: unknown) {
    const data = await this.request<{
      success: boolean;
      user: unknown;
      tokens?: { accessToken: string; refreshToken: string };
    }>('/auth/me', { method: 'PUT', body });
    if (data.success) {
      if (data.tokens) {
        this.saveTokens(data.tokens.accessToken, data.tokens.refreshToken);
      }
      if (data.user) {
        this.saveCurrentUser(data.user);
      }
    }
    return data;
  }

  logout() {
    this.clearTokens();
  }
}

export const apiClient = new ApiClient();
