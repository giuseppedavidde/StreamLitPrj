import { describe, expect, it } from 'vitest';
import { aggregate, filterRows, importWarnings, parseBitpanda, planImport } from '../src/core/bitpandaImport';
import type { Holding } from '../src/core/holdings';
import { close, golden } from './golden';

describe('parity with the Python import', () => {
  for (const item of golden.imports as { name: string; text: string; filtered: [string, string, number | null, number | null][]; grouped: [string, number, number, number | null][] }[]) {
    it(item.name, () => {
      const filtered = filterRows(parseBitpanda(item.text)).sort((a, b) => (a.id < b.id ? -1 : 1));
      expect(filtered.map((row) => [row.id, row.asset])).toEqual(item.filtered.map(([id, asset]) => [id, asset]));
      filtered.forEach((row, i) => {
        close(row.amount, item.filtered[i]![2], `amount ${row.id}`);
        close(row.fiat, item.filtered[i]![3], `fiat ${row.id}`);
      });
      const grouped = aggregate(filtered);
      expect(grouped.map((entry) => entry.asset)).toEqual(item.grouped.map(([asset]) => asset));
      grouped.forEach((entry, i) => {
        close(entry.amount, item.grouped[i]![1], `${entry.asset} amount`);
        close(entry.fiat, item.grouped[i]![2], `${entry.asset} fiat`);
        close(entry.median, item.grouped[i]![3], `${entry.asset} median`);
      });
    });
  }
});

describe('import rules', () => {
  const holding = (symbol: string, shares: number): Holding =>
    ({ symbol, name: symbol, shares, cost: 1, invested: shares, lastBuy: '', lastStaking: '' });
  const entry = (asset: string, amount: number) => ({ asset, amount, fiat: 10, median: 10 / amount, lastTrade: '2024-01-01' });

  it('rejects another file', () => {
    expect(() => parseBitpanda('a,b,c\n1,2,3\n')).toThrow(/Bitpanda/);
    expect(() => parseBitpanda(`${'x\n'.repeat(6)}"Transaction ID","b"\n`)).toThrow(/Bitpanda/);
  });

  it('does not preselect an asset with fewer shares than the snapshot', () => {
    const changes = planImport([holding('SOL', 5), holding('BTC', 1)], [entry('SOL', 4), entry('BTC', 2), entry('ADA', 3), entry('XRP', 0)]);
    expect(changes.map((change) => [change.symbol, change.preselected])).toEqual([['SOL', false], ['BTC', true], ['ADA', true]]);
    expect(changes[0]!.note).toBe('Il file ha meno quantità: possono mancare le ricompense di staking.');
  });

  it('warns about sales and withdrawals', () => {
    expect(importWarnings(parseBitpanda(golden.imports[0].text))).toHaveLength(1);
  });
});
