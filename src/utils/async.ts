// سباق مع مهلة صارمة: أي وعد معلق أطول من المهلة يُرفض بخطأ واضح بدلا من
// التعليق للأبد — ضمان عدم دوران أي شاشة تحميل إلى ما لا نهاية مهما حدث
// في طبقات الشبكة أو أي مكتبة خارجية.
export function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeout = new Promise<T>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`انتهت المهلة (${ms / 1000} ث): ${label}`));
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== null) clearTimeout(timer);
  });
}
