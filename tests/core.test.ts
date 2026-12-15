import { describe, expect, it } from 'vitest';
import { pct, splitLines, totals, formatMoney } from '../src/lib/money';

const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);

describe('money', () => {
  it('splits any bill exactly, with shares at most one paisa apart', () => {
    for (const lines of [[10000], [1, 1, 1], [115000, 72001, 9999], [100, 0, 33]]) {
      for (let n = 1; n <= 9; n++) {
        const parts = splitLines(lines, n);
        lines.forEach((l, i) => expect(sum(parts.map(p => p[i]))).toBe(l));
        const t = parts.map(sum);
        expect(Math.max(...t) - Math.min(...t)).toBeLessThanOrEqual(1);
      }
    }
  });
  it('rounds half up and keeps totals consistent', () => {
    expect(pct(50, 100)).toBe(1);
    expect(pct(49, 100)).toBe(0);
    expect(totals(100000, 500, 1600)).toEqual({ subtotal: 100000, fee: 5000, tax: 16000, total: 121000 });
  });
  it('rejects a split between nobody', () => expect(() => splitLines([100], 0)).toThrow());
  it('formats rupees', () => { expect(formatMoney(125000)).toBe('Rs 1,250'); expect(formatMoney(125050)).toBe('Rs 1,250.50'); });
});

describe('passwords', () => {
  it('accepts only the right secret and never an empty account', async () => {
    const { hashSecret, checkSecret } = await import('../src/server/crypto');
    const h = await hashSecret('demo1234');
    expect(h).not.toContain('demo1234');
    expect(await hashSecret('demo1234')).not.toBe(h);
    expect(await checkSecret('demo1234', h)).toBe(true);
    expect(await checkSecret('demo1235', h)).toBe(false);
    expect(await checkSecret('', null)).toBe(false);
  });
});
