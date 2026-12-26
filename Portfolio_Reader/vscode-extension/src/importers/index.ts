/** Encoding, format detection and removal of personal data. */
import { parseCsv, type CsvTable } from '../core/csv';
import { columnIndex } from './common';
import { FLATEX_COLUMNS, HOLDING_COLUMNS, sanitizeFlatex } from './flatex';
import { sanitizeTradeRepublic, TR_REQUIRED } from './tradeRepublic';

export type Format = 'traderepublic/transactions' | 'flatex/transactions' | 'flatex/holdings';
export const MAX_BYTES = 5 * 1024 * 1024;

export function decode(bytes: Uint8Array): string {
  if (bytes.length > MAX_BYTES) throw new Error('File troppo grande (oltre 5 MB).');
  if (bytes.includes(0)) throw new Error('Il file non è un CSV di testo.');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

const EXPECTED = 'Formato non riconosciuto. Formati attesi: Trade Republic (export transazioni), '
  + 'Flatex Depotumsätze, Flatex Depotbestand.';

/** Uses only the header line. The column order is not important. */
export function detect(text: string): { format: Format; delimiter: ',' | ';' } {
  const line = text.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0] ?? '';
  let partial: { name: string; missing: string[] } | null = null;
  for (const delimiter of [',', ';'] as const) {
    let header: CsvTable;
    try {
      header = parseCsv(line, delimiter);
    } catch {
      continue;
    }
    const has = (...names: readonly string[]): boolean => columnIndex(header, ...names) >= 0;

    const trMissing = TR_REQUIRED.filter((name) => !has(name));
    if (trMissing.length === 0) return { format: 'traderepublic/transactions', delimiter };
    if (has('account_type') || has('transaction_id')) partial = { name: 'Trade Republic', missing: trMissing };

    const holdingMissing = HOLDING_COLUMNS.filter((name) => !has(name));
    if (holdingMissing.length === 0) return { format: 'flatex/holdings', delimiter };

    const missing = Object.values(FLATEX_COLUMNS).filter((names) => !has(...names)).map((names) => names[0] as string);
    if (!has('Kurs') && !has('Betrag')) missing.push('Kurs o Betrag');
    if (missing.length === 0) return { format: 'flatex/transactions', delimiter };
    if (has('ISIN') && (has(...FLATEX_COLUMNS.text) || has('Nominal'))) partial = { name: 'Flatex Depotumsätze', missing };
    else if (has('ISIN') && has('Stk./Nominale')) partial = { name: 'Flatex Depotbestand', missing: holdingMissing };
  }
  if (partial) throw new Error(`Formato ${partial.name} riconosciuto, ma mancano le colonne: ${partial.missing.join(', ')}.`);
  throw new Error(EXPECTED);
}

/** The UTF-8 text to store. It keeps the header. */
export function sanitize(file: { format: Format; table: CsvTable }): string {
  return file.format === 'traderepublic/transactions' ? sanitizeTradeRepublic(file.table) : sanitizeFlatex(file.table);
}
