import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { EvaluatedOption } from '../src/core/options';
import type { EvaluatedRow } from '../src/core/portfolio';
import { buildPortfolioSummary } from '../src/core/portfolioSummary';
import type { BrokerCard } from '../src/types';

const row = (
  symbol: string, category: string, shares: number, invested: number | null, value: number | null,
  gain: number | null, gainPct: number | null,
): EvaluatedRow => ({
  symbol, category, shares, invested, value, gain, gainPct,
  priceUsd: null, priceEur: null, costUsd: null, costEur: null,
});

const rows: EvaluatedRow[] = [
  row('AAA', 'ETF', 10, 800, 1000, 200, 25),
  row('BTC-EUR', 'Crypto', 0.5, null, 500, null, null),
  row('OLD', 'Stock', 0, 0, 0, 0, 0),
  row('NOP', 'Stock', 3, 100, null, null, null),
];

const option: EvaluatedOption = {
  underlying: 'ZZZ', right: 'C', strike: 30, expiry: '2099-01-15', multiplier: 100,
  symbol: 'ZZZ990115C00030000', label: 'ZZZ call', broker: 'ibkr', contracts: -2, currency: 'USD',
  daysToExpiry: 100, expired: false, price: 1.5, priceDate: '2026-01-02', priceSource: 'broker',
  invested: -450, value: -270, gain: 180, gainPct: 40,
};

const card = (id: BrokerCard['id'], extra: Partial<BrokerCard> = {}): BrokerCard => ({
  id, configured: true, syncing: false, stale: false, asOf: null, syncedAt: null, error: null,
  positions: 0, value: null, issues: [], skipped: [], ...extra,
});

const ibkr = (extra: Partial<BrokerCard> = {}): BrokerCard => card('ibkr', {
  value: 730, asOf: '2026-01-02', syncedAt: '2026-01-03T08:00:00.000Z',
  skipped: [{ label: 'x', reason: 'y' }], ...extra,
});

const input = {
  now: new Date('2026-01-05T10:00:00Z'), rows, options: [option], cards: [ibkr(), card('flatex')],
  csvValue: 500, usdRateMissing: false, pricesDate: '2026-01-02',
};

describe('buildPortfolioSummary', () => {
  it('matches the contract fixture', () => {
    const fixture = JSON.parse(readFileSync(resolve('test/portfolio-summary.v1.json'), 'utf8')) as unknown;
    expect(buildPortfolioSummary(input)).toEqual(fixture);
  });

  it('keeps the 10 largest positions, largest first', () => {
    const many = Array.from({ length: 30 }, (_, index) => row(`S${index}`, 'Stock', 1, 1, index + 1, index, 1));
    const top = buildPortfolioSummary({ ...input, rows: many })!.topPositions;
    expect(top).toHaveLength(10);
    expect(top.map((item) => item.value)).toEqual([30, 29, 28, 27, 26, 25, 24, 23, 22, 21]);
  });

  it('returns null without a value and without options', () => {
    expect(buildPortfolioSummary({ ...input, rows: [row('NOP', 'Stock', 3, 100, null, null, null)], options: [] }))
      .toBeNull();
  });

  it('gives only a flag for a sync error', () => {
    const summary = buildPortfolioSummary({ ...input, cards: [ibkr({ error: 'synthetic-secret' })] })!;
    expect(summary.brokers[0]!.syncError).toBe(true);
    expect(JSON.stringify(summary)).not.toContain('synthetic-secret');
  });
});
