/** Pending local changes on the CSV. Only the necessary cells change. */
import { COLUMN, cellNumber, symbolOf } from './holdings';
import type { CsvTable } from './csv';
import { pyFloat } from './pynum';

export interface Transaction {
  kind: 'transaction';
  id: string;
  symbol: string;
  invested: number;
  quantity: number;
  staking: boolean;
  date: string;
}
export interface ImportRow { symbol: string; shares: number; cost: number; invested: number; lastTrade: string }
export interface Import { kind: 'import'; id: string; rows: ImportRow[] }
export type Operation = Transaction | Import;

export interface CellDiff { column: string; before: string; after: string }
export interface RowDiff { symbol: string; isNew: boolean; cells: CellDiff[] }

function requireColumns(table: CsvTable): void {
  for (const column of [COLUMN.symbol, COLUMN.shares, COLUMN.cost, COLUMN.invested]) {
    if (!table.columns.includes(column)) throw new Error(`Colonna mancante nel CSV: ${column}`);
  }
}

function setText(table: CsvTable, row: string[], column: string, value: string): void {
  let index = table.columns.indexOf(column);
  if (index < 0) {
    index = table.columns.push(column) - 1;
    for (const other of table.rows) other.push('');
    while (row.length < table.columns.length) row.push('');
  }
  row[index] = value;
}

/** An equal number keeps the original text. */
function setNumber(table: CsvTable, row: string[], column: string, value: number): void {
  if (cellNumber(row[table.columns.indexOf(column)]) !== value) setText(table, row, column, pyFloat(value));
}

function findRow(table: CsvTable, symbol: string): string[] | undefined {
  const index = table.columns.indexOf(COLUMN.symbol);
  return table.rows.find((row) => symbolOf(row[index] ?? '') === symbol);
}

function addRow(table: CsvTable, symbol: string): string[] {
  const row = table.columns.map(() => '');
  table.rows.push(row);
  setText(table, row, COLUMN.symbol, symbol);
  if (table.columns.includes(COLUMN.name)) setText(table, row, COLUMN.name, `${symbol} Crypto`);
  return row;
}

/** Port of `calculate_dca_update`. */
function applyTransaction(table: CsvTable, operation: Transaction): void {
  const symbol = operation.symbol.trim().toUpperCase();
  const { quantity, invested, staking, date } = operation;
  if (!symbol) throw new Error('Simbolo mancante.');
  if (!Number.isFinite(quantity) || quantity === 0) throw new Error('La quantità non può essere 0.');
  if (!Number.isFinite(invested) || (invested === 0 && !staking)) throw new Error('L’importo in EUR non può essere 0.');
  const impact = staking ? 0 : invested;
  const dateColumn = staking ? COLUMN.staking : COLUMN.buy;
  const existing = findRow(table, symbol);
  if (!existing) {
    if (quantity < 0) throw new Error(`Non possiedi ${symbol}: non puoi venderlo.`);
    const row = addRow(table, symbol);
    setText(table, row, COLUMN.shares, pyFloat(quantity));
    setText(table, row, COLUMN.cost, pyFloat(staking ? 0 : invested / quantity));
    setText(table, row, COLUMN.invested, pyFloat(impact));
    if (date) setText(table, row, dateColumn, date);
    return;
  }
  const shares = cellNumber(existing[table.columns.indexOf(COLUMN.shares)]);
  const cost = cellNumber(existing[table.columns.indexOf(COLUMN.invested)]);
  if (shares === null || cost === null) throw new Error(`La riga di ${symbol} ha numeri non validi.`);
  let totalShares = shares + quantity;
  if (totalShares < -1e-12) throw new Error(`La quantità di ${symbol} andrebbe sotto 0.`);
  if (totalShares < 0) totalShares = 0;
  const totalInvested = cost + impact;
  setNumber(table, existing, COLUMN.shares, totalShares);
  setNumber(table, existing, COLUMN.invested, totalInvested);
  setNumber(table, existing, COLUMN.cost, totalShares > 0 ? totalInvested / totalShares : 0);
  if (date) setText(table, existing, dateColumn, date);
}

function applyImport(table: CsvTable, operation: Import): void {
  for (const item of operation.rows) {
    if (!(item.shares >= 0) || !Number.isFinite(item.invested) || !Number.isFinite(item.cost)) {
      throw new Error(`Valori di importazione non validi per ${item.symbol}.`);
    }
    const row = findRow(table, item.symbol) ?? addRow(table, item.symbol);
    setNumber(table, row, COLUMN.shares, item.shares);
    setNumber(table, row, COLUMN.cost, item.cost);
    setNumber(table, row, COLUMN.invested, item.invested);
    if (item.lastTrade) setText(table, row, COLUMN.buy, item.lastTrade);
  }
}

export function applyOperations(table: CsvTable, operations: readonly Operation[]): CsvTable {
  const next: CsvTable = { ...table, columns: [...table.columns], rows: table.rows.map((row) => [...row]) };
  if (operations.length === 0) return next;
  requireColumns(next);
  for (const operation of operations) {
    if (operation.kind === 'transaction') applyTransaction(next, operation);
    else applyImport(next, operation);
  }
  return next;
}

export function diffTables(before: CsvTable, after: CsvTable): RowDiff[] {
  const symbolIndex = after.columns.indexOf(COLUMN.symbol);
  const out: RowDiff[] = [];
  after.rows.forEach((row, i) => {
    const old = before.rows[i];
    const cells = after.columns
      .map((column, j) => ({ column, before: old?.[before.columns.indexOf(column)] ?? '', after: row[j] ?? '' }))
      .filter((cell) => cell.before !== cell.after);
    if (cells.length) out.push({ symbol: symbolOf(row[symbolIndex] ?? ''), isNew: !old, cells });
  });
  return out;
}
