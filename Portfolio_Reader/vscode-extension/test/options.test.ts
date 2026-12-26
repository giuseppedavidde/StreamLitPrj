import { describe, expect, it } from 'vitest';
import type { BrokerPosition, BrokerSnapshot, OptionDetails } from '../src/brokers/types';
import { evaluateOptions, optionQuoteSymbol } from '../src/core/options';
import type { Quote } from '../src/core/portfolio';

const DATE = '2026-03-10';
const rates = { USD: 0.9 };
const position = (
  shares: number, invested: number, price: number, over: Partial<OptionDetails> = {},
): BrokerPosition => ({
  symbol: 'ZZZ270115C00030000', isin: null, name: 'Zeta call', category: 'Opzione', shares, currency: 'USD', invested,
  price: { value: price, currency: 'USD', date: '2026-03-09' }, priceSource: 'broker', issue: null,
  option: { underlying: 'ZZZ', right: 'C', strike: 30, expiry: '2027-01-15', multiplier: 100, ...over },
});
const snapshot = (...positions: BrokerPosition[]): BrokerSnapshot =>
  ({ broker: 'ibkr', asOf: '2026-03-09', syncedAt: '', positions, skipped: [] });
const one = (item: BrokerPosition, quotes = new Map<string, Quote>()) =>
  evaluateOptions([snapshot(item)], quotes, rates, DATE)[0]!;

describe('evaluateOptions', () => {
  it('values long and short contracts with the multiplier', () => {
    const cases: [BrokerPosition, number, number, number, number][] = [
      [position(2, 500, 3), 540, 450, 90, 20],
      [position(-1, -200, 0.5), -45, -180, 135, 75],
      [position(-1, -200, 3), -270, -180, -90, -50],
    ];
    for (const [item, value, invested, gain, gainPct] of cases) {
      const result = one(item);
      expect(result.value).toBeCloseTo(value);
      expect(result.invested).toBeCloseTo(invested);
      expect(result.gain).toBeCloseTo(gain);
      expect(result.gainPct).toBeCloseTo(gainPct);
    }
  });

  it('marks a contract as expired only after its expiry day', () => {
    const last = position(1, 100, 1, { expiry: DATE });
    expect(one(last)).toMatchObject({ expired: false, daysToExpiry: 0 });
    expect(optionQuoteSymbol(last, DATE)).toBe('ZZZ270115C00030000');
    const gone = position(1, 100, 1, { expiry: '2026-03-09' });
    expect(one(gone)).toMatchObject({ expired: true, daysToExpiry: -1 });
    expect(optionQuoteSymbol(gone, DATE)).toBeNull();
  });

  it('uses a Yahoo price only if its day is later', () => {
    const quote = (date: string) => new Map([['ZZZ270115C00030000', { price: 4, currency: 'USD', date }]]);
    expect(one(position(1, 100, 3), quote(DATE))).toMatchObject({ price: 4, priceSource: 'yahoo', priceDate: DATE });
    expect(one(position(1, 100, 3), quote('2026-03-09')))
      .toMatchObject({ price: 3, priceSource: 'broker', priceDate: '2026-03-09' });
  });

  it('gives null amounts without a rate and orders by expiry', () => {
    const result = evaluateOptions([snapshot(
      position(1, 100, 1), position(1, 100, 1, { expiry: '2026-06-19' }),
    )], new Map(), {}, DATE);
    expect(result.map((item) => item.expiry)).toEqual(['2026-06-19', '2027-01-15']);
    expect(result[0]).toMatchObject({ value: null, invested: null, gain: null, gainPct: null });
  });
});
