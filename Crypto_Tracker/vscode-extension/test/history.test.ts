import { describe, expect, it } from 'vitest';
import { portfolioHistory } from '../src/core/history';

describe('portfolioHistory', () => {
  it('keeps the last close of an asset on a missing date', () => {
    const series = new Map([
      ['A', [{ date: '2026-01-01', close: 10 }, { date: '2026-01-02', close: 11 }, { date: '2026-01-03', close: 12 }]],
      ['B', [{ date: '2026-01-02', close: 5 }]],
      ['SOLD', [{ date: '2026-01-01', close: 99 }]],
    ]);
    expect(portfolioHistory(series, new Map([['A', 2], ['B', 1], ['SOLD', 0]]))).toEqual([
      { date: '2026-01-01', value: 20 }, { date: '2026-01-02', value: 27 }, { date: '2026-01-03', value: 29 },
    ]);
  });
});
