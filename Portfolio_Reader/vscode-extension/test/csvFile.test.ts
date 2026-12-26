import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { backupPortfolio, findPortfolio, readPortfolio, savePortfolio } from '../src/csvFile';
import { CSV } from './fixture';

let folder: string;
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'portfolio-csv-')); });
afterEach(() => rmSync(folder, { recursive: true, force: true }));

describe('csvFile', () => {
  it('saves with the mode of the original file and leaves no temporary file', () => {
    const path = join(folder, 'My_Portfolio.csv');
    writeFileSync(path, CSV);
    chmodSync(path, 0o600);
    savePortfolio(path, readPortfolio(path));
    expect(readFileSync(path, 'utf8')).toBe(CSV);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(existsSync(`${path}.tmp`)).toBe(false);
  });

  it('rejects a file that is not UTF-8', () => {
    const path = join(folder, 'bad.csv');
    writeFileSync(path, Buffer.from([0x61, 0x3b, 0xff, 0x0a]));
    expect(() => readPortfolio(path)).toThrow();
  });

  it('finds the file in the configured order', () => {
    expect(findPortfolio('', [folder])).toBeNull();
    const nested = join(folder, 'Portfolio_Reader', 'My_Portfolio.csv');
    mkdirSync(join(folder, 'Portfolio_Reader'));
    writeFileSync(nested, CSV);
    expect(findPortfolio('', [folder])).toBe(nested);
    const root = join(folder, 'My_Portfolio.csv');
    writeFileSync(root, CSV);
    expect(findPortfolio('', [folder])).toBe(root);
    expect(findPortfolio('/set/by/user.csv', [folder])).toBe('/set/by/user.csv');
  });

  it('copies the file to a dated folder and does not replace a copy', () => {
    const path = join(folder, 'My_Portfolio.csv');
    writeFileSync(path, CSV);
    const date = new Date(2026, 0, 2, 3, 4, 5);
    const backup = backupPortfolio(path, date);
    expect(backup).toBe(join(realpathSync(folder), 'backup_2026-01-02_030405', 'My_Portfolio.csv'));
    expect(readFileSync(backup, 'utf8')).toBe(CSV);
    expect(() => backupPortfolio(path, date)).toThrow();
  });
});
