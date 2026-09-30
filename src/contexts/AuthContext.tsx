/* eslint-disable react-refresh/only-export-components */
import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { apiClient, onAuthFailed } from '../services/apiClient';
import { DATA_MODE } from '../config/dataMode';

interface AuthUser {
  id: string;
  name: string;
  email?: string;
  role: string;
}

interface AuthContextType {
  user: AuthUser | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (name: string, password: string) => Promise<{ success: boolean; error?: string }>;
  register: (name: string, password: string, email?: string) => Promise<{ success: boolean; error?: string }>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextType | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AuthUser | null>(() => {
    return apiClient.getCurrentUser();
  });
  const [isLoading, setIsLoading] = useState(() => !!apiClient.getCurrentUser());

  const isAuthenticated = !!user;

  // Validate token on mount (server mode only)
  useEffect(() => {
    if (DATA_MODE !== 'server' || !user) {
      setIsLoading(false);
      return;
    }
    let cancelled = false;
    apiClient
      .getProfile()
      .then(res => {
        if (!cancelled) {
          if (res.success) {
            setUser(res.user as AuthUser);
          }
          // Only clear user if getProfile explicitly says not authenticated
          // Don't clear on network errors — keep cached user
          setIsLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          // Network error — keep cached user, don't logout
          setIsLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
    // يعمل مرة واحدة عند التحميل فقط — إضافة user هنا تسبب حلقة طلبات لا نهائية
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-logout when token refresh fails
  useEffect(() => {
    const unsubscribe = onAuthFailed(() => {
      setUser(null);
    });
    return unsubscribe;
  }, []);

  const login = useCallback(async (name: string, password: string) => {
    setIsLoading(true);
    try {
      const result = await apiClient.login(name, password);
      if (result.success) {
        setUser(result.user as AuthUser);
        return { success: true };
      }
      return { success: false, error: 'بيانات الدخول غير صحيحة' };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'خطأ في الاتصال بالخادم';
      return { success: false, error: message };
    } finally {
      setIsLoading(false);
    }
  }, []);

  const register = useCallback(async (name: string, password: string, email?: string) => {
    setIsLoading(true);
    try {
      const result = await apiClient.register(name, password, email);
      if (result.success) {
        setUser(result.user as AuthUser);
        return { success: true };
      }
      return { success: false, error: 'فشل إنشاء الحساب' };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'خطأ في الاتصال بالخادم';
      return { success: false, error: message };
    } finally {
      setIsLoading(false);
    }
  }, []);

  const logout = useCallback(() => {
    apiClient.logout();
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, isAuthenticated, isLoading, login, register, logout }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = (): AuthContextType => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
};
