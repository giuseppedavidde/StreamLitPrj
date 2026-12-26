import { describe, expect, it } from 'vitest';
import { buildHistory } from '../src/core/history';

describe('buildHistory', () => {
  it('calculates the indicators on trading days and fills each calendar day', () => {
    const bars = [
      { date: '2026-01-02', close: 10, volume: 100 },
      { date: '2026-01-05', close: 12, volume: 200 },
      { date: '2026-01-06', close: 11, volume: 300 },
      { date: '2026-01-07', close: 11, volume: 400 },
    ];
    const rows = buildHistory(bars, '2026-01-01', '2026-01-08', 2);
    expect(rows.map((row) => row.date)).toHaveLength(8);
    expect(rows.map((row) => row.ma)).toEqual([null, null, null, null, 11, 11.5, 11, 11]);
    expect(rows.map((row) => row.obv)).toEqual([null, 0, 0, 0, 200, -100, -100, -100]);
    expect(rows[0]!.price).toBeNull();
  });
});
