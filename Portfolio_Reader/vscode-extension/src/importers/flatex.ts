/** Flatex CSV exports: Depotumsätze (two header variants) and Depotbestand. */
import { serializeCsv, type CsvTable } from '../core/csv';
import type { Movement } from '../core/positions';
import { columnIndex, cryptoSymbol, occurrence, period, type Parsed } from './common';

export const FLATEX_COLUMNS = {
  date: ['Buchtag', 'Buchungstag'],
  isin: ['ISIN'],
  nominal: ['Nominal', 'Nominal (Stk.)'],
  text: ['Buchungsinformationen', 'Buchungsinformation'],
  number: ['TA-Nr.', 'TA.-Nr.'],
} as const;
export const HOLDING_COLUMNS = ['Bezeichnung', 'ISIN', 'Kategorie', 'Stk./Nominale'];

const at = (row: string[], index: number): string => (index < 0 ? '' : (row[index] ?? '').trim());
/** The blank column after an amount holds its unit or currency. */
const unitColumn = (table: CsvTable, index: number): number =>
  index >= 0 && table.columns[index + 1]?.trim() === '' ? index + 1 : -1;

/** German numbers if one amount of the file has a comma, else a decimal point. */
function numberParser(table: CsvTable, columns: readonly number[]): (text: string, line: number) => number {
  const german = table.rows.some((row) => columns.some((column) => at(row, column).includes(',')));
  return (text, line) => {
    const pattern = german ? /^[+-]?(\d{1,3}(\.\d{3})+|\d+)(,\d+)?$/ : /^[+-]?\d+(\.\d+)?$/;
    if (!pattern.test(text)) throw new Error(`Riga ${line}: numero non valido.`);
    return Number(german ? text.replace(/\./g, '').replace(',', '.') : text);
  };
}

function isoDate(text: string, line: number): string {
  const match = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(text);
  if (!match) throw new Error(`Riga ${line}: data non valida (attesa GG.MM.AAAA).`);
  return `${match[3]}-${match[2]}-${match[1]}`;
}

function instrument(isin: string): { instrument: string; isin: string | null; symbol: string } {
  const crypto = cryptoSymbol(isin);
  return crypto ? { instrument: crypto, isin: null, symbol: crypto } : { instrument: isin, isin, symbol: isin };
}

export function parseFlatexTransactions(table: CsvTable): Parsed {
  const column = Object.fromEntries(Object.entries(FLATEX_COLUMNS)
    .map(([key, names]) => [key, columnIndex(table, ...names)])) as Record<keyof typeof FLATEX_COLUMNS, number>;
  const price = columnIndex(table, 'Kurs');
  const amount = columnIndex(table, 'Betrag');
  const exchange = columnIndex(table, 'Devisenkurs');
  const nameColumn = columnIndex(table, 'Bezeichnung');
  const unit = unitColumn(table, column.nominal);
  const parse = numberParser(table, [amount, price].filter((index) => index >= 0));
  const movements: Movement[] = [];
  const skipped = new Map<string, { label: string; reason: string }>();
  const dates: string[] = [];
  const key = occurrence();
  const neutral = new Map<string, Movement[]>();
  table.rows.forEach((row, index) => {
    const line = index + 2;
    const date = isoDate(at(row, column.date), line);
    dates.push(date);
    const isin = at(row, column.isin);
    if (!isin) return;
    const name = at(row, nameColumn) || isin;
    if (!['', 'stk.', 'stück'].includes(at(row, unit).toLowerCase())) {
      skipped.set(isin, { label: name, reason: 'quantità non in pezzi (valore nominale)' });
      return;
    }
    const shares = parse(at(row, column.nominal), line);
    const text = at(row, column.text);
    const lower = text.toLowerCase();
    const movement: Movement = {
      key: key([at(row, column.number), isin, at(row, column.nominal), text].join('|')),
      date, ...instrument(isin), name, category: isin.startsWith('XF') ? 'Crypto' : 'Stock',
      shares, kind: 'unknown', cost: null, currency: 'EUR', issue: null,
    };
    const successor = /split.* in isin ([a-z0-9]{12})\b/.exec(lower)?.[1]?.toUpperCase();
    if (successor) movement.successor = successor;
    if (lower.includes('wp-eingang')) movement.transfer = true;
    const buy = lower.includes('order kauf');
    const sell = /order verkauf|ablauf|vorz\. ko/.test(lower);
    if (lower.includes('storno')) movement.issue = 'Storno da verificare';
    else if (buy || sell) {
      if ((buy && shares < 0) || (sell && shares > 0)) {
        throw new Error(`Riga ${line}: il segno della quantità contraddice il testo dell'operazione.`);
      }
      movement.kind = buy ? 'buy' : 'sell';
      if (buy) {
        const total = at(row, amount);
        if (total) {
          let cost = Math.abs(parse(total, line));
          let currency = at(row, unitColumn(table, amount)) || 'EUR';
          const fx = at(row, exchange) ? parse(at(row, exchange), line) : 1;
          if (currency !== 'EUR' && fx !== 1 && fx > 0) {
            cost /= fx;
            currency = 'EUR';
          }
          Object.assign(movement, { cost, currency });
        } else {
          const unitPrice = at(row, price);
          if (!unitPrice) throw new Error(`Riga ${line}: manca il prezzo dell'acquisto.`);
          Object.assign(movement, {
            cost: Math.abs(shares) * parse(unitPrice, line), currency: at(row, unitColumn(table, price)) || 'EUR',
          });
        }
      }
    } else if (/thesaurierung|erträgnis|ausschüttung|lagerstellenwechsel/.test(lower)) {
      movement.kind = 'neutral';
      const group = `${isin}|${date}`;
      neutral.set(group, [...(neutral.get(group) ?? []), movement]);
    } else movement.issue = 'Operazione da verificare';
    movements.push(movement);
  });
  for (const group of neutral.values()) {
    if (Math.abs(group.reduce((sum, item) => sum + item.shares, 0)) > 1e-6) {
      for (const item of group) item.issue = 'Variazione di quote senza ordine, da verificare';
    }
  }
  // Flatex lists the newest rows first. The ledger needs the oldest first inside one day.
  if (dates.length > 1 && dates[0]! > dates.at(-1)!) movements.reverse();
  return { movements, skipped: [...skipped.values()], ignored: {}, ...period(dates) };
}

export interface Holding {
  instrument: string; isin: string | null; symbol: string; name: string; category: string;
  shares: number; invested: number | null; currency: string;
}

export function parseFlatexHoldings(table: CsvTable): Holding[] {
  const [name, isin, category, quantity] = HOLDING_COLUMNS.map((column) => columnIndex(table, column)) as [
    number, number, number, number,
  ];
  // These two names are an assumption: public sources give only the first four columns.
  const value = columnIndex(table, 'Einstandswert');
  const unitCost = columnIndex(table, 'Einstandskurs');
  const parse = numberParser(table, [quantity, value, unitCost].filter((index) => index >= 0));
  const holdings: Holding[] = [];
  table.rows.forEach((row, index) => {
    const code = at(row, isin);
    if (!code) return;
    const line = index + 2;
    const shares = parse(at(row, quantity), line);
    const kind = at(row, category).toLowerCase();
    const costColumn = at(row, value) ? value : at(row, unitCost) ? unitCost : -1;
    const invested = costColumn < 0 ? null : parse(at(row, costColumn), line) * (costColumn === unitCost ? shares : 1);
    holdings.push({
      ...instrument(code),
      name: at(row, name) || code,
      category: code.startsWith('XF') || kind.includes('krypto') ? 'Crypto'
        : /etf|fonds/.test(kind) ? 'ETF' : kind.includes('aktie') ? 'Stock' : 'Altro',
      shares,
      invested,
      currency: at(row, unitColumn(table, costColumn)) || 'EUR',
    });
  });
  return holdings;
}

/** Removes the account numbers. */
export function sanitizeFlatex(table: CsvTable): string {
  const depot = columnIndex(table, 'Depot');
  if (depot >= 0 && new Set(table.rows.map((row) => at(row, depot)).filter(Boolean)).size > 1) {
    throw new Error('Il file contiene più depositi (Depot): esporta un deposito alla volta.');
  }
  const cleared = new Set([columnIndex(table, 'Nummer'), depot].filter((index) => index >= 0));
  const rows = table.rows.map((row) => row.map((cell, index) => (cleared.has(index) ? '' : cell)));
  return serializeCsv({ ...table, rows, bom: false }, ';');
}
