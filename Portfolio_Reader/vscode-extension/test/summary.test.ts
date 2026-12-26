import { describe, expect, it } from 'vitest';
import type { EvaluatedRow } from '../src/core/portfolio';
import { analysisCsv, summarize } from '../src/core/summary';

const row = (symbol: string, category: string, invested: number | null, value: number | null): EvaluatedRow => {
  const gain = invested === null || value === null ? null : value - invested;
  return {
    symbol, category, invested, value, shares: 1, priceUsd: null, priceEur: value, costUsd: null, costEur: invested,
    gain, gainPct: gain === null ? null : (gain / invested!) * 100,
  };
};

describe('summarize', () => {
  const rows = [row('B', 'Stock', 100, 150), row('A', 'ETF', 200, 180), row('C', ' ', 100, 100), row('D', 'ETF', 50, null)];
  const summary = summarize(rows);

  it('totals the valued rows and lists the excluded symbols', () => {
    expect(summary).toMatchObject({ invested: 400, value: 430, gain: 30, excluded: ['D'] });
    expect(summary.gainPct).toBeCloseTo(7.5);
  });

  it('sorts categories and ignores a blank category', () => {
    expect(summary.categories.map((category) => category.name)).toEqual(['ETF', 'Stock']);
    expect(summary.categories[0]).toMatchObject({ invested: 200, value: 180 });
  });

  it('selects the best and the worst symbol', () => {
    expect([summary.best!.symbol, summary.worst!.symbol]).toEqual(['B', 'A']);
  });

  it('gives 0 percent without invested capital', () => {
    expect(summarize([]).gainPct).toBe(0);
  });
});

describe('analysisCsv', () => {
  it('writes the headers, empty null fields and quoted fields', () => {
    const [header, first] = analysisCsv([row('A,"x', 'ETF', 50, null)]).split('\n');
    expect(header).toBe(
      'Symbol,BEGINNING: Invested Capital (EUR),TODAY: Invested Capital (EUR),Shares,Share Value (USD),Share Value (EUR),Share Cost (USD),Share Cost (EUR),Gain (EUR),Gain %',
    );
    expect(first).toBe('"A,""x",50,,1,,,,50,,');
  });
});
