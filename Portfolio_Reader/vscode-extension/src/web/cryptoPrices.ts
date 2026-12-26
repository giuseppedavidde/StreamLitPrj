/** Current crypto prices from the public Bitpanda ticker. No key. */
import type { BrokerPosition } from '../brokers/types';
import { canonical, type LiveMarket } from '../core/live';
import type { Quote } from '../core/portfolio';

const TICKER_URL = 'https://api.bitpanda.com/v1/ticker';
// Two coins can have the same code: a very different price is not accepted.
const MIN_RATIO = 0.2;
const MAX_RATIO = 5;

/** Crypto code to EUR price. Null on any failure. */
export async function fetchCryptoPrices(fetchImpl: typeof fetch): Promise<Map<string, number> | null> {
  try {
    const response = await fetchImpl(TICKER_URL, { credentials: 'omit', signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return null;
    const data = (await response.json()) as Record<string, { EUR?: unknown }>;
    const prices = new Map<string, number>();
    for (const [code, item] of Object.entries(data)) {
      const value = Number(item?.EUR);
      if (Number.isFinite(value) && value > 0) prices.set(code, value);
    }
    return prices;
  } catch {
    return null;
  }
}

/** A new market with the current prices. `date` is YYYY-MM-DD. */
export function withCryptoPrices(market: LiveMarket, prices: ReadonlyMap<string, number>, date: string): LiveMarket {
  const quotes = new Map<string, Quote>(market.quotes);
  const eur = (price: { value: number; currency: string } | null): number =>
    (price ? price.value * (market.rates[price.currency] ?? NaN) : NaN);
  const quoted = (symbol: string): number => {
    const quote = market.quotes.get(symbol);
    return eur(quote ? { value: quote.price, currency: quote.currency } : null);
  };
  const current = (symbol: string, category: string, old: number): number | null => {
    const match = /^([A-Z0-9]+)-EUR$/.exec(canonical(symbol, category));
    const price = match ? prices.get(match[1]!) : undefined;
    if (price === undefined) return null;
    if (old > 0 && (price / old < MIN_RATIO || price / old > MAX_RATIO)) return null;
    return price;
  };
  const isCrypto = (category: string): boolean => category.trim().toLowerCase() === 'crypto';
  const set = (symbol: string, price: number): void => {
    quotes.set(symbol, { price, currency: 'EUR', date });
  };
  for (const part of market.parts) {
    if (!isCrypto(part.category)) continue;
    const price = current(part.symbol, part.category, quoted(part.symbol));
    if (price !== null) set(part.symbol, price);
  }
  const snapshots = market.snapshots.map((snapshot) => ({
    ...snapshot,
    positions: snapshot.positions.map((position): BrokerPosition => {
      if (position.option || !isCrypto(position.category)) return position;
      const price = current(position.symbol, position.category, eur(position.price) || quoted(position.symbol));
      if (price === null) return position;
      set(position.symbol, price);
      return { ...position, price: { value: price, currency: 'EUR', date } };
    }),
  }));
  return { ...market, snapshots, quotes };
}
