/** Rows of the portfolio CSV and their value. */
import type { CsvTable } from './csv';

export interface Holding {
  symbol: string;
  name: string;
  shares: number | null;
  cost: number | null;
  invested: number | null;
  lastBuy: string;
  lastStaking: string;
}

export interface Row extends Holding {
  price: number | null;
  value: number | null;
  gain: number | null;
  gainPct: number | null;
  /** Price compared with the average cost. */
  pctFromCost: number | null;
}

export interface Totals { invested: number; value: number; gain: number; gainPct: number | null; excluded: string[] }

export const COLUMN = {
  symbol: 'Symbol', name: 'Name', shares: 'Shares', cost: 'Share Cost (EUR)', invested: 'Invested (EUR)',
  buy: 'Last Update (Buy/Sell)', staking: 'Last Update (Staking)',
} as const;

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

/** A cell that is not a number gives null, not 0. */
export function cellNumber(text: string | undefined): number | null {
  const value = (text ?? '').trim();
  return NUMBER.test(value) ? Number(value) : null;
}

export const symbolOf = (text: string): string => (text.split('-')[0] ?? '').trim().toUpperCase();

export function readHoldings(table: CsvTable): Holding[] {
  for (const column of [COLUMN.symbol, COLUMN.shares, COLUMN.cost, COLUMN.invested]) {
    if (!table.columns.includes(column)) throw new Error(`Colonna mancante nel CSV: ${column}`);
  }
  const cell = (row: string[], column: string): string => row[table.columns.indexOf(column)] ?? '';
  return table.rows
    .map((row) => ({
      symbol: symbolOf(cell(row, COLUMN.symbol)),
      name: cell(row, COLUMN.name),
      shares: cellNumber(cell(row, COLUMN.shares)),
      cost: cellNumber(cell(row, COLUMN.cost)),
      invested: cellNumber(cell(row, COLUMN.invested)),
      lastBuy: cell(row, COLUMN.buy),
      lastStaking: cell(row, COLUMN.staking),
    }))
    .filter((holding) => holding.symbol !== '');
}

export function evaluate(holdings: readonly Holding[], prices: ReadonlyMap<string, number>): Row[] {
  return holdings.map((holding) => {
    const price = prices.get(holding.symbol) ?? null;
    const value = price === null || holding.shares === null ? null : holding.shares * price;
    const gain = value === null || holding.invested === null ? null : value - holding.invested;
    return {
      ...holding, price, value, gain,
      gainPct: gain === null ? null : holding.invested !== 0 ? (gain / holding.invested!) * 100 : 0,
      pctFromCost: price === null || !holding.cost ? null : ((price - holding.cost) / holding.cost) * 100,
    };
  });
}

export function totals(rows: readonly Row[]): Totals {
  let invested = 0;
  let value = 0;
  const excluded: string[] = [];
  for (const row of rows) {
    if (row.value === null || row.invested === null) excluded.push(row.symbol);
    else {
      invested += row.invested;
      value += row.value;
    }
  }
  const gain = value - invested;
  return { invested, value, gain, gainPct: invested > 0 ? (gain / invested) * 100 : null, excluded };
}
