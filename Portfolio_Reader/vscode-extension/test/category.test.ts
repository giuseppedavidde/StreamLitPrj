import { describe, expect, it } from 'vitest';
import type { BrokerSnapshot } from '../src/brokers/types';
import { evaluateLive, instrumentCategory, yahooSymbol } from '../src/core/live';

describe('instrument type', () => {
  it('turns a Stock into an ETF only if the market data says so', () => {
    expect(instrumentCategory('Stock', ['ETF'])).toBe('ETF');
    expect(instrumentCategory('Stock', ['EQUITY', undefined])).toBe('Stock');
    expect(instrumentCategory('Crypto', ['ETF'])).toBe('Crypto');
  });

  const position = {
    symbol: 'ALPHA.MI', isin: 'IE00XXXXXXX1', name: 'Alpha', category: 'Stock', shares: 2, currency: 'EUR',
    invested: 10, price: null, priceSource: 'yahoo' as const, issue: null,
  };
  const snapshot: BrokerSnapshot = { broker: 'ibkr', asOf: null, syncedAt: '2026-01-01', positions: [position], skipped: [] };
  const tickers = new Map([['IE00XXXXXXX1', 'OTHER.SG']]);

  it('keeps the symbol of the broker and sets the category from the quote', () => {
    const quotes = new Map([['ALPHA.MI', { price: 6, currency: 'EUR', type: 'ETF' }]]);
    const [row] = evaluateLive([], [snapshot], {}, tickers, quotes, { EUR: 1, USD: 1 });
    expect(row).toMatchObject({ symbol: 'ALPHA.MI', category: 'ETF', value: 12 });
  });

  it('asks Yahoo for BRK-B', () => {
    expect(yahooSymbol({ ...position, symbol: 'BRK.B', isin: null }, new Map())).toBe('BRK-B');
  });
});
