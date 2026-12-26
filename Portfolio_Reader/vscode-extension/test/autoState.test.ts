import { describe, expect, it } from 'vitest';
import type { BrokerSnapshot } from '../src/brokers/types';
import { autoInfo, mergeMarket, newestSnapshot, parseAutoState, type AutoState } from '../src/core/autoState';
import type { Quote } from '../src/core/portfolio';
import type { WebState } from '../src/core/webState';

const snapshot = (syncedAt: string): BrokerSnapshot =>
  ({ broker: 'ibkr', asOf: null, syncedAt, positions: [], skipped: [] });
const state: AutoState = {
  version: 1, checkedAt: '2026-01-05T10:00:00Z', pricesAt: '2026-01-05T10:00:00Z', pricesError: null,
  market: { quotes: [['AAA', { price: 2, currency: 'USD' }]], rates: { EUR: 1, USD: 0.8 }, tickers: [['XX', 'NEW']] },
  brokers: { ibkr: { checkedAt: '2026-01-05T10:00:00Z', error: null, snapshot: snapshot('2026-01-05T10:00:00Z') } },
};

const published = (publishedAt: string, quote: Quote): WebState => ({
  version: 1, publishedAt, openings: {}, assignments: {}, excluded: [], aliases: {},
  market: { quotes: [['AAA', quote]], rates: { EUR: 1, USD: 0.9 }, tickers: [['XX', 'OLD']] },
});
const auto = (pricesAt: string | null, quote: Quote): AutoState =>
  ({ ...state, pricesAt, market: { ...state.market, quotes: [['AAA', quote]] } });
const quote = (price: number, date?: string): Quote => ({ price, currency: 'USD', date });

describe('auto state', () => {
  it('makes a round trip and rejects invalid data', () => {
    expect(parseAutoState(JSON.stringify(state))).toEqual(state);
    const entry = state.brokers.ibkr!;
    const bad = [
      '{', 'null', { ...state, version: 2 }, { ...state, checkedAt: 'x' }, { ...state, pricesAt: 1 },
      { ...state, pricesError: 1 }, { ...state, market: {} }, { ...state, brokers: { other: entry } },
      { ...state, brokers: { ibkr: { ...entry, error: 1 } } },
      { ...state, brokers: { etoro: entry } }, // snapshot of another broker
    ];
    for (const item of bad) {
      expect(() => parseAutoState(typeof item === 'string' ? item : JSON.stringify(item))).toThrow('Dati automatici non validi.');
    }
  });

  it('selects the newest snapshot', () => {
    const old = snapshot('2026-01-01T00:00:00Z');
    const entry = state.brokers.ibkr!;
    expect(newestSnapshot(old, entry)).toBe(entry.snapshot);
    expect(newestSnapshot(snapshot('2026-02-01T00:00:00Z'), entry)?.syncedAt).toBe('2026-02-01T00:00:00Z');
    expect(newestSnapshot(null, entry)).toBe(entry.snapshot);
    expect(newestSnapshot(old, undefined)).toBe(old);
    expect(newestSnapshot(null, undefined)).toBeNull();
  });

  it('gives precedence to the later source', () => {
    const early = '2026-01-01T00:00:00Z';
    const late = '2026-01-02T00:00:00Z';
    const price = (first: WebState | null, second: AutoState | null) => mergeMarket(first, second).quotes.get('AAA')?.price;
    const newerAuto = mergeMarket(published(early, quote(1)), auto(late, quote(2)));
    expect(newerAuto).toMatchObject({ at: late, rates: { USD: 0.8 } });
    expect(newerAuto.tickers.get('XX')).toBe('NEW');
    expect(newerAuto.quotes.get('AAA')?.price).toBe(2);
    const newerPublished = mergeMarket(published(late, quote(1)), auto(early, quote(2)));
    expect(newerPublished).toMatchObject({ at: late, rates: { USD: 0.9 } });
    expect(newerPublished.tickers.get('XX')).toBe('OLD');
    expect(newerPublished.quotes.get('AAA')?.price).toBe(1);
    // The later quote date wins over the later source. Equal or missing dates: the later source.
    expect(price(published(early, quote(1, '2026-01-03')), auto(late, quote(2, '2026-01-02')))).toBe(1);
    expect(price(published(late, quote(1, '2026-01-02')), auto(early, quote(2, '2026-01-03')))).toBe(2);
    expect(price(published(early, quote(1, '2026-01-02')), auto(late, quote(2, '2026-01-02')))).toBe(2);
    expect(price(published(late, quote(1)), auto(early, quote(2, '2026-01-03')))).toBe(1);
    // A source without a time is the older one.
    expect(mergeMarket(published(early, quote(1)), auto(null, quote(2)))).toMatchObject({ at: early, rates: { USD: 0.9 } });
    expect(price(null, auto(late, quote(2)))).toBe(2);
    expect(price(published(early, quote(1)), null)).toBe(1);
    expect(mergeMarket(null, null)).toMatchObject({ at: null, rates: { EUR: 1 } });
  });

  it('lists the problems in Italian', () => {
    const info = autoInfo({
      ...state, pricesError: 'Prezzi non aggiornati: AAA.',
      brokers: { etoro: { checkedAt: state.checkedAt, error: 'errore di prova', snapshot: null } },
    });
    expect(info).toEqual({
      checkedAt: state.checkedAt, pricesAt: state.pricesAt,
      problems: [
        'Prezzi non aggiornati: AAA.',
        'eToro: aggiornamento automatico non riuscito, restano i dati precedenti. errore di prova',
      ],
    });
  });
});
