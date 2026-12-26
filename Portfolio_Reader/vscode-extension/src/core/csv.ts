/** CSV (semicolon by default) that keeps the original text of each cell. */
export interface CsvTable { columns: string[]; rows: string[][]; eol: string; bom: boolean }

export function parseCsv(source: string, delimiter = ';'): CsvTable {
  const bom = source.startsWith('\uFEFF');
  const text = bom ? source.slice(1) : source;
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let quoted = false;
  const endRecord = (): void => {
    record.push(field);
    field = '';
    if (record.length > 1 || record[0] !== '') records.push(record);
    record = [];
  };
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]!;
    if (quoted) {
      if (char !== '"') field += char;
      else if (text[i + 1] === '"') { field += '"'; i += 1; }
      else quoted = false;
    } else if (char === '"' && field === '') quoted = true;
    else if (char === delimiter) { record.push(field); field = ''; }
    else if (char === '\n') endRecord();
    else if (char === '\r' && text[i + 1] === '\n') continue;
    else field += char;
  }
  if (quoted) throw new Error('CSV non valido: virgolette non chiuse.');
  if (field !== '' || record.length > 0) endRecord();
  const [columns, ...rows] = records;
  if (!columns) throw new Error('Il CSV è vuoto.');
  rows.forEach((row, index) => {
    if (row.length > columns.length) {
      throw new Error(`CSV non valido: la riga dati ${index + 1} ha ${row.length} campi, ne servono ${columns.length}.`);
    }
    while (row.length < columns.length) row.push('');
  });
  return { columns, rows, eol: text.includes('\r\n') ? '\r\n' : '\n', bom };
}

/** Bytes that are not UTF-8 cause an error and not silent damage. */
export const decodeCsv = (bytes: Uint8Array): CsvTable =>
  parseCsv(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes));

export function serializeCsv(table: CsvTable, delimiter = ';'): string {
  const quote = (cell: string): string => (cell.includes(delimiter) || /["\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell);
  const lines = [table.columns, ...table.rows].map((row) => row.map(quote).join(delimiter) + table.eol);
  return (table.bom ? '\uFEFF' : '') + lines.join('');
}

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
/** Empty or non-numeric cells are 0, as in the Python `to_number`. */
export function toNumber(value: string | undefined): number {
  const text = (value ?? '').trim();
  return NUMBER.test(text) ? Number(text) : 0;
}
/** Whole numbers keep one decimal (`5.0`), as pandas writes them. */
export function formatNumber(value: number): string {
  return Number.isInteger(value) ? value.toFixed(1) : String(value);
}
