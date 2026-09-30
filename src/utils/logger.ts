// نظام سجلات موحد للواجهة — يمنع تشتت الطباعة المباشرة
// في الإنتاج يتم كتم التحذيرات والأخطاء غير الحرجة، وفي التطوير تظهر في الطرفية

// ملاحظة: الوصول المباشر ضروري حتى يستبدل Vite القيمة وقت البناء
const isDev = import.meta.env?.DEV === true;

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
