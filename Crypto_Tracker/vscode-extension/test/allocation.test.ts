import { describe, expect, it } from 'vitest';
import { allocate } from '../src/core/allocation';

const item = (symbol: string, multiplier = 1, price: number | null = 10) => ({ symbol, multiplier, price, shares: 1, invested: 20 });
const cents = (lines: { eur: number }[]) => lines.reduce((sum, line) => sum + Math.round(line.eur * 100), 0);

describe('allocate', () => {
  it('uses the full budget in cents and gives the rest by input order', () => {
    const lines = allocate(500, [item('A'), item('B'), item('C')]);
    expect(lines.map((line) => line.eur)).toEqual([166.67, 166.67, 166.66]);
    expect(cents(lines)).toBe(50000);
    expect(cents(allocate(100.01, [item('A', 2.5), item('B', 1.5), item('C', 0.5)]))).toBe(10001);
  });

  it('gives nothing without a price or a weight', () => {
    const lines = allocate(100, [item('A', 1, null), item('B')]);
    expect(lines.map((line) => line.eur)).toEqual([0, 100]);
    expect(lines[0]!.reason).toBe('Prezzo non disponibile');
    expect(allocate(100, [item('A', 0), item('B', 0)]).map((line) => line.eur)).toEqual([0, 0]);
  });

  it('gives the new average cost', () => {
    const [line] = allocate(100, [item('A')]);
    expect(line!.avgBefore).toBe(20);
    expect(line!.avgAfter).toBeCloseTo(120 / 11, 10);
  });
});
