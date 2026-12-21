import { describe, it, expect } from 'vitest';
import { assertNoTerminalTransition, stripClientDeliveredAt } from './orderService';

describe('terminal lifecycle lock (server-side)', () => {
  const TERMINALS = ['COLLECTED', 'RETURNED_TO_SENDER'];
  const OTHERS = ['BL', 'OD', 'OK', 'CR', 'CANCELLED', 'POSTPONED', 'FOLLOW', 'COLLECTED', 'RETURNED_TO_SENDER'];

  it('blocks every exit from terminal states via ordinary update', () => {
    for (const from of TERMINALS) {
      for (const to of OTHERS) {
        if (to === from) continue;
        expect(() => assertNoTerminalTransition(from, to, 'WB-X')).toThrow();
      }
    }
  });

  it('allows ordinary transitions between non-terminal states', () => {
    expect(() => assertNoTerminalTransition('OK', 'BL', 'WB-X')).not.toThrow();
    expect(() => assertNoTerminalTransition('CR', 'FOLLOW', 'WB-X')).not.toThrow();
    expect(() => assertNoTerminalTransition('BL', 'OD', 'WB-X')).not.toThrow();
    expect(() => assertNoTerminalTransition('OD', 'OK', 'WB-X')).not.toThrow();
  });

  it('allows same-state writes (metadata edits carrying status)', () => {
    expect(() => assertNoTerminalTransition('COLLECTED', 'COLLECTED', 'WB-X')).not.toThrow();
    expect(() =>
      assertNoTerminalTransition('RETURNED_TO_SENDER', 'RETURNED_TO_SENDER', 'WB-X')
    ).not.toThrow();
  });

  it('ignores missing source or target (no status change)', () => {
    expect(() => assertNoTerminalTransition('COLLECTED', undefined, 'WB-X')).not.toThrow();
    expect(() => assertNoTerminalTransition(null, 'BL', 'WB-X')).not.toThrow();
    expect(() => assertNoTerminalTransition(undefined, 'BL', 'WB-X')).not.toThrow();
  });
});

describe('deliveredAt is system-owned', () => {
  it('strips client dates on non-delivery transitions and metadata edits', () => {
    // ملاحظة: CR انتقال تسليمي (لقطة) — يُختبر في الاحتفاظ أدناه لا هنا
    for (const status of ['BL', 'OD', 'CANCELLED', 'POSTPONED', 'FOLLOW', 'COLLECTED', 'RETURNED_TO_SENDER', undefined]) {
      const data: Record<string, unknown> = { deliveredAt: '2020-01-01' };
      if (status !== undefined) data.status = status;
      stripClientDeliveredAt(data);
      expect(data.deliveredAt).toBeUndefined();
    }
  });

  it('keeps client dates only on delivery transitions (snapshot overwrites anyway)', () => {
    for (const status of ['OK', 'CR']) {
      const data: Record<string, unknown> = { status, deliveredAt: '2026-10-12' };
      stripClientDeliveredAt(data);
      expect(data.deliveredAt).toBe('2026-10-12');
    }
  });
});
