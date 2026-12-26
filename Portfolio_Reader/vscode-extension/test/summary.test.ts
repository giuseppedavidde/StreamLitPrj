import { describe, expect, it } from 'vitest';
import type { EvaluatedOption } from '../src/core/options';
import type { EvaluatedRow } from '../src/core/portfolio';
import { analysisCsv, optionsCsv, summarize } from '../src/core/summary';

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

describe('summarize without a cost', () => {
  it('keeps the value and leaves the gain out', () => {
    const summary = summarize([row('A', 'ETF', 100, 150), row('N', 'ETF', null, 40)]);
    expect(summary).toMatchObject({ value: 190, invested: 100, gain: 50, excluded: [], noCost: ['N'] });
    expect(summary.gainPct).toBeCloseTo(50);
  });
});

const option = (label: string, contracts: number, invested: number, value: number | null, expired = false): EvaluatedOption => ({
  symbol: label, label, broker: 'ibkr', underlying: 'ZZZ', right: 'P', strike: 30, expiry: '2027-01-15', multiplier: 100,
  contracts, currency: 'USD', daysToExpiry: 100, expired, price: 1, priceDate: '2026-03-09', priceSource: 'broker',
  invested, value, gain: value === null ? null : value - invested, gainPct: null,
});

describe('summarize with options', () => {
  const options = [
    option('LONG', 1, 100, 150), option('SHORT', -1, -200, -50), option('OLD', 1, 900, 900, true),
    option('BLIND', 1, 10, null),
  ];
  const summary = summarize([row('A', 'ETF', 300, 330)], options);

  it('adds the open options to the totals', () => {
    expect(summary).toMatchObject({ invested: 200, value: 430, gain: 230, gross: 600, count: 1, excluded: ['BLIND'] });
    expect(summary.gainPct).toBeCloseTo((230 / 600) * 100);
    expect(summary.options.map((item) => item.label)).toEqual(['LONG', 'SHORT', 'BLIND']);
    expect(summary.categories.map((category) => category.name)).toEqual(['ETF']);
    expect(summary.categories[0]!.rows.map((item) => item.symbol)).toEqual(['A']);
  });

  it('writes one line for each option', () => {
    const lines = optionsCsv(options).trim().split('\n');
    expect(lines).toHaveLength(5);
    expect(lines[2]).toBe('SHORT,ZZZ,Put,30,2027-01-15,100,-1,100,USD,1,2026-03-09,-200,-50,150,,open');
    expect(lines[3]).toContain('"expired, not in totals"');
  });
});
