import { describe, expect, it } from 'vitest';
import type { Assignments, BrokerPosition, BrokerSnapshot } from '../src/brokers/types';
import { parseCsv } from '../src/core/csv';
import {
  allocate, evaluateLive, heldShares, quantityDifferences, remainingParts, type LiveMarket,
} from '../src/core/live';
import { csvParts, evaluatePortfolio, type CsvPart } from '../src/core/portfolio';
import { CSV } from './fixture';

const quotes = new Map([['AAA', { price: 150, currency: 'USD' }], ['BBB.MI', { price: 120, currency: 'EUR' }]]);
const rates = { EUR: 1, USD: 0.9 };
const position = (over: Partial<BrokerPosition>): BrokerPosition => ({
  symbol: 'XX0000000001', isin: 'XX0000000001', name: 'Beta', category: 'Stock', shares: 10, currency: 'EUR',
  invested: 1000, price: null, priceSource: 'yahoo', issue: null, ...over,
});
const snapshot = (broker: BrokerSnapshot['broker'], ...positions: BrokerPosition[]): BrokerSnapshot =>
  ({ broker, asOf: null, syncedAt: '', positions, skipped: [] });
const table = () => parseCsv(CSV);
const market = (parts: CsvPart[], snapshots: BrokerSnapshot[], over: Partial<LiveMarket> = {}): LiveMarket =>
  ({ parts, snapshots, aliases: {}, tickers: new Map(), quotes, rates, ...over });
const remaining = (data: LiveMarket, assignments: Assignments = {}): CsvPart[] =>
  remainingParts(data.parts, allocate(data, assignments), data.snapshots);
const part = (shares = 10, investedUsd = 1000, over: Partial<CsvPart> = {}): CsvPart =>
  ({ symbol: 'AAA', category: 'Stock', part: 'unassigned', shares, investedUsd, investedEur: 0, ...over });

describe('evaluateLive', () => {
  it('agrees with evaluatePortfolio without snapshots', () => {
    const source = parseCsv(`${CSV}DDD;Delta${';'.repeat(18)}\n`);
    for (const usd of [rates, { EUR: 1 }]) {
      const expected = evaluatePortfolio(source, quotes, usd);
      const actual = evaluateLive(csvParts(source), [], {}, new Map(), quotes, usd);
      expect(actual.map((row) => row.symbol)).toEqual(expected.map((row) => row.symbol));
      actual.forEach((row, index) => {
        for (const [key, value] of Object.entries(expected[index]!)) {
          const got = row[key as keyof typeof row];
          if (typeof value === 'number') expect(got, key).toBeCloseTo(value, 6);
          else expect(got, key).toBe(value);
        }
      });
    }
  });

  it('replaces the Trade Republic parts and merges by alias', () => {
    const tr = snapshot('traderepublic', position({ shares: 12, invested: 1200 }));
    const parts = remaining(market(csvParts(table()), [tr]));
    expect(parts.map((part) => [part.symbol, part.part, part.shares])).toEqual([
      ['AAA', 'unassigned', 10], ['BBB.MI', 'Flatex', 20],
    ]);
    const tickers = new Map([['XX0000000001', 'BBB.MI']]);
    const rows = evaluateLive(parts, [tr], {}, tickers, quotes, rates);
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ symbol: 'BBB.MI', shares: 32, invested: 3250, value: 3840 });
    expect(evaluateLive(parts, [tr], { 'BBB.MI': 'XX0000000001' }, new Map(), quotes, rates)).toHaveLength(2);
    // Same text before the dot, but not the same symbol: two rows.
    expect(evaluateLive(parts, [tr], {}, new Map([['XX0000000001', 'BBB.DE']]), quotes, rates)).toHaveLength(3);
  });

  it('prefers the price source of the position and gives null for one unknown amount', () => {
    const rows = evaluateLive([], [
      snapshot('etoro', position({ symbol: 'AAA', isin: null, currency: 'USD', invested: 10, shares: 1, priceSource: 'broker', price: { value: 200, currency: 'USD' } })),
      snapshot('ibkr', position({ symbol: 'ZZZ', isin: null, invested: null, price: { value: 7, currency: 'EUR' } })),
      snapshot('bitpanda', position({ symbol: 'NOPRICE', isin: null })),
    ], {}, new Map(), quotes, rates);
    expect(rows[0]).toMatchObject({ value: 180, invested: 9, priceUsd: 200 });
    expect(rows[1]).toMatchObject({ value: 70, invested: null, gain: null, gainPct: null });
    expect(rows[2]).toMatchObject({ value: null, gain: null });
  });

  it('values a short stock and ignores an option', () => {
    const rows = evaluateLive([], [snapshot('ibkr',
      position({ symbol: 'SSS', isin: null, shares: -100, invested: -3440, price: { value: 35.53, currency: 'EUR' } }),
      position({
        symbol: 'ZZZ270115C00030000', isin: null, shares: 1, currency: 'USD',
        option: { underlying: 'ZZZ', right: 'C', strike: 30, expiry: '2027-01-15', multiplier: 100 },
      }),
    )], {}, new Map(), quotes, rates);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ shares: -100, invested: -3440 });
    expect(rows[0]!.value).toBeCloseTo(-3553);
    expect(rows[0]!.priceEur).toBeCloseTo(35.53);
    expect(rows[0]!.gain).toBeCloseTo(-113);
    expect(rows[0]!.gainPct).toBeLessThan(0);
  });

  it('removes Others and unassigned parts only if the owner has data', () => {
    const parts = csvParts(table());
    const free = (assignments: Assignments): number => allocate(market(parts, []), assignments)
      .filter((item) => item.symbol === 'AAA').reduce((sum, item) => sum + item.free, 0);
    expect(free({})).toBe(10);
    const assignments = { AAA: { unassigned: 'ibkr' as const } };
    expect(free(assignments)).toBe(0);
    expect(allocate(market(parts, []), assignments).every((item) => item.excess === 0)).toBe(true);
    expect(remaining(market(parts, []), assignments).some((part) => part.symbol === 'AAA')).toBe(true);
    expect(remaining(market(parts, [snapshot('ibkr')]), assignments).some((part) => part.symbol === 'AAA')).toBe(false);
  });

  it('lists quantity differences of the imports', () => {
    const flatex = snapshot('flatex', position({ symbol: 'BBB.MI', isin: null, shares: 19 }));
    const data = market(csvParts(table()), [flatex]);
    expect(quantityDifferences(data, allocate(data, {})))
      .toEqual([{ broker: 'flatex', symbol: 'BBB.MI', csv: 20, imported: 19 }]);
  });
});

describe('split of a CSV part', () => {
  const both = { AAA: { unassigned: { ibkr: 6, bitpanda: 4 } } };
  const manual = { AAA: { unassigned: { ibkr: 6, manual: 4 } } };

  it('removes only the quantity of an owner with data, with its cost', () => {
    const [rest] = remaining(market([part()], [snapshot('ibkr')]), both);
    expect(rest!.shares).toBeCloseTo(4);
    expect(rest!.investedUsd).toBeCloseTo(400);
    expect(remaining(market([part()], [snapshot('ibkr'), snapshot('bitpanda')]), both)).toEqual([]);
  });

  it('keeps the manual quantity and lists the free quantity', () => {
    expect(remaining(market([part()], [snapshot('ibkr')]), manual)[0]!.shares).toBeCloseTo(4);
    expect(allocate(market([part()], []), manual)[0]!.free).toBe(0);
    expect(allocate(market([part()], []), { AAA: { unassigned: { ibkr: 6 } } })[0]!.free).toBe(4);
  });

  it('counts each share one time in the total', () => {
    const ibkr = snapshot('ibkr', position({ symbol: 'AAA', isin: null, shares: 6, currency: 'USD', invested: 700 }));
    const rows = evaluateLive(remaining(market([part()], [ibkr]), manual), [ibkr], {}, new Map(), quotes, rates);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.shares).toBeCloseTo(10);
    expect(rows[0]!.value).toBeCloseTo(1350);
    expect(rows[0]!.invested).toBeCloseTo(990);
  });

  it('reduces a split above the CSV shares in proportion', () => {
    const [rest] = remaining(market([part(5, 500)], [snapshot('ibkr')]), manual);
    expect(rest!.shares).toBeCloseTo(2);
    expect(rest!.investedUsd).toBeCloseTo(200);
    expect(allocate(market([part(5, 500)], []), manual)[0]!.excess).toBe(5);
  });

  it('uses the sum of two rows of one symbol', () => {
    const rest = remaining(market([part(10), part(30)], [snapshot('ibkr')]), { AAA: { unassigned: { ibkr: 20 } } });
    expect(rest.map((item) => item.shares)).toEqual([5, 15]);
  });

  it('finds held shares by ISIN and ignores an option', () => {
    const option = { underlying: 'AAA', right: 'C' as const, strike: 1, expiry: '2027-01-15', multiplier: 100 };
    const ibkr = snapshot('ibkr', position({ shares: 7 }), position({ shares: 1, option }));
    const tickers = new Map([['XX0000000001', 'AAA']]);
    expect(heldShares(market([part()], [ibkr], { tickers }))).toEqual({ AAA: { ibkr: 7 } });
  });

  it('adds an assigned quantity to the CSV side of the differences', () => {
    const flatex = snapshot('flatex', position({ symbol: 'AAA', isin: null, shares: 5 }));
    const data = market([part()], [flatex]);
    expect(quantityDifferences(data, allocate(data, { AAA: { unassigned: { flatex: 6 } } })))
      .toEqual([{ broker: 'flatex', symbol: 'AAA', csv: 6, imported: 5 }]);
  });
});

const held = (shares: number, over: Partial<BrokerPosition> = {}): BrokerPosition =>
  position({ symbol: 'AAA', isin: null, currency: 'USD', shares, ...over });

describe('automatic allocation', () => {
  const total = (data: LiveMarket, assignments: Assignments = {}): number =>
    evaluateLive(remaining(data, assignments), data.snapshots, data.aliases, data.tickers, data.quotes, data.rates)
      .reduce((sum, row) => sum + row.shares, 0);

  it('keeps the remainder of a CSV that is larger than the broker', () => {
    const data = market([part()], [snapshot('ibkr', held(6))]);
    expect(allocate(data, {})[0]).toMatchObject({ auto: [['ibkr', 6]], free: 4, rest: 4 });
    expect(remaining(data)[0]!.investedUsd).toBeCloseTo(400);
    expect(total(data)).toBeCloseTo(10);
  });

  it('shows the broker quantity if the CSV is smaller than the brokers', () => {
    const data = market([part()], [snapshot('ibkr', held(8)), snapshot('etoro', held(7))]);
    expect(allocate(data, {})[0]!.auto).toEqual([['ibkr', 8], ['etoro', 2]]);
    expect(remaining(data)).toEqual([]);
    expect(total(data)).toBeCloseTo(15);
  });

  it('uses an equal quantity first', () => {
    const data = market([part(7)], [snapshot('ibkr', held(8)), snapshot('etoro', held(7))]);
    expect(allocate(data, {})[0]!.auto).toEqual([['etoro', 7]]);
  });

  it('gives the shares to the broker column first', () => {
    const data = market(
      [part(10, 1000, { part: 'Trade Republic' }), part(5, 500, { part: 'Others' })],
      [snapshot('traderepublic', held(12))],
    );
    expect(allocate(data, {})[0]).toMatchObject({ part: 'Others', auto: [['traderepublic', 2]], rest: 3 });
    expect(total(data)).toBeCloseTo(15);
  });

  it('does not use the same broker shares two times', () => {
    const data = market([part(5, 500, { part: 'Others' }), part(5, 500)], [snapshot('ibkr', held(6))]);
    const result = allocate(data, {});
    expect(result.flatMap((item) => item.auto).reduce((sum, [, value]) => sum + value, 0)).toBe(6);
    expect(result.reduce((sum, item) => sum + item.rest, 0)).toBe(4);
  });

  it('gives the manual quantity precedence', () => {
    const data = market([part()], [snapshot('ibkr', held(10))]);
    expect(allocate(data, { AAA: { unassigned: { manual: 4 } } })[0]).toMatchObject({ auto: [['ibkr', 6]], rest: 4 });
  });

  it('keeps in the CSV the shares of an owner without data', () => {
    const data = market([part()], [snapshot('ibkr', held(10))]);
    expect(allocate(data, { AAA: { unassigned: 'etoro' } })[0]).toMatchObject({ auto: [], rest: 10 });
  });

  it('keeps all CSV shares without snapshots', () => {
    expect(allocate(market([part()], []), {})[0]!.rest).toBe(10);
  });

  it('gets no shares from a short position or an option', () => {
    const option = { underlying: 'AAA', right: 'C' as const, strike: 1, expiry: '2027-01-15', multiplier: 100 };
    const data = market([part()], [snapshot('ibkr', held(-5), held(1, { option }))]);
    expect(allocate(data, {})[0]!.auto).toEqual([]);
  });

  it('gives no difference for automatically matched shares', () => {
    const data = market([part()], [snapshot('flatex', held(10))]);
    expect(quantityDifferences(data, allocate(data, {}))).toEqual([]);
  });

  it('ignores a rounding remainder: the broker quantity wins', () => {
    for (const [csv, broker] of [[1.51303, 1.513026], [1.03258, 1.032578], [36.58195, 36.581954]] as const) {
      const data = market([part(csv)], [snapshot('etoro', held(broker))]);
      expect(allocate(data, {})[0]).toMatchObject({ auto: [['etoro', broker]], free: 0, rest: 0 });
      expect(remaining(data)).toEqual([]);
      expect(total(data)).toBe(broker);
    }
  });

  it('keeps a real crypto remainder', () => {
    const data = market([part(0.5)], [snapshot('etoro', held(0.4999))]);
    expect(allocate(data, {})[0]!.rest).toBeCloseTo(0.0001);
  });

  it('uses the tolerance for the broker columns and the differences', () => {
    const data = market(
      [part(1.51303, 100, { part: 'Flatex' }), part(5, 500, { part: 'Others' })], [snapshot('flatex', held(1.513034))],
    );
    expect(allocate(data, {})[0]).toMatchObject({ auto: [], rest: 5 });
    expect(quantityDifferences(data, allocate(data, {}))).toEqual([]);
  });
});

describe('instrument matching', () => {
  const ISIN = 'XX0000000001';
  const tickers = new Map([[ISIN, 'AAA']]);
  const matches = (
    symbol: string, broker: BrokerSnapshot['broker'], over: Partial<BrokerPosition> = {},
    extra: Partial<LiveMarket> = {}, category = 'Stock',
  ): number => allocate(
    market([part(10, 1000, { symbol, category })], [snapshot(broker, held(10, over))], extra), {},
  )[0]!.auto.length;

  it('matches by ISIN from the tickers', () => {
    expect(matches('AAA', 'traderepublic', { symbol: ISIN, isin: ISIN }, { tickers })).toBe(1);
    expect(matches(ISIN, 'etoro', {}, { tickers })).toBe(1);
  });

  it('matches the two spellings of a share class', () => {
    expect(matches('BRK-B', 'etoro', { symbol: 'BRK.B' })).toBe(1);
  });

  it('matches a crypto by its code', () => {
    const coin: Partial<BrokerPosition> = { symbol: 'BTC-EUR', category: 'Crypto' };
    expect(matches('BTC-USD', 'bitpanda', coin, {}, 'Crypto')).toBe(1);
    expect(matches('BTC', 'bitpanda', coin, {}, 'Crypto')).toBe(1);
    expect(matches('BTC', 'bitpanda', coin)).toBe(0);
  });

  it('matches by alias', () => {
    expect(matches('ZZZ', 'traderepublic', { symbol: ISIN, isin: ISIN }, { aliases: { ZZZ: ISIN } })).toBe(1);
  });

  it('matches two exchanges only with the same price', () => {
    const run = (london: number | null): number => matches('FWRA.MI', 'traderepublic', { symbol: ISIN, isin: ISIN }, {
      tickers: new Map([[ISIN, 'FWRA.L']]),
      quotes: new Map([
        ['FWRA.MI', { price: 6, currency: 'EUR' }],
        ...(london === null ? [] : [['FWRA.L', { price: london, currency: 'USD' }] as const]),
      ]),
    });
    expect(run(6.7)).toBe(1);
    expect(run(9)).toBe(0);
    expect(run(null)).toBe(0);
  });

  it('does not match a symbol without a suffix with a listed one', () => {
    const quote = { price: 700, currency: 'EUR' };
    expect(matches('ASML', 'etoro', { symbol: 'ASML.AS' }, {
      quotes: new Map([['ASML', quote], ['ASML.AS', quote]]),
    })).toBe(0);
  });

  it('refuses a very different price', () => {
    expect(matches('AAA', 'etoro', { price: { value: 10, currency: 'USD' } })).toBe(0);
  });

  it('refuses a Bitpanda code that is not a crypto', () => {
    expect(matches('AAA', 'bitpanda', { category: 'Altro' })).toBe(0);
  });
});
