import React, { useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';

export const LoginPage: React.FC = () => {
  const { login, register, isLoading } = useAuth();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const trimmedName = name.trim();
    const trimmedPassword = password.trim();

    if (!trimmedName || !trimmedPassword) {
      setError('يرجى ملء جميع الحقول المطلوبة');
      return;
    }

    const result =
      mode === 'login'
        ? await login(trimmedName, trimmedPassword)
        : await register(trimmedName, trimmedPassword, email.trim() || undefined);

    if (!result.success) {
      setError(result.error || 'فشلت العملية، يرجى المحاولة مجدداً');
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#f4f4f0] p-4 select-none" dir="rtl">
      <div className="w-full max-w-md">
        <div className="bg-[#fbfbfa] rounded-xl border border-zinc-300 shadow-lg p-8 space-y-6">
          <div className="text-center space-y-1.5">
            <h1 className="text-xl font-bold text-zinc-900 leading-tight">إكسبريس لوجستيك</h1>
            <p className="text-xs text-zinc-500 font-medium">نظام إدارة الشحن والتوزيع</p>
            <div className="pt-2">
              <span className="inline-block px-3 py-1 bg-zinc-100 text-zinc-700 text-xs rounded-full font-bold">
                {mode === 'login' ? 'تسجيل الدخول' : 'إنشاء حساب مستخدم جديد'}
              </span>
            </div>
          </div>

          {error && (
            <div className="bg-rose-50 border border-rose-200 text-rose-800 px-4 py-3 rounded-lg text-xs font-bold leading-relaxed">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4 text-xs font-bold">
            <div>
              <label className="block text-zinc-700 mb-1.5">اسم المستخدم</label>
              <input
                type="text"
                value={name}
                onChange={e => setName(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-white border border-zinc-300 rounded-lg text-zinc-900 font-bold focus:outline-none focus:ring-2 focus:ring-zinc-800"
                placeholder="مثال: admin"
                autoComplete="username"
                autoFocus
              />
            </div>

            <div>
              <label className="block text-zinc-700 mb-1.5">كلمة المرور</label>
              <input
                type="password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-white border border-zinc-300 rounded-lg text-zinc-900 font-bold focus:outline-none focus:ring-2 focus:ring-zinc-800"
                placeholder="أدخل كلمة المرور"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              />
            </div>

            {mode === 'register' && (
              <div>
                <label className="block text-zinc-700 mb-1.5">البريد الإلكتروني (اختياري)</label>
                <input
                  type="email"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-white border border-zinc-300 rounded-lg text-zinc-900 font-bold focus:outline-none focus:ring-2 focus:ring-zinc-800"
                  placeholder="example@domain.com"
                  autoComplete="email"
                  dir="ltr"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={isLoading}
              className="w-full py-3 bg-[#1e1f22] hover:bg-zinc-800 text-zinc-100 rounded-lg font-bold text-xs shadow transition-all disabled:opacity-50 disabled:cursor-not-allowed mt-2"
            >
              {isLoading ? 'جاري التحقق...' : mode === 'login' ? 'دخول النظام' : 'تأكيد وإنشاء الحساب'}
            </button>
          </form>

          <div className="pt-2 text-center border-t border-zinc-200">
            <button
              type="button"
              onClick={() => {
                setMode(mode === 'login' ? 'register' : 'login');
                setError('');
              }}
              className="text-xs text-zinc-600 hover:text-zinc-900 font-bold underline underline-offset-4 transition"
            >
              {mode === 'login'
                ? 'ليس لديك حساب؟ أنشئ حساباً جديداً الآن'
                : 'لديك حساب بالفعل؟ العودة لتسجيل الدخول'}
            </button>
          </div>
        </div>

        <div className="text-center text-[11px] text-zinc-400 mt-4 font-mono">
          Express Logistics System • v1.0
        </div>
      </div>
    </div>
  );
};
