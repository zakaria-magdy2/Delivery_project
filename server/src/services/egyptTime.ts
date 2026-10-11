/**
 * حدود الأيام بتوقيت القاهرة (Africa/Cairo) — بما فيها التوقيت الصيفي.
 * كل التقارير المحاسبية تستخدم هذه الحدود حتى لا تسقط الأوردرات في اليوم
 * الخطأ بسبب فروق UTC. لا تستخدم new Date('YYYY-MM-DD') مباشرة لحدود التقارير.
 */

const CAIRO_TZ = 'Africa/Cairo';

const partsFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: CAIRO_TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

function cairoOffsetMs(instant: Date): number {
  const map = new Map(partsFmt.formatToParts(instant).map(p => [p.type, p.value]));
  const asUTC = Date.UTC(
    Number(map.get('year')),
    Number(map.get('month')) - 1,
    Number(map.get('day')),
    Number(map.get('hour')),
    Number(map.get('minute')),
    Number(map.get('second'))
  );
  return asUTC - instant.getTime();
}

/** منتصف ليل القاهرة لليوم YYYY-MM-DD كنقطة UTC. */
export function cairoMidnightUTC(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  let guess = Date.UTC(y, m - 1, d, 0, 0, 0);
  // تكرار للتقارب عند حدود التوقيت الصيفي
  for (let i = 0; i < 3; i++) {
    guess = Date.UTC(y, m - 1, d, 0, 0, 0) - cairoOffsetMs(new Date(guess));
  }
  return new Date(guess);
}

/** نطاق [from 00:00, to+1 00:00) بتوقيت القاهرة — end استبعادي. */
export function egyptRange(from: string, to: string): { start: Date; end: Date } {
  const start = cairoMidnightUTC(from);
  const [y, m, d] = to.split('-').map(Number);
  const nextUtcDay = new Date(Date.UTC(y, m - 1, d) + 24 * 60 * 60 * 1000);
  const nextStr = nextUtcDay.toISOString().slice(0, 10);
  return { start, end: cairoMidnightUTC(nextStr) };
}

/** تاريخ اليوم الحالي بتوقيت القاهرة بصيغة YYYY-MM-DD. */
export function cairoToday(): string {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: CAIRO_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const map = new Map(fmt.formatToParts(new Date()).map(p => [p.type, p.value]));
  return `${map.get('year')}-${map.get('month')}-${map.get('day')}`;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function assertValidRange(from: string, to: string, maxDays = 400): void {
  if (!DATE_RE.test(from) || !DATE_RE.test(to)) {
    throw new Error('صيغة التاريخ يجب أن تكون YYYY-MM-DD');
  }
  if (from > to) {
    throw new Error('تاريخ البداية بعد تاريخ النهاية');
  }
  const parts = (s: string): [number, number, number] => {
    const [y, m, d] = s.split('-').map(Number);
    return [y, m - 1, d];
  };
  const days = (Date.UTC(...parts(to)) - Date.UTC(...parts(from))) / (24 * 60 * 60 * 1000);
  if (days > maxDays) {
    throw new Error(`النطاق كبير جدا — الحد الأقصى ${maxDays} يوم`);
  }
}
