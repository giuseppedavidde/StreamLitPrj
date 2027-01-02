/** `Portfolio/local/summary.json`: the interface to Budget App. Amounts are in EUR. No keys, no account numbers. */
import { GUIDES } from '../brokers/guides';
import type { BrokerCard } from '../types';
import type { EvaluatedOption } from './options';
import type { EvaluatedRow } from './portfolio';
import { summarize } from './summary';

const MAX_POSITIONS = 10;
const MAX_OPTIONS = 15;
const MAX_NAMES = 20;

export interface PortfolioSummary {
  schema: 'portfolio-summary'; version: 1; generatedAt: string; currency: 'EUR';
  /** Date of the newest price. */
  pricesDate: string | null;
  cashIncluded: false;
  totals: { value: number; invested: number; gain: number; gainPct: number; positions: number; openOptions: number };
  categories: { name: string; value: number; gain: number | null }[];
  brokers: { name: string; value: number | null; asOf: string | null; stale: boolean; syncError: boolean }[];
  /** Value of the CSV shares that no broker replaces. */
  otherValue: number | null;
  /** `weightPct`: part of the value of all positions, without options. */
  topPositions: { symbol: string; category: string; value: number; gain: number | null; gainPct: number | null; weightPct: number | null }[];
  options: {
    underlying: string; right: 'call' | 'put'; strike: number; expiry: string; contracts: number; multiplier: number;
    value: number | null; gain: number | null;
  }[];
  gaps: { missingPrice: string[]; missingCost: string[]; usdRateMissing: boolean; issues: number; skipped: number };
}

const round = (value: number): number => Math.round(value * 100) / 100;
const roundOrNull = (value: number | null): number | null => (value === null ? null : round(value));

/** Null: no position has a value, so an older file is better. */
export function buildPortfolioSummary(input: {
  now: Date; rows: readonly EvaluatedRow[]; options: readonly EvaluatedOption[];
  cards: readonly BrokerCard[]; csvValue: number | null; usdRateMissing: boolean; pricesDate: string | null;
}): PortfolioSummary | null {
  const { rows, options, cards } = input;
  const summary = summarize(rows, options);
  const held = summary.valued.filter((row) => row.shares !== 0);
  if (held.length === 0 && !summary.options.some((option) => option.value !== null)) return null;
  const base = held.reduce((sum, row) => sum + Math.max(0, row.value!), 0);
  return {
    schema: 'portfolio-summary', version: 1, generatedAt: input.now.toISOString(), currency: 'EUR',
    pricesDate: input.pricesDate, cashIncluded: false,
    totals: {
      value: round(summary.value), invested: round(summary.invested), gain: round(summary.gain),
      gainPct: round(summary.gainPct), positions: rows.filter((row) => row.shares !== 0).length,
      openOptions: summary.options.length,
    },
    categories: summary.categories.flatMap(({ name, rows: list }) => {
      const own = list.filter((row) => row.shares !== 0);
      const gains = own.flatMap((row) => (row.gain === null ? [] : [row.gain]));
      return own.length === 0 ? [] : [{
        name, value: round(own.reduce((sum, row) => sum + row.value!, 0)),
        gain: gains.length === 0 ? null : round(gains.reduce((sum, gain) => sum + gain, 0)),
      }];
    }),
    brokers: cards.filter((card) => card.syncedAt !== null || card.error !== null).map((card) => ({
      name: GUIDES[card.id].label, value: roundOrNull(card.value),
      asOf: (card.asOf ?? card.syncedAt)?.slice(0, 10) ?? null, stale: card.stale, syncError: card.error !== null,
    })),
    otherValue: roundOrNull(input.csvValue),
    topPositions: [...held].sort((a, b) => Math.abs(b.value!) - Math.abs(a.value!)).slice(0, MAX_POSITIONS).map((row) => ({
      symbol: row.symbol, category: row.category, value: round(row.value!), gain: roundOrNull(row.gain),
      gainPct: roundOrNull(row.gainPct), weightPct: base > 0 ? round((row.value! / base) * 100) : null,
    })),
    options: summary.options.slice(0, MAX_OPTIONS).map((option) => ({
      underlying: option.underlying, right: option.right === 'C' ? 'call' : 'put', strike: option.strike,
      expiry: option.expiry, contracts: option.contracts, multiplier: option.multiplier,
      value: roundOrNull(option.value), gain: roundOrNull(option.gain),
    })),
    gaps: {
      missingPrice: summary.excluded.slice(0, MAX_NAMES), missingCost: summary.noCost.slice(0, MAX_NAMES),
      usdRateMissing: input.usdRateMissing,
      issues: cards.reduce((sum, card) => sum + card.issues.length, 0),
      skipped: cards.reduce((sum, card) => sum + card.skipped.length, 0),
    },
  };
}
