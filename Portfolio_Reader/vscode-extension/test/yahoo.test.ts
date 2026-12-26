import { describe, expect, it } from 'vitest';
import { toBars, YahooClient } from '../src/market/yahoo';

const stamp = (iso: string): number => Date.parse(iso) / 1000;
const chart = (close: number, currency = 'USD') => ({
  chart: { result: [{ meta: { currency }, timestamp: [stamp('2026-01-02T15:00:00Z')], indicators: { quote: [{ close: [close], volume: [10] }] } }] },
});

function fake(answer: (url: string) => [status: number, body?: unknown]): { fetch: typeof fetch; urls: string[] } {
  const urls: string[] = [];
  return {
    urls,
    fetch: (async (input: unknown) => {
      const url = String(input);
      urls.push(url);
      const [status, body] = answer(url);
      return new Response(JSON.stringify(body ?? {}), { status });
    }) as typeof fetch,
  };
}

describe('toBars', () => {
  it('uses the adjusted close, skips null and uses the exchange date', () => {
    const bars = toBars({
      meta: { exchangeTimezoneName: 'Asia/Tokyo' },
      timestamp: [stamp('2026-01-01T20:00:00Z'), stamp('2026-01-03T00:00:00Z')],
      indicators: { quote: [{ close: [100, 101], volume: [5, 6] }], adjclose: [{ adjclose: [99, null] }] },
    });
    expect(bars).toEqual([{ date: '2026-01-02', close: 99, volume: 5 }]);
  });
});

describe('YahooClient', () => {
  it('keeps a quote for 15 minutes', async () => {
    const api = fake(() => [200, chart(10)]);
    let time = 0;
    const client = new YahooClient(api.fetch, () => time);
    await client.quote('AAA');
    time = 14 * 60_000;
    await client.quote('AAA');
    expect(api.urls).toHaveLength(1);
    time = 16 * 60_000;
    await client.quote('AAA');
    expect(api.urls).toHaveLength(2);
  });

  it('tries the second host after HTTP 429', async () => {
    const api = fake((url) => (url.includes('query1') ? [429] : [200, chart(10)]));
    await expect(new YahooClient(api.fetch).quote('AAA')).resolves.toMatchObject({ price: 10, currency: 'USD', date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    expect(api.urls[1]).toContain('query2');
  });

  it('does not try the second host after HTTP 404', async () => {
    const api = fake(() => [404]);
    await expect(new YahooClient(api.fetch).quote('AAA')).rejects.toThrow('HTTP 404');
    expect(api.urls).toHaveLength(1);
  });

  it('resolves an ISIN through the search endpoint', async () => {
    const api = fake((url) => (url.includes('/search') ? [200, { quotes: [{ symbol: 'ZZZ.DE' }] }] : [200, chart(10, 'EUR')]));
    await new YahooClient(api.fetch).quote('XX0000000000');
    expect(api.urls[0]).toContain('q=XX0000000000');
    expect(api.urls[1]).toContain('/chart/ZZZ.DE');
  });

  it('converts GBp and leaves a missing symbol out', async () => {
    const api = fake((url) => {
      if (url.includes('NOPE')) return [404];
      return url.includes('GBPEUR') ? [200, chart(1.2, 'EUR')] : url.includes('USDEUR') ? [200, chart(0.9, 'EUR')] : [200, chart(250, 'GBp')];
    });
    const log: string[] = [];
    const { quotes, rates } = await new YahooClient(api.fetch).market(['LLL.L', 'NOPE'], (line) => log.push(line));
    expect([...quotes.keys()]).toEqual(['LLL.L']);
    expect(rates.GBp).toBeCloseTo(0.012);
    expect(rates.USD).toBeCloseTo(0.9);
    expect(log.join()).toContain('NOPE');
  });
});

describe('YahooClient for brokers', () => {
  it('gives the ticker of an ISIN, or null', async () => {
    const api = fake((url) => (url.includes('XX0000000000') ? [200, { quotes: [{ symbol: 'ZZZ.DE' }] }] : [404]));
    const client = new YahooClient(api.fetch);
    expect(await client.ticker('XX0000000000')).toBe('ZZZ.DE');
    expect(await client.ticker('XX0000000019')).toBeNull();
  });

  it('adds the requested currencies to the rates', async () => {
    const api = fake(() => [200, chart(0.9, 'EUR')]);
    const { rates } = await new YahooClient(api.fetch).market([], () => undefined, ['CHF', 'EUR']);
    expect(Object.keys(rates).sort()).toEqual(['CHF', 'EUR', 'USD']);
  });
});
