import { describe, expect, it } from 'vitest';
import type { BrokerPosition } from '../src/brokers/types';
import type { LiveMarket } from '../src/core/live';
import { fetchCryptoPrices, withCryptoPrices } from '../src/web/cryptoPrices';

const position: BrokerPosition = {
  symbol: 'BTC-EUR', isin: null, name: 'Bitcoin', category: 'Crypto', shares: 1, currency: 'EUR', invested: 1,
  price: { value: 40000, currency: 'EUR' }, priceSource: 'broker', issue: null,
};
const market: LiveMarket = {
  parts: [], aliases: {}, tickers: new Map(), quotes: new Map(), rates: { EUR: 1 },
  snapshots: [{ broker: 'bitpanda', asOf: null, syncedAt: '2026-01-01T00:00:00Z', positions: [position], skipped: [] }],
};
const price = (value: number): number =>
  withCryptoPrices(market, new Map([['BTC', value]]), '2026-01-02').snapshots[0]!.positions[0]!.price!.value;

describe('crypto prices', () => {
  it('replaces the broker price, but not with a very different one', () => {
    expect(price(50000)).toBe(50000);
    expect(price(300000)).toBe(40000);
    expect(price(100)).toBe(40000);
    expect(position.price!.value).toBe(40000);
  });

  it('keeps finite positive prices and returns null on a failure', async () => {
    const answer = { BTC: { EUR: '50000.5' }, BAD: { EUR: '-1' }, NONE: {} };
    expect(await fetchCryptoPrices(async () => new Response(JSON.stringify(answer))))
      .toEqual(new Map([['BTC', 50000.5]]));
    expect(await fetchCryptoPrices(async () => new Response('{}', { status: 500 }))).toBeNull();
    expect(await fetchCryptoPrices(async () => { throw new Error('offline'); })).toBeNull();
  });
});
