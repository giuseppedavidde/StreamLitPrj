import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { refresh, SetupError } from '../src/cloud/refresh';
import { parseAutoState } from '../src/core/autoState';

const ENV = {
  IBKR_FLEX_TOKEN: 'synthetic-flex-token', IBKR_FLEX_QUERY_ID: '42', BITPANDA_API_KEY: 'synthetic-bitpanda-key',
  ETORO_API_KEY: 'synthetic-etoro-key', ETORO_USER_KEY: 'synthetic-user-key',
};
const SYMBOLS = ['AAA', 'BBB.MI', 'BTC-EUR', 'EEE'];
const FIRST = '2026-03-10T08:00:00.000Z';
const SECOND = '2026-03-10T12:00:00.000Z';
const PUBLISHED = '2026-03-01T00:00:00.000Z';

interface Faults { bitpanda?: number; yahoo?: number; symbol?: string; brokers?: number; price?: number }

function fakeFetch(faults: Faults = {}): typeof fetch {
  const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status });
  const value = (amount: number) => ({ value: String(amount) });
  return (async (input: unknown) => {
    const url = new URL(String(input));
    if (url.host.endsWith('finance.yahoo.com')) {
      const symbol = decodeURIComponent(url.pathname.split('/').at(-1)!);
      if (faults.yahoo) return json({}, faults.yahoo);
      if (symbol === faults.symbol || (!SYMBOLS.includes(symbol) && symbol !== 'USDEUR=X')) return json({}, 404);
      const close = symbol === 'USDEUR=X' ? 0.9 : faults.price ?? 100;
      return json({ chart: { result: [{
        meta: { currency: symbol === 'AAA' || symbol === 'EEE' ? 'USD' : 'EUR' },
        timestamp: [Date.parse('2026-03-09T15:00:00Z') / 1000], indicators: { quote: [{ close: [close] }] },
      }] } });
    }
    if (faults.brokers) return json({}, faults.brokers);
    if (url.host === 'ndcdyn.interactivebrokers.com') {
      return new Response(url.pathname.endsWith('SendRequest')
        ? '<FlexStatementResponse><Status>Success</Status><ReferenceCode>1</ReferenceCode></FlexStatementResponse>'
        : '<FlexQueryResponse><OpenPositions><OpenPosition symbol="AAA" assetCategory="STK" listingExchange="NASDAQ" '
          + 'currency="USD" position="4" costBasisMoney="500" markPrice="150" /></OpenPositions></FlexQueryResponse>');
    }
    if (url.host === 'api.public.bitpanda.com') {
      if (faults.bitpanda) return json({}, faults.bitpanda);
      if (url.pathname.endsWith('/portfolio')) return json({ data: [{ asset_id: 'btc', balance: value(0.5) }] });
      if (url.pathname.endsWith('/assets')) return json({ data: [{ id: 'btc', symbol: 'BTC', type: 'CRYPTOCOIN' }] });
      return json({ data: [{ operation_type: 'deposit', transactions: [{
        status: 'BOOKED_BALANCE_CHANGED', asset_id: 'btc', asset_amount: value(0.5), flow: 'INCOMING',
        credited_at: '2026-01-01', transaction_type: 'deposit',
      }] }] });
    }
    if (url.pathname.endsWith('/portfolio')) {
      return json({ clientPortfolio: { positions: [{
        positionID: 1, instrumentID: 5, isBuy: true, leverage: 1, settlementTypeID: 1, units: 2, amount: 100,
      }] } });
    }
    if (url.pathname.endsWith('/rates')) return json({ rates: [{ instrumentID: 5, bid: 60, conversionRateBid: 1 }] });
    if (url.pathname.endsWith('/instrument-types')) {
      return json({ instrumentTypes: [{ instrumentTypeID: 1, instrumentTypeDescription: 'Stocks' }] });
    }
    return json({ instrumentDisplayDatas: [{ instrumentID: 5, symbolFull: 'EEE', instrumentTypeID: 1 }] });
  }) as typeof fetch;
}

let root: string;
const writeState = (depositCosts: Record<string, number> | undefined): void => {
  writeFileSync(join(root, 'Portfolio', 'web', 'state.json'), JSON.stringify({
    version: 1, publishedAt: PUBLISHED, openings: {}, assignments: {}, excluded: [], aliases: {},
    market: {
      quotes: SYMBOLS.map((symbol) => [symbol, { price: 7, currency: 'EUR', date: '2026-02-27' }]),
      rates: { EUR: 1, USD: 0.95 }, tickers: [],
    },
    depositCosts,
  }));
};
const run = async (
  at: string, faults: Faults = {}, previous: string | null = null, env: Record<string, string> = ENV,
) => {
  const result = await refresh(root, previous, env, {
    fetch: fakeFetch(faults), now: () => new Date(at), wait: async () => undefined,
  });
  const state = parseAutoState(result.text);
  return { ...result, state, quote: new Map(state.market.quotes) };
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'cloud-'));
  mkdirSync(join(root, 'Portfolio', 'web'), { recursive: true });
  writeState({ BTC: 1000 });
  writeFileSync(join(root, 'My_Portfolio.csv'), 'Symbol;Name;Shares;Category\nBBB.MI;Beta;1;ETF\n');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('refresh', () => {
  it('refreshes all parts, without keys, and gives a report with fixed words', async () => {
    const result = await run(FIRST);
    expect(result.report).toEqual(['ibkr: ok', 'bitpanda: ok', 'etoro: ok', 'prezzi: ok']);
    expect(result.state).toMatchObject({ checkedAt: FIRST, pricesAt: FIRST, pricesError: null });
    expect([...result.quote.keys()].sort()).toEqual(SYMBOLS);
    expect(result.quote.get('AAA')?.price).toBe(100);
    expect(result.state.market.rates.USD).toBe(0.9);
    for (const key of Object.values(ENV).filter((item) => item !== '42')) {
      expect(result.text).not.toContain(key);
      expect(result.report.join()).not.toContain(key);
    }
  });

  it('keeps the old snapshot of a broker that fails', async () => {
    const first = await run(FIRST);
    const result = await run(SECOND, { bitpanda: 401 }, first.text);
    expect(result.report).toEqual(['ibkr: ok', 'bitpanda: errore', 'etoro: ok', 'prezzi: ok']);
    expect(result.state.brokers.bitpanda?.error).toContain('Chiave Bitpanda');
    expect(result.state.brokers.bitpanda?.snapshot?.syncedAt).toBe(FIRST);
    expect(result.state.brokers.ibkr?.snapshot?.syncedAt).toBe(SECOND);
    expect(result.state.pricesAt).toBe(SECOND);
    for (const word of [...SYMBOLS, 'Bitpanda', 'Chiave']) expect(result.report.join()).not.toContain(word);
  });

  it('keeps old prices when Yahoo refuses all requests', async () => {
    const first = await run(FIRST);
    const result = await run(SECOND, { yahoo: 429 }, first.text);
    expect(result.report.at(-1)).toBe('prezzi: errore');
    expect(result.state).toMatchObject({
      pricesAt: FIRST, pricesError: 'Yahoo Finance non risponde: restano i prezzi precedenti.',
    });
    expect(result.quote.get('AAA')?.price).toBe(100);
    expect(result.state.brokers.ibkr?.snapshot?.syncedAt).toBe(SECOND);
  });

  it('keeps one old quote', async () => {
    const first = await run(FIRST);
    const result = await run(SECOND, { symbol: 'EEE', price: 110 }, first.text);
    expect(result.report.at(-1)).toBe('prezzi: parziali');
    expect(result.state.pricesError).toBe('Prezzi non aggiornati: EEE.');
    expect(result.quote.get('EEE')?.price).toBe(100);
    expect(result.quote.get('AAA')?.price).toBe(110);
  });

  it('fails when all parts fail', async () => {
    await expect(run(SECOND, { brokers: 500, yahoo: 429 })).rejects.toThrow('Nessun dato aggiornato.');
  });

  it('refreshes only prices without secrets, and names a missing secret', async () => {
    const none = await run(FIRST, {}, 'invalid', {});
    expect(none.report).toEqual([
      'dati precedenti: non validi', 'ibkr: non configurato', 'bitpanda: non configurato',
      'etoro: non configurato', 'prezzi: ok',
    ]);
    expect(none.state.brokers).toEqual({});
    const partial = await run(FIRST, {}, null, { ETORO_API_KEY: 'synthetic-etoro-key' });
    expect(partial.state.brokers.etoro).toMatchObject({ error: 'Secret mancante: ETORO_USER_KEY', snapshot: null });
  });

  it('needs the published settings', async () => {
    writeState(undefined);
    await expect(run(FIRST)).rejects.toBeInstanceOf(SetupError);
    rmSync(join(root, 'Portfolio', 'web', 'state.json'));
    await expect(run(FIRST)).rejects.toBeInstanceOf(SetupError);
  });

  it('uses the published deposit costs', async () => {
    const cost = async (): Promise<number | null> =>
      (await run(FIRST)).state.brokers.bitpanda!.snapshot!.positions[0]!.invested;
    expect(await cost()).toBe(500);
    writeState({ BTC: 2000 });
    expect(await cost()).toBe(1000);
  });
});
