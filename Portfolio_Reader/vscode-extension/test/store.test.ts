import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { load, preview, readSnapshot, safePath, savePreview, writeSnapshot } from '../src/importers/store';
import { FLATEX_A, flatexA, HOLDINGS, trCsv, trRow } from './importFixtures';

let root: string;
let downloads: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'store-repo-'));
  downloads = mkdtempSync(join(tmpdir(), 'store-dl-'));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(downloads, { recursive: true, force: true });
});

const file = (name: string, text: string): string => {
  const path = join(downloads, name);
  writeFileSync(path, text);
  return path;
};
const importFile = (path: string): number => savePreview(preview([path], root), root);
const stored = (folder: string): string[] => readdirSync(join(root, 'Portfolio', folder)).sort();
const shares = (): number => load(root).snapshots[0]!.positions[0]!.shares;
const first = trRow({});
const second = trRow({ transaction_id: 'T2', datetime: '2026-02-03T10:00:00Z' });

describe('store', () => {
  it('refreshes a snapshot with equal holdings only if it is newer', () => {
    const snapshot = (syncedAt: string) => ({ broker: 'ibkr' as const, asOf: null, syncedAt, positions: [], skipped: [] });
    expect(writeSnapshot(root, snapshot('2026-01-02T00:00:00Z'))).toBe(true);
    expect(writeSnapshot(root, snapshot('2026-01-03T00:00:00Z'))).toBe(false);
    expect(writeSnapshot(root, snapshot('2026-01-03T00:00:00Z'), true)).toBe(true);
    expect(writeSnapshot(root, snapshot('2026-01-01T00:00:00Z'), true)).toBe(false);
    expect(readSnapshot(root, 'ibkr')!.syncedAt).toBe('2026-01-03T00:00:00Z');
  });

  it('writes named files, merges overlapping exports and keeps the download', () => {
    const source = trCsv(first);
    const path = file('a.csv', source);
    const plan = preview([path], root);
    expect(plan.preview.files[0]).toMatchObject({ rows: 1, newRows: 1, duplicates: 0 });
    expect(plan.preview.quantities[0]).toMatchObject({ before: 0, after: 2 });
    expect(() => stored('trade-republic/transactions')).toThrow();
    expect(savePreview(plan, root)).toBe(1);
    expect(savePreview(plan, root)).toBe(0);
    expect(importFile(file('b.csv', trCsv(first, second)))).toBe(1);
    expect(stored('trade-republic/transactions')).toEqual([
      expect.stringMatching(/^2026-01-02_2026-01-02_[0-9a-f]{8}\.csv$/),
      expect.stringMatching(/^2026-01-02_2026-02-03_[0-9a-f]{8}\.csv$/),
    ]);
    expect(shares()).toBe(4);
    expect(load(root).snapshots[0]).toMatchObject({ broker: 'traderepublic', asOf: '2026-02-03' });
    expect(readFileSync(path, 'utf8')).toBe(source);
    expect(readFileSync(join(root, 'Portfolio/README.md'), 'utf8')).toContain('trade-republic');
  });

  it('does not write a file without new rows', () => {
    importFile(file('a.csv', trCsv(first)));
    const again = preview([file('again.csv', trCsv(first))], root);
    expect(again.preview.files[0]).toMatchObject({ newRows: 0, duplicates: 1 });
    expect(savePreview(again, root)).toBe(0);
  });

  it('keeps equal rows of one file and does not add them across files', () => {
    const twin = trRow({ transaction_id: '' });
    importFile(file('a.csv', trCsv(twin, twin)));
    importFile(file('b.csv', trCsv(twin, twin, second)));
    expect(shares()).toBe(6);
  });

  it('uses the newest file for conflicting content and sets an issue', () => {
    importFile(file('a.csv', trCsv(first)));
    importFile(file('b.csv', trCsv(trRow({ shares: '3' }), second)));
    const [position] = load(root).snapshots[0]!.positions;
    expect(position!.shares).toBe(5);
    expect(position!.issue).toContain('dati diversi');
  });

  it('uses a holdings file that is not older than the transactions', () => {
    importFile(file('t.csv', `${FLATEX_A}\n${flatexA('02.02.2026', 'XX0000000003', '2', 'ORDER Kauf', '1')}\n`));
    const holdings = file('h.csv', `${HOLDINGS}\nGamma;XX0000000003;ETF;2;;\n`);
    utimesSync(holdings, new Date('2026-03-01T12:00:00Z'), new Date('2026-03-01T12:00:00Z'));
    importFile(holdings);
    expect(stored('flatex/holdings')).toEqual([expect.stringMatching(/^2026-03-01_[0-9a-f]{8}\.csv$/)]);
    expect(load(root).snapshots[0]!.positions[0]).toMatchObject({ category: 'ETF', shares: 2, invested: 21, issue: null });
  });

  it('reports an unreadable import on its broker only', () => {
    importFile(file('a.csv', trCsv(first)));
    mkdirSync(join(root, 'Portfolio/flatex/transactions'), { recursive: true });
    writeFileSync(join(root, 'Portfolio/flatex/transactions/2026-01-01_2026-01-01_00000000.csv'), 'a;b\n');
    const result = load(root);
    expect(result.snapshots.map((item) => item.broker)).toEqual(['traderepublic']);
    expect(result.errors.flatex).toContain('Import non leggibile');
  });

  it('rejects a path outside of Portfolio and symbolic links', () => {
    expect(() => safePath(root, '..', 'x')).toThrow('fuori');
    mkdirSync(join(root, 'Portfolio'));
    symlinkSync(downloads, join(root, 'Portfolio/trade-republic'));
    expect(() => importFile(file('a.csv', trCsv(first)))).toThrow('collegamento simbolico');
    expect(readdirSync(downloads)).toEqual(['a.csv']);
  });

  it('keeps an option and a negative quantity in a snapshot', () => {
    const position = {
      symbol: 'ZZZ270115P00030000', isin: null, name: 'Zeta put', category: 'Opzione', shares: -1, currency: 'USD',
      invested: -200, price: { value: 1, currency: 'USD', date: '2026-03-09' }, priceSource: 'broker' as const, issue: null,
      option: { underlying: 'ZZZ', right: 'P' as const, strike: 30, expiry: '2027-01-15', multiplier: 100 },
    };
    writeSnapshot(root, { broker: 'ibkr', asOf: '2026-03-09', syncedAt: '', skipped: [], positions: [position] });
    expect(readSnapshot(root, 'ibkr')!.positions[0]).toMatchObject({ shares: -1, option: position.option });
  });

  it('writes a snapshot only if the holdings change', () => {
    const snapshot = {
      broker: 'etoro' as const, asOf: '2026-01-01', syncedAt: '2026-01-01T00:00:00Z', skipped: [],
      positions: [{
        symbol: 'AAA', isin: null, name: 'Alpha', category: 'Stock', shares: 1, currency: 'USD', invested: 10,
        price: null, priceSource: 'broker' as const, issue: null,
      }],
    };
    expect(writeSnapshot(root, snapshot)).toBe(true);
    expect(writeSnapshot(root, { ...snapshot, syncedAt: '2026-02-01T00:00:00Z' })).toBe(false);
    expect(readSnapshot(root, 'etoro')?.syncedAt).toBe('2026-01-01T00:00:00Z');
    expect(writeSnapshot(root, { ...snapshot, positions: [{ ...snapshot.positions[0]!, shares: 2 }] })).toBe(true);
    expect(readSnapshot(root, 'ibkr')).toBeNull();
  });
});
