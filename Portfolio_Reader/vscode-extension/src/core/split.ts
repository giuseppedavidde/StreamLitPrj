/** Split of the CSV shares among several owners. Pure functions for the host and the webview. */
import { BROKER_IDS, type Owner, type OwnerSplit } from '../brokers/types';
import type { CsvPart } from './portfolio';

/** A little more than half of the 8th decimal. */
export const SHARE_EPS = 6e-9;
/**
 * Two quantities closer than this are equal: the CSV has about 5 decimals.
 * The limit is 0.000011 units and 1% of a small quantity. A large quantity uses one millionth.
 */
export function shareTolerance(shares: number): number {
  const size = Math.abs(shares);
  return Math.max(SHARE_EPS, size * 1e-6, Math.min(1.1e-5, size * 0.01));
}
export const OWNERS: readonly Owner[] = [...BROKER_IDS, 'manual'];

export interface Split { owners: [Owner, number][]; free: number; excess: number }

/** Effective quantities. If the CSV has fewer shares than the split, all quantities go down in proportion. */
export function splitShares(split: OwnerSplit | undefined, shares: number): Split {
  if (typeof split === 'string') return { owners: [[split, shares]], free: 0, excess: 0 };
  const entries = (Object.entries(split ?? {}) as [Owner, number][])
    .filter(([, quantity]) => Number.isFinite(quantity) && quantity > 0);
  const assigned = entries.reduce((sum, [, quantity]) => sum + quantity, 0);
  const tolerance = shareTolerance(shares);
  const over = assigned - shares > tolerance;
  return {
    owners: over ? entries.map(([owner, quantity]) => [owner, quantity * (shares / assigned)]) : entries,
    free: shares - assigned > tolerance ? shares - assigned : 0,
    excess: over ? assigned - shares : 0,
  };
}

/** Checks a split from the webview. Null means that no owner stays. */
export function normalizeSplit(value: unknown, shares: number): OwnerSplit | null {
  if (value === null || value === '') return null;
  if (typeof value === 'string') {
    if (!OWNERS.includes(value as Owner)) throw new Error('Proprietario non valido.');
    return value as Owner;
  }
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('Divisione non valida.');
  const entries: [Owner, number][] = [];
  for (const [owner, quantity] of Object.entries(value as object)) {
    if (!OWNERS.includes(owner as Owner)) throw new Error('Proprietario non valido.');
    if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity < 0) throw new Error('Quantità non valida.');
    const rounded = Math.round(quantity * 1e8) / 1e8;
    if (rounded > 0) entries.push([owner as Owner, rounded]);
  }
  if (entries.length === 0) return null;
  const { free, excess } = splitShares(Object.fromEntries(entries), shares);
  if (excess > 0) throw new Error('Le quantità superano le quote del CSV.');
  return entries.length === 1 && free === 0 ? entries[0]![0] : Object.fromEntries(entries);
}

/** Comma or point is the decimal separator. No thousands separator. Empty text is 0, invalid text is null. */
export function parseQuantity(text: string): number | null {
  const clean = text.trim();
  if (!clean) return 0;
  return /^\d+([.,]\d{1,8})?$/.test(clean) ? Number(clean.replace(',', '.')) : null;
}

export const partKey = (part: Pick<CsvPart, 'symbol' | 'part'>): string => `${part.part}|${part.symbol}`;

/** One entry for each symbol and part: the CSV can have two rows with one symbol. */
export function groupParts(parts: readonly CsvPart[]): CsvPart[] {
  const groups = new Map<string, CsvPart>();
  for (const part of parts) {
    const old = groups.get(partKey(part));
    groups.set(partKey(part), old ? {
      ...old, shares: old.shares + part.shares,
      investedUsd: old.investedUsd + part.investedUsd, investedEur: old.investedEur + part.investedEur,
    } : part);
  }
  return [...groups.values()];
}
