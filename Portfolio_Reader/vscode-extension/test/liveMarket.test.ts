import { describe, expect, it } from 'vitest';
import type { BrokerSnapshot } from '../src/brokers/types';
import { fetchMarket } from '../src/market/liveMarket';

const position = (symbol: string, isin: string | null) => ({
  symbol, isin, name: symbol, category: 'Stock', shares: 1, currency: 'EUR', invested: 1,
  price: null, priceSource: 'yahoo' as const, issue: null,
});
const snapshot: BrokerSnapshot = {
  broker: 'flatex', asOf: null, syncedAt: '2026-01-01T00:00:00Z', skipped: [],
  positions: [position('XX0000000001', 'XX0000000001'), position('XX0000000002', 'XX0000000002'), position('AAA', null)],
};

describe('fetchMarket', () => {
  it('uses a known ticker and an alias, and gives each symbol once', async () => {
    const asked: string[][] = [];
    const { market, symbols } = await fetchMarket({
      table: { columns: ['Symbol', 'Category'], rows: [['AAA', 'Stock']], eol: '\n', bom: false },
      snapshots: [snapshot],
      aliases: { 'NEW.DE': 'XX0000000002' },
      known: new Map([['XX0000000001', 'OLD.DE']]),
      yahoo: {
        ticker: async () => null,
        market: async (list) => {
          asked.push([...list]);
          return { quotes: new Map(), rates: { EUR: 1 } };
        },
      },
      log: () => undefined,
    });
    expect(market.tickers).toEqual(new Map([['XX0000000001', 'OLD.DE'], ['XX0000000002', 'NEW.DE']]));
    expect(symbols).toEqual(['AAA', 'OLD.DE', 'NEW.DE']);
    expect(asked).toEqual([symbols]);
  });
});
