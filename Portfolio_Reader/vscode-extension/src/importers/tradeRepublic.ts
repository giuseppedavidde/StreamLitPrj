/** Official Trade Republic transaction export (comma, decimal point, signed amounts). */
import { serializeCsv, type CsvTable } from '../core/csv';
import type { Movement } from '../core/positions';
import { columnIndex, cryptoSymbol, occurrence, period, type Parsed } from './common';

export const TR_REQUIRED = [
  'datetime', 'account_type', 'category', 'type', 'asset_class', 'symbol', 'shares', 'amount', 'fee', 'tax', 'currency',
  'transaction_id',
];
const PRIVATE = ['description', 'counterparty_name', 'counterparty_iban', 'payment_reference', 'mcc_code'];
const CASH_UNKNOWN = [
  'MERGER', 'EXCHANGE', 'CRYPTO_TRADING', 'PRIVATE_MARKET_BUY', 'PRIVATE_MARKET_SELL', 'OTHER_EXECUTION', 'MANUAL',
];
// A free crypto receipt worth at least this is a transfer with its cost, below it is a staking reward.
const TRANSFER_MIN = 20;
const CATEGORY: Record<string, string> = { FUND: 'ETF', STOCK: 'Stock', CRYPTO: 'Crypto' };
const KEY_COLUMNS = ['datetime', 'type', 'category', 'symbol', 'shares', 'amount', 'fee', 'tax', 'currency'];

/** `unitCosts`: true EUR cost of one unit, by instrument. The file price of a transfer is often wrong. */
export function parseTradeRepublic(table: CsvTable, unitCosts: Readonly<Record<string, number>> = {}): Parsed {
  const reader = (row: string[]) => (name: string): string => (row[columnIndex(table, name)] ?? '').trim();
  const accounts = new Set(table.rows.map((row) => reader(row)('account_type')));
  if (accounts.size > 1) throw new Error('Il file contiene più tipi di conto (account_type): esporta un conto alla volta.');
  const movements: Movement[] = [];
  const ignored: Record<string, number> = {};
  const dates: string[] = [];
  const key = occurrence();
  const migrated = migrations(table);
  table.rows.forEach((row, index) => {
    const at = reader(row);
    const number = (name: string): number => {
      const text = at(name);
      const value = text ? Number(text) : 0;
      if (!Number.isFinite(value)) throw new Error(`Riga ${index + 2}: numero non valido nella colonna ${name}.`);
      return value;
    };
    const datetime = at('datetime');
    if (!/^\d{4}-\d{2}-\d{2}/.test(datetime)) throw new Error(`Riga ${index + 2}: data non valida.`);
    dates.push(datetime);
    const symbol = at('symbol');
    if (!symbol || migrated.has(row)) return;
    const assetClass = at('asset_class').toUpperCase();
    const category = at('category').toUpperCase();
    const type = at('type').toUpperCase();
    const isCrypto = assetClass === 'CRYPTO';
    const instrument = isCrypto ? cryptoSymbol(symbol) ?? `${symbol}-EUR` : symbol;
    const id = at('transaction_id');
    const movement: Movement = {
      key: id || key(KEY_COLUMNS.map(at).join('|')),
      date: datetime, instrument, isin: isCrypto ? null : symbol, symbol: instrument,
      name: at('name') || symbol, category: CATEGORY[assetClass] ?? 'Altro',
      shares: 0, kind: 'unknown', cost: null, currency: at('currency') || 'EUR', issue: null,
    };
    const shares = number('shares');
    const label = `${category} ${type}`;
    if (category === 'TRADING' && (type === 'BUY' || type === 'SAVINGS_PLAN_EXECUTED')) {
      if (!at('amount')) throw new Error(`Riga ${index + 2}: importo mancante.`);
      Object.assign(movement, {
        kind: 'buy', shares: Math.abs(shares), cost: -(number('amount') + number('fee') + number('tax')),
      });
    } else if (category === 'TRADING' && type === 'SELL') {
      Object.assign(movement, { kind: 'sell', shares: -Math.abs(shares) });
    } else if (category === 'CORPORATE_ACTION' && ['REDEMPTION', 'FINAL_MATURITY', 'WARRANT_EXERCISE'].includes(type)) {
      Object.assign(movement, { kind: 'sell', shares });
    } else if (category === 'DELIVERY' && type === 'FREE_RECEIPT') {
      const value = shares * number('price');
      if (isCrypto && value >= TRANSFER_MIN) Object.assign(movement, { kind: 'buy', shares, cost: shares * (unitCosts[instrument] ?? number('price')) });
      else if (isCrypto) Object.assign(movement, { kind: 'reward', shares });
      else Object.assign(movement, { shares, issue: 'Consegna gratuita da verificare' });
    } else if (category === 'CORPORATE_ACTION' && type === 'SPLIT') {
      movement.issue = 'Split da verificare';
    } else if (category === 'CASH') {
      if (!CASH_UNKNOWN.includes(type)) return;
      movement.issue = `Operazione da verificare (${type})`;
      ignored[label] = (ignored[label] ?? 0) + 1;
    } else {
      if (!shares) return;
      movement.issue = `Operazione non gestita (${label})`;
      ignored[label] = (ignored[label] ?? 0) + 1;
    }
    movements.push(movement);
  });
  return { movements, skipped: [], ignored, ...period(dates) };
}

/** A custody migration books the same quantity out and in: the pairs change nothing. */
function migrations(table: CsvTable): Set<string[]> {
  const [category, type, symbol, date, shares] = ['category', 'type', 'symbol', 'datetime', 'shares']
    .map((name) => columnIndex(table, name)) as [number, number, number, number, number];
  const groups = new Map<string, string[][]>();
  for (const row of table.rows) {
    if (row[category]?.trim().toUpperCase() !== 'DELIVERY' || row[type]?.trim().toUpperCase() !== 'MIGRATION') continue;
    const id = `${row[symbol]?.trim()}|${row[date]?.slice(0, 10)}`;
    groups.set(id, [...(groups.get(id) ?? []), row]);
  }
  return new Set([...groups.values()]
    .filter((rows) => Math.abs(rows.reduce((sum, row) => sum + Number(row[shares]), 0)) < 1e-9)
    .flat());
}

/** The export contains card payments and IBAN codes: only instrument rows stay, without personal cells. */
export function sanitizeTradeRepublic(table: CsvTable): string {
  const symbol = columnIndex(table, 'symbol');
  const cleared = new Set(PRIVATE.map((name) => columnIndex(table, name)));
  const rows = table.rows
    .filter((row) => (row[symbol] ?? '').trim())
    .map((row) => row.map((cell, index) => (cleared.has(index) ? '' : cell)));
  return serializeCsv({ ...table, rows, bom: false }, ',');
}
