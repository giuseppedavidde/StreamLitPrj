/** File access for the portfolio CSV. No VS Code dependency. */
import { existsSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { parseCsv, serializeCsv, type CsvTable } from './core/csv';

export function readPortfolio(path: string): CsvTable {
  // A file that is not UTF-8 causes an error and not silent damage.
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(path));
  return parseCsv(text);
}

export function savePortfolio(path: string, table: CsvTable): void {
  const target = realpathSync(path);
  const temporary = `${target}.tmp`;
  const mode = statSync(target).mode & 0o777;
  try {
    writeFileSync(temporary, serializeCsv(table), { encoding: 'utf8', mode });
    chmodSync(temporary, mode); // The umask must not change the mode.
    renameSync(temporary, target);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

export function findPortfolio(configured: string, folders: readonly string[]): string | null {
  if (configured) return configured;
  for (const folder of folders) {
    for (const candidate of [join(folder, 'My_Portfolio.csv'), join(folder, 'Portfolio_Reader', 'My_Portfolio.csv')]) {
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}
