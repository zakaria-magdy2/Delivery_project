import { describe, it, expect, vi, afterEach } from 'vitest';
import { withTimeout } from '../async';

describe('withTimeout — boot watchdog', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('يمرر الوعد السريع كما هو', async () => {
    await expect(withTimeout(Promise.resolve(42), 1000, 'x')).resolves.toBe(42);
  });

  it('الوعد المعلق يُرفض بخطأ واضح بعد المهلة', async () => {
    vi.useFakeTimers();
    const pending = withTimeout(new Promise(() => {}), 1000, 'عملية تجريبية');
    const assertion = expect(pending).rejects.toThrow('عملية تجريبية');
    await vi.advanceTimersByTimeAsync(1500);
    await assertion;
  });

  it('رفض الوعد الأصلي يمر كما هو لا كمهلة', async () => {
    await expect(withTimeout(Promise.reject(new Error('فشل أصلي')), 5000, 'x')).rejects.toThrow(
      'فشل أصلي'
    );
  });
});
