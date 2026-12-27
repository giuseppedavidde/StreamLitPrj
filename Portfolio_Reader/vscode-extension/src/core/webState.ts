/** `Portfolio/web/state.json`: the data that the extension publishes for the web app. No keys. */
import type { Assignments, Openings } from '../brokers/types';
import type { LiveMarket } from './live';
import type { Quote } from './portfolio';

export const WEB_STATE_PATH = 'Portfolio/web/state.json';

export interface WebState {
  version: 1; publishedAt: string; openings: Openings; assignments: Assignments;
  excluded: string[]; aliases: Record<string, string>;
  market: { quotes: [string, Quote][]; rates: Record<string, number>; tickers: [string, string][] };
  /** EUR for each unit, by crypto symbol. Missing in files of older versions. */
  depositCosts?: Record<string, number>;
}

/** Each field is named: an unknown object never goes into the file as a whole. */
export function buildWebState(input: {
  now: Date; openings: Openings; assignments: Assignments; excluded: readonly string[]; market: LiveMarket;
  depositCosts: Readonly<Record<string, number>>;
}): WebState {
  const { market } = input;
  return {
    version: 1,
    publishedAt: input.now.toISOString(),
    openings: Object.fromEntries(Object.entries(input.openings)
      .map(([key, { shares, invested }]) => [key, { shares, invested }])),
    assignments: Object.fromEntries(Object.entries(input.assignments)
      .map(([symbol, { Others, unassigned }]) => [symbol, { Others, unassigned }])),
    excluded: [...input.excluded],
    aliases: Object.fromEntries(Object.entries(market.aliases)),
    market: {
      quotes: [...market.quotes].map(([symbol, { price, currency, date, type }]) => [symbol, { price, currency, date, type }]),
      rates: Object.fromEntries(Object.entries(market.rates)),
      tickers: [...market.tickers],
    },
    depositCosts: Object.fromEntries(Object.entries(input.depositCosts)),
  };
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string';
const isNumber = (value: unknown): value is number => Number.isFinite(value);
const pairs = (value: unknown, check: (item: unknown) => boolean): boolean => Array.isArray(value)
  && value.every((item) => Array.isArray(item) && item.length === 2 && isText(item[0]) && check(item[1]));
const values = (value: unknown, check: (item: unknown) => boolean): boolean =>
  isObject(value) && Object.values(value).every(check);

export function validMarket(market: unknown): market is WebState['market'] {
  return isObject(market)
    && pairs(market.quotes, (item) => isObject(item) && isNumber(item.price) && isText(item.currency))
    && values(market.rates, isNumber)
    && pairs(market.tickers, isText);
}

function valid(data: unknown): data is WebState {
  if (!isObject(data) || data.version !== 1 || !isText(data.publishedAt) || Number.isNaN(Date.parse(data.publishedAt))) {
    return false;
  }
  return validMarket(data.market)
    && (data.depositCosts === undefined || values(data.depositCosts, (item) => isNumber(item) && item >= 0))
    && values(data.openings, (item) => isObject(item) && isNumber(item.shares) && isNumber(item.invested))
    && values(data.assignments, isObject)
    && Array.isArray(data.excluded) && data.excluded.every(isText)
    && values(data.aliases, isText);
}

export function parseWebState(text: string): WebState {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  if (!valid(data)) throw new Error('Dati pubblicati non validi: aggiorna l\'estensione e pubblica di nuovo.');
  return data;
}
