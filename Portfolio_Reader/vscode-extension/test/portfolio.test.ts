import { describe, expect, it } from 'vitest';
import { parseCsv, serializeCsv, type CsvTable } from '../src/core/csv';
import {
  applyTransaction,
  evaluatePortfolio,
  portfolioSymbols,
  validateTransaction,
  type TransactionInput,
} from '../src/core/portfolio';
import { CSV } from './fixture';

const source = (): CsvTable => parseCsv(CSV);
const input = (over: Partial<TransactionInput>): TransactionInput => ({
  symbol: 'AAA', broker: 'Trade Republic', currency: 'USD', mode: 'delta', side: 'Buy',
  shares: 1, price: 1, date: '2026-01-02', ...over,
});
const COLUMNS = {
  shares: 'Shares', costUsd: 'Share cost (USD)', costEur: 'Share cost (EUR)',
  usd: 'Invested (USD)', eur: 'Invested (EUR)', date: 'Last Purchase (YY-MM-DD)', category: 'Category',
  tr: 'TR Investment', trShares: 'TR Shares ', trCost: 'TR  Average Cost',
  fx: 'Flatex Investment ', fxShares: 'Flatex Shares', fxCost: 'Flatex Average Cost',
  ot: 'Others Investment', otShares: 'Others Shares', otCost: 'Others Average Cost',
  totalUsd: 'Total Invested (USD)', totalEur: 'Total Invested (EUR)',
} as const;
type Key = keyof typeof COLUMNS;

function read(table: CsvTable, symbol: string, key: Key): string {
  const row = table.rows.find((item) => item[0] === symbol)!;
  return row[table.columns.indexOf(COLUMNS[key])]!;
}

function check(table: CsvTable, symbol: string, expected: Partial<Record<Key, number | string>>): void {
  for (const [key, value] of Object.entries(expected) as [Key, number | string][]) {
    const actual = read(table, symbol, key);
    if (typeof value === 'number') expect(Number(actual), key).toBeCloseTo(value, 5);
    else expect(actual, key).toBe(value);
  }
}
const total = (table: CsvTable, key: 'totalUsd' | 'totalEur'): number =>
  Number(table.rows[0]![table.columns.indexOf(COLUMNS[key])]);

describe('applyTransaction', () => {
  it('buys on Trade Republic in USD', () => {
    const table = applyTransaction(source(), input({ shares: 5, price: 130 }));
    check(table, 'AAA', { shares: 15, costUsd: 110, usd: 1650, tr: 650, trShares: 5, trCost: 130, date: '2026-01-02' });
    expect(total(table, 'totalUsd')).toBeCloseTo(1650);
  });

  it('sells on Flatex in EUR', () => {
    const table = applyTransaction(source(), input({ symbol: 'BBB.MI', broker: 'Flatex', currency: 'EUR', side: 'Sell', shares: 5, price: 130 }));
    check(table, 'BBB.MI', { shares: 25, eur: 2541.666667, fx: 1537.5, fxShares: 15, fxCost: 102.5, date: '2025-01-10' });
    expect(total(table, 'totalEur')).toBeCloseTo(2541.666667, 5);
  });

  it('sells the whole position', () => {
    const table = applyTransaction(source(), input({ broker: 'Others', currency: 'EUR', side: 'Sell', shares: 10, price: 130 }));
    check(table, 'AAA', { shares: 0, usd: 0, eur: 0, date: '13/09/2021' });
    expect(total(table, 'totalUsd')).toBe(0);
  });

  it('sets an absolute position', () => {
    const table = applyTransaction(source(), input({ symbol: 'BBB.MI', broker: 'Flatex', mode: 'absolute', shares: 4, price: 50 }));
    check(table, 'BBB.MI', { shares: 14, costUsd: 50, usd: 200, costEur: 100, eur: 1000, fx: 200, fxShares: 4, fxCost: 50 });
    expect(total(table, 'totalUsd')).toBeCloseTo(1200);
    expect(total(table, 'totalEur')).toBeCloseTo(1000);
  });

  it('adds a new ticker', () => {
    const table = applyTransaction(source(), input({ symbol: 'CCC', broker: 'Others', currency: 'EUR', shares: 2, price: 7.5 }));
    check(table, 'CCC', { category: 'Stock', costEur: 7.5, eur: 15, ot: 15, otShares: 2, otCost: 7.5 });
    expect(total(table, 'totalEur')).toBeCloseTo(3065);
  });

  it.each([
    [{ symbol: 'BBB.MI', broker: 'Flatex', currency: 'EUR', side: 'Sell', shares: 25 }, 'Non puoi vendere 25 quote: su Flatex ne risultano 20.'],
    [{ symbol: 'BBB.MI', broker: 'Flatex', currency: 'USD', shares: 1 }, 'sono registrate in EUR'],
    [{ symbol: 'CCC', side: 'Sell', shares: 2 }, 'CCC non è nel portafoglio.'],
  ] as const)('rejects %j', (over, message) => {
    expect(() => applyTransaction(source(), input(over))).toThrow(message);
  });

  it('does not change the source table or the other rows', () => {
    const table = source();
    const next = applyTransaction(table, input({ shares: 5, price: 130 }));
    expect(serializeCsv(table)).toBe(CSV);
    const totals = [table.columns.indexOf(COLUMNS.totalUsd), table.columns.indexOf(COLUMNS.totalEur)];
    const strip = (row: string[]): string[] => row.filter((_, index) => !totals.includes(index));
    expect(strip(next.rows[1]!)).toEqual(strip(table.rows[1]!));
    expect(next.columns).toEqual(table.columns);
  });

  it('validates the input', () => {
    expect(validateTransaction(input({}))).toBeNull();
    expect(validateTransaction(input({ symbol: ' ' }))).toContain('Ticker');
    expect(validateTransaction(input({ shares: 0 }))).toContain('quantità');
    expect(validateTransaction(input({ price: -1 }))).toContain('negativo');
    expect(validateTransaction(input({ date: '2/1/2026' }))).toBe('Data non valida.');
  });
});

describe('evaluatePortfolio', () => {
  const quotes = new Map([['AAA', { price: 150, currency: 'USD' }], ['BBB.MI', { price: 120, currency: 'EUR' }]]);

  it('calculates the values in EUR', () => {
    const [a, b] = evaluatePortfolio(source(), quotes, { EUR: 1, USD: 0.9 });
    expect(a!.invested).toBeCloseTo(900);
    expect(a!.value).toBeCloseTo(1350);
    expect(a!.gain).toBeCloseTo(450);
    expect(a!.gainPct).toBeCloseTo(50);
    expect(b!.invested).toBeCloseTo(3050);
    expect(b!.value).toBeCloseTo(3600);
    expect(b!.gain).toBeCloseTo(550);
    expect(b!.gainPct).toBeCloseTo(18.032787, 5);
    expect(b!.priceUsd).toBeCloseTo(133.333333, 5);
  });

  it('gives null and not 0 for a missing quote', () => {
    const [a] = evaluatePortfolio(source(), new Map(), { EUR: 1, USD: 0.9 });
    expect(a).toMatchObject({ value: null, gain: null, gainPct: null, priceEur: null, priceUsd: null });
    expect(a!.invested).toBeCloseTo(900);
  });

  it('gives null without the USD rate', () => {
    const [a, b] = evaluatePortfolio(source(), quotes, { EUR: 1 });
    expect(a).toMatchObject({ invested: null, value: null, gain: null, gainPct: null });
    expect(b!.gain).toBeCloseTo(550);
    expect(b!.priceUsd).toBeNull();
  });

  it('handles zero shares and the forex row', () => {
    const text = `${CSV}USDEUR=X;Forex${';'.repeat(18)}\nDDD;Delta${';'.repeat(18)}\n`;
    const rows = evaluatePortfolio(parseCsv(text), quotes, { EUR: 1, USD: 0.9 });
    expect(rows.map((row) => row.symbol)).toEqual(['AAA', 'BBB.MI', 'DDD']);
    expect(rows[2]).toMatchObject({ shares: 0, value: 0, invested: 0, gain: 0, gainPct: 0 });
    expect(portfolioSymbols(parseCsv(text))).not.toContain('USDEUR=X');
  });
});
