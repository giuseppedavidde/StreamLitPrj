/** File access for the portfolio CSV. No VS Code dependency. */
import { constants, copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync, chmodSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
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

/** Copies the file to `backup_<date>_<time>/` beside it. The file name stays, so that git ignore rules stay valid. */
export function backupPortfolio(path: string, now: Date): string {
  const target = realpathSync(path);
  const stamp = now.toLocaleString('sv-SE').replace(' ', '_').replace(/:/g, '');
  const folder = join(dirname(target), `backup_${stamp}`);
  mkdirSync(folder);
  const backup = join(folder, basename(target));
  copyFileSync(target, backup, constants.COPYFILE_EXCL);
  return backup;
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
