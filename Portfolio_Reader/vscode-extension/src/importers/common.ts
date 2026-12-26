/** Shared by the CSV importers. */
import type { CsvTable } from '../core/csv';
import type { Movement } from '../core/positions';

export interface Parsed {
  movements: Movement[];
  /** Instruments that the totals cannot hold. */
  skipped: { label: string; reason: string }[];
  /** Row types without effect on shares, with their count. */
  ignored: Record<string, number>;
  from: string | null;
  to: string | null;
}

export function columnIndex(table: CsvTable, ...names: string[]): number {
  const columns = table.columns.map((column) => column.trim().toLowerCase());
  for (const name of names) {
    const index = columns.indexOf(name.toLowerCase());
    if (index >= 0) return index;
  }
  return -1;
}

/** Repeated rows of one file get #2, #3: the store then keeps the largest count of one file. */
export function occurrence(): (base: string) => string {
  const seen = new Map<string, number>();
  return (base) => {
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return `${base}#${count}`;
  };
}

export function period(dates: readonly string[]): { from: string | null; to: string | null } {
  const sorted = dates.map((date) => date.slice(0, 10)).sort();
  return { from: sorted[0] ?? null, to: sorted.at(-1) ?? null };
}

const CRYPTO_ISIN = /^XF000([A-Z]+)\d+$/;
/** Crypto pseudo-ISIN (XF000BTC0017) to BTC-EUR, or null. */
export function cryptoSymbol(code: string): string | null {
  const match = CRYPTO_ISIN.exec(code);
  return match ? `${match[1]}-EUR` : null;
}
