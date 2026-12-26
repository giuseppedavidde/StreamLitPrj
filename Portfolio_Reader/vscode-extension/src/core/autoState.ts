/** `auto.json` of the branch `portfolio-auto`: the data of the automatic refresh. No Node and no VS Code. */
import { GUIDES } from '../brokers/guides';
import type { ApiAdapter, BrokerSnapshot } from '../brokers/types';
import { parseSnapshot } from '../importers/ledger';
import type { Quote } from './portfolio';
import { validMarket, type WebState } from './webState';

export const AUTO_BRANCH = 'portfolio-auto';
export const AUTO_PATH = 'auto.json';
export type ApiBroker = ApiAdapter['id'];
export interface AutoBroker { checkedAt: string; error: string | null; snapshot: BrokerSnapshot | null }
export interface AutoState {
  version: 1; checkedAt: string; pricesAt: string | null; pricesError: string | null;
  market: WebState['market']; brokers: Partial<Record<ApiBroker, AutoBroker>>;
}
/** For the UI. `problems` are Italian sentences. */
export interface AutoInfo { checkedAt: string; pricesAt: string | null; problems: string[] }

const BROKERS: readonly ApiBroker[] = ['ibkr', 'bitpanda', 'etoro'];
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isTime = (value: unknown): boolean => typeof value === 'string' && !Number.isNaN(Date.parse(value));
const isTextOrNull = (value: unknown): boolean => value === null || typeof value === 'string';

function validBroker(id: string, entry: unknown): boolean {
  return (BROKERS as readonly string[]).includes(id) && isObject(entry) && isTime(entry.checkedAt)
    && isTextOrNull(entry.error)
    && (entry.snapshot === null
      || (isObject(entry.snapshot) && isTime(entry.snapshot.syncedAt)
        && parseSnapshot(JSON.stringify(entry.snapshot), id as ApiBroker) !== null));
}

function valid(data: unknown): data is AutoState {
  return isObject(data) && data.version === 1 && isTime(data.checkedAt)
    && (data.pricesAt === null || isTime(data.pricesAt)) && isTextOrNull(data.pricesError)
    && validMarket(data.market) && isObject(data.brokers)
    && Object.entries(data.brokers).every(([id, entry]) => validBroker(id, entry));
}

export function parseAutoState(text: string): AutoState {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  if (!valid(data)) throw new Error('Dati automatici non validi.');
  return data;
}

export function newestSnapshot(stored: BrokerSnapshot | null, auto: AutoBroker | undefined): BrokerSnapshot | null {
  const other = auto?.snapshot ?? null;
  if (!stored || !other) return stored ?? other;
  return Date.parse(other.syncedAt) > Date.parse(stored.syncedAt) ? other : stored;
}

/** The published data and the automatic data. The later one wins. */
export function mergeMarket(published: WebState | null, auto: AutoState | null): {
  quotes: Map<string, Quote>; rates: Record<string, number>; tickers: Map<string, string>; at: string | null;
} {
  const first = { at: published?.publishedAt ?? null, market: published?.market };
  const second = { at: auto?.pricesAt ?? null, market: auto?.market };
  const time = (at: string | null): number => (at === null ? -Infinity : Date.parse(at));
  const [older, newer] = time(second.at) >= time(first.at) ? [first, second] : [second, first];
  const quotes = new Map<string, Quote>(older.market?.quotes);
  for (const [symbol, quote] of newer.market?.quotes ?? []) {
    const old = quotes.get(symbol);
    if (!old?.date || !quote.date || quote.date >= old.date) quotes.set(symbol, quote);
  }
  return {
    quotes,
    rates: { EUR: 1, ...older.market?.rates, ...newer.market?.rates },
    tickers: new Map([...(older.market?.tickers ?? []), ...(newer.market?.tickers ?? [])]),
    at: newer.at ?? older.at,
  };
}

export function autoInfo(auto: AutoState): AutoInfo {
  const problems = auto.pricesError ? [auto.pricesError] : [];
  for (const id of BROKERS) {
    const error = auto.brokers[id]?.error;
    if (error) {
      problems.push(`${GUIDES[id].label}: aggiornamento automatico non riuscito, restano i dati precedenti. ${error}`);
    }
  }
  return { checkedAt: auto.checkedAt, pricesAt: auto.pricesAt, problems };
}
