import { describe, expect, it } from 'vitest';
import type { Assignments, BrokerPosition, BrokerSnapshot } from '../src/brokers/types';
import { parseCsv, serializeCsv, type CsvTable } from '../src/core/csv';
import { planCsvUpdate } from '../src/core/csvUpdate';
import { allocate, evaluateLive, remainingParts, type LiveMarket } from '../src/core/live';
import { csvParts, evaluatePortfolio, type EvaluatedRow } from '../src/core/portfolio';
import { CSV, HEADER } from './fixture';

const quotes = new Map([['AAA', { price: 150, currency: 'USD' }], ['BBB.MI', { price: 120, currency: 'EUR' }]]);
const rates = { EUR: 1, USD: 0.9, GBP: 1.2 };
const position = (over: Partial<BrokerPosition> = {}): BrokerPosition => ({
  symbol: 'AAA', isin: null, name: 'Name', category: 'Stock', shares: 10, currency: 'USD', invested: 1000,
  price: null, priceSource: 'yahoo', issue: null, ...over,
});
const snapshot = (broker: BrokerSnapshot['broker'], ...positions: BrokerPosition[]): BrokerSnapshot =>
  ({ broker, asOf: null, syncedAt: '', positions, skipped: [] });
const market = (table: CsvTable, snapshots: BrokerSnapshot[], over: Partial<LiveMarket> = {}): LiveMarket =>
  ({ parts: csvParts(table), snapshots, aliases: {}, tickers: new Map(), quotes, rates, ...over });
const summary = (rows: EvaluatedRow[]): unknown[] => rows.filter((row) => row.shares !== 0)
  .map((row) => [row.symbol, row.shares.toFixed(5), row.invested?.toFixed(2)]).sort();
const live = (data: LiveMarket, assignments: Assignments): unknown[] => summary(evaluateLive(
  remainingParts(data.parts, allocate(data, assignments), data.snapshots),
  data.snapshots, data.aliases, data.tickers, data.quotes, data.rates,
));

function run(text: string, snapshots: BrokerSnapshot[], assignments: Assignments = {}, over: Partial<LiveMarket> = {}) {
  const table = parseCsv(text);
  const data = market(table, snapshots, over);
  const update = planCsvUpdate(table, data, assignments);
  const written = parseCsv(serializeCsv(update.table));
  const next = market(written, snapshots, over);
  // For all cases: the live view stays the same, and a second write changes nothing.
  expect(live(next, update.assignments)).toEqual(live(data, assignments));
  expect(planCsvUpdate(written, next, update.assignments).changes).toEqual([]);
  return {
    update, written,
    equal: () => expect(summary(evaluatePortfolio(written, quotes, rates))).toEqual(live(next, update.assignments)),
  };
}
const row = (cells: string): string => `${HEADER}\n${cells}\n`;

describe('planCsvUpdate', () => {
  it('changes nothing without broker data', () => {
    const { update } = run(CSV, []);
    expect(update.changes).toEqual([]);
    expect(serializeCsv(update.table)).toBe(CSV);
  });

  it('writes broker shares and keeps the others, with or without data later', () => {
    const { update, written, equal } = run(CSV, [
      snapshot('ibkr', position({ shares: 4, invested: 500 })),
      snapshot('traderepublic', position({ symbol: 'BBB.MI', shares: 12, currency: 'EUR', invested: 1200 })),
    ]);
    equal();
    expect(update.changes).toMatchObject([
      { symbol: 'AAA', before: 10, after: 10, costAfter: 990, brokers: [['ibkr', 4]], rest: 6 },
      { symbol: 'BBB.MI', before: 30, after: 32, costAfter: 3250, brokers: [['traderepublic', 12], ['flatex', 20]], rest: 0 },
    ]);
    expect(live(market(written, []), {})).toEqual([['AAA', '10.00000', '990.00'], ['BBB.MI', '32.00000', '3250.00']]);
    // A later sale at the broker leaves no false shares.
    expect(live(market(written, [snapshot('ibkr', position({ shares: 1, invested: 100 }))]), {})[0])
      .toEqual(['AAA', '7.00000', '630.00']);
  });

  it('keeps the text of the other rows', () => {
    const { written } = run(CSV, [snapshot('ibkr', position({ shares: 4, invested: 500 }))]);
    expect(serializeCsv(written).split('\n')[2]!.startsWith(CSV.split('\n')[2]!)).toBe(true);
  });

  it('writes the broker quantity for a rounding difference', () => {
    const { update, equal } = run(row('AAA;A;1.51303;100;;151.303;;;;;Stock;;;;;;;;;'),
      [snapshot('etoro', position({ shares: 1.513026, invested: 150 }))]);
    equal();
    expect(update.changes).toMatchObject([{ after: 1.513026, rest: 0 }]);
  });

  it('keeps manual quantities without broker data', () => {
    const { update, equal } = run(CSV, [snapshot('ibkr', position())],
      { AAA: { unassigned: { ibkr: 4, manual: 4, etoro: 2 } } });
    equal();
    expect(update.assignments).toEqual({ AAA: { Others: { manual: 4, etoro: 2 } } });
    expect(update.changes).toMatchObject([{ after: 16, rest: 6 }]);
  });

  it('sets a sold position to 0 and keeps the row', () => {
    const { update, written, equal } = run(row('AAA;A;5;;10;;50;;;2025-01-10;Stock;;;;50;5;10;;;'),
      [snapshot('flatex', position({ symbol: 'CCC', shares: 1 }))]);
    equal();
    expect(update.changes).toMatchObject([{ symbol: 'AAA', kind: 'sold', after: 0 }, { symbol: 'CCC', kind: 'new', after: 1 }]);
    expect(written.rows[0]!.slice(0, 3)).toEqual(['AAA', 'A', '0.0']);
  });

  it('does not accept an uncertain sale', () => {
    const empty = run(CSV, [snapshot('traderepublic')]).update;
    expect(empty.changes).toEqual([]);
    expect(empty.kept[0]!.symbol).toBe('BBB.MI');
    const isin = 'XX0000000001';
    const unknown = run(CSV, [snapshot('traderepublic', position({ symbol: isin, isin }))]).update;
    expect(unknown.changes).toEqual([]);
    expect(unknown.kept.map((item) => item.symbol)).toEqual(['BBB.MI', isin]);
  });

  it('uses the CSV cost only for an equal quantity', () => {
    const equal = run(CSV, [snapshot('ibkr', position({ invested: null }))]).update;
    expect(equal.changes).toMatchObject([{ after: 10, costAfter: 900, note: 'costo preso dal CSV' }]);
    const other = run(CSV, [snapshot('ibkr', position({ symbol: 'NEW', invested: null }))]).update;
    expect(other.changes).toEqual([]);
    expect(other.kept).toMatchObject([{ symbol: 'NEW' }]);
  });

  it('adds new positions and lists options, short positions and ambiguous codes', () => {
    const option = { underlying: 'AAA', right: 'C' as const, strike: 1, expiry: '2027-01-15', multiplier: 100 };
    const { update } = run(CSV, [
      snapshot('ibkr', position({ symbol: 'NEW', currency: 'GBP', invested: 100 }),
        position({ symbol: 'SHORT', shares: -5, invested: -50 }), position({ symbol: 'OPT', option })),
      snapshot('etoro', position({ symbol: 'NEW', shares: 2, invested: 30 })),
      snapshot('bitpanda', position({ symbol: 'BTC-EUR', category: 'Crypto', shares: 0.00212345, currency: 'EUR', invested: 100 }),
        position({ symbol: 'AAA', category: 'Altro' })),
    ]);
    expect(update.changes).toMatchObject([
      { symbol: 'NEW', kind: 'new', after: 12, costAfter: 147, brokers: [['ibkr', 10], ['etoro', 2]] },
      { symbol: 'BTC-EUR', kind: 'new', after: 0.00212345 },
    ]);
    expect(update.excluded.map((item) => item.symbol)).toEqual(['SHORT', 'OPT']);
    expect(update.kept.map((item) => item.symbol)).toEqual(['AAA']);
  });

  it('does not add a possible duplicate', () => {
    const { update } = run(CSV, [snapshot('etoro', position({ symbol: 'BBB.L', shares: 20 }))]);
    expect(update.changes).toEqual([]);
    expect(update.kept).toMatchObject([{ symbol: 'BBB.L' }]);
  });

  it('keeps the total of a row with USD and EUR costs', () => {
    const { update, equal } = run(row('AAA;A;20;100;50;500;250;;;;Stock;300;5;60;;;;;;'),
      [snapshot('ibkr', position({ shares: 3, invested: 310 }))]);
    equal();
    expect(update.changes).toMatchObject([{ after: 20, rest: 12 }]);
  });

  it('handles two rows of one symbol', () => {
    const { update } = run(`${row('AAA;A;10;100;;1000;;;;;Stock;;;;;;;;;')}AAA;A;30;100;;3000;;;;;Stock;;;;;;;;;\n`,
      [snapshot('ibkr', position({ shares: 20, invested: 2222 }))]);
    expect(update.changes.reduce((sum, item) => sum + item.after, 0)).toBe(40);
  });
});
