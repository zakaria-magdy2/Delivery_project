// نظام سجلات موحد للواجهة — يمنع تشتت الطباعة المباشرة
// في الإنتاج يتم كتم التحذيرات والأخطاء غير الحرجة، وفي التطوير تظهر في الطرفية

const viteEnv =
  typeof import.meta !== 'undefined'
    ? (import.meta as unknown as { env?: { DEV?: boolean } }).env
    : undefined;
const isDev = viteEnv?.DEV === true;

export const logger = {
  warn(message: string, ...args: unknown[]): void {
    if (isDev) {
      console.warn(message, ...args);
    }
  },
  error(message: string, ...args: unknown[]): void {
    if (isDev) {
      console.error(message, ...args);
    } else {
      // في الإنتاج: تجاهل هادئ حتى لا تتسرب تفاصيل تقنية للمستخدم
    }
  },
};
