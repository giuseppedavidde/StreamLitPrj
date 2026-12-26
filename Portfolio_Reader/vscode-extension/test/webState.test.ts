import { describe, expect, it } from 'vitest';
import type { LiveMarket } from '../src/core/live';
import { buildWebState, parseWebState } from '../src/core/webState';

const market = {
  parts: [], snapshots: [], aliases: { NEW: 'XX0000000001' }, tickers: new Map([['XX0000000001', 'NEW.DE']]),
  quotes: new Map([['AAA', { price: 150, currency: 'USD' }]]), rates: { EUR: 1, USD: 0.9 },
  apiKey: 'synthetic-secret',
} as LiveMarket;
const build = () => buildWebState({
  now: new Date('2026-01-05T10:00:00Z'),
  openings: { 'flatex|XX1': { shares: 1, invested: 2, apiKey: 'synthetic-secret' } as { shares: number; invested: number } },
  assignments: { AAA: { Others: 'ibkr' } }, excluded: ['BCI5'], market, depositCosts: { BTC: 1000 },
});

describe('web state', () => {
  it('makes a round trip with named fields only', () => {
    const text = JSON.stringify(build());
    const state = parseWebState(text);
    expect(Object.keys(state).sort()).toEqual(
      ['aliases', 'assignments', 'depositCosts', 'excluded', 'market', 'openings', 'publishedAt', 'version'],
    );
    expect(state.market.quotes).toEqual([['AAA', { price: 150, currency: 'USD' }]]);
    expect(state.aliases).toEqual({ NEW: 'XX0000000001' });
    expect(text).not.toContain('synthetic-secret');
  });

  it('accepts a missing deposit cost field and rejects invalid costs', () => {
    const { depositCosts, ...old } = build();
    expect(depositCosts).toEqual({ BTC: 1000 });
    expect(parseWebState(JSON.stringify(old)).depositCosts).toBeUndefined();
    for (const value of [{ BTC: -1 }, { BTC: 'x' }, []]) {
      expect(() => parseWebState(JSON.stringify({ ...old, depositCosts: value }))).toThrow('Dati pubblicati non validi');
    }
  });

  it('rejects invalid data', () => {
    const bad = [
      '{', 'null', JSON.stringify({ ...build(), version: 2 }), JSON.stringify({ ...build(), publishedAt: 'x' }),
      JSON.stringify({ ...build(), excluded: {} }),
      JSON.stringify({ ...build(), market: { ...build().market, rates: { USD: null } } }),
    ];
    for (const text of bad) expect(() => parseWebState(text)).toThrow('Dati pubblicati non validi');
  });
});
