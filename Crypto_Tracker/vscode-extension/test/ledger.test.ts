import { describe, expect, it } from 'vitest';
import { parseCsv, serializeCsv } from '../src/core/csv';
import { readHoldings } from '../src/core/holdings';
import { applyOperations, diffTables, type Operation, type Transaction } from '../src/core/ledger';
import { close, golden } from './golden';

const buy = (over: Partial<Transaction> = {}): Operation =>
  ({ kind: 'transaction', id: '1', symbol: 'BTC', invested: 100, quantity: 0.002, staking: false, date: '2026-02-03', ...over });

const RAW = '\uFEFFSymbol;Name;Shares;Share Cost (EUR);Invested (EUR);Note\r\n'
  + 'BTC;Bitcoin;0.0653371309999999;34000.50;2221.5;keep me\r\n'
  + 'SHIB;Shiba;1000;2.645e-05;0.02645;x\r\n';

describe('parity with calculate_dca_update', () => {
  for (const item of golden.transactions as { name: string; transaction: Omit<Transaction, 'kind' | 'id'>; expected: [string, number, number, number, string, string][] }[]) {
    it(item.name, () => {
      const out = applyOperations(parseCsv(golden.portfolio), [{ kind: 'transaction', id: 'x', ...item.transaction }]);
      const rows = readHoldings(out);
      expect(rows.map((row) => row.symbol)).toEqual(item.expected.map(([symbol]) => symbol));
      rows.forEach((row, i) => {
        const [, shares, cost, invested, lastBuy, lastStaking] = item.expected[i]!;
        close(row.shares, shares, `${row.symbol} shares`);
        close(row.cost, cost, `${row.symbol} cost`);
        close(row.invested, invested, `${row.symbol} invested`);
        expect([row.lastBuy, row.lastStaking]).toEqual([lastBuy, lastStaking]);
      });
    });
  }
});

describe('applyOperations', () => {
  it('keeps the text of untouched cells, unknown columns, CRLF and BOM', () => {
    const table = parseCsv(RAW);
    expect(serializeCsv(applyOperations(table, []))).toBe(RAW);
    const text = serializeCsv(applyOperations(table, [buy({ symbol: 'SHIB', invested: 1, quantity: 100 })]));
    expect(text.startsWith('\uFEFF')).toBe(true);
    expect(text).toContain('BTC;Bitcoin;0.0653371309999999;34000.50;2221.5;keep me;\r\n');
    expect(text).toContain(';x;2026-02-03\r\n');
    const staking = serializeCsv(applyOperations(table, [buy({ invested: 0, staking: true, quantity: 0.001, date: '' })]));
    expect(staking).toContain(';2221.5;keep me\r\n');
    expect(staking).toContain('SHIB;Shiba;1000;2.645e-05;0.02645;x\r\n');
    expect(table.rows[0]![2]).toBe('0.0653371309999999');
  });

  it('rejects wrong input', () => {
    const table = parseCsv(RAW);
    const fail = (operation: Operation, pattern: RegExp) => expect(() => applyOperations(table, [operation])).toThrow(pattern);
    fail(buy({ quantity: 0 }), /quantità/);
    fail(buy({ invested: 0 }), /EUR/);
    fail(buy({ quantity: -1, invested: -5 }), /sotto 0/);
    fail(buy({ symbol: 'NEW', quantity: -1, invested: -5 }), /Non possiedi/);
    expect(() => applyOperations(parseCsv('Symbol;Shares\nBTC;1\n'), [buy()])).toThrow(/Colonna mancante/);
    expect(() => applyOperations(parseCsv(RAW.replace('2221.5', 'n/a')), [buy()])).toThrow(/non validi/);
  });

  it('replaces only the imported rows and lists the changes', () => {
    const table = parseCsv(RAW);
    const after = applyOperations(table, [{
      kind: 'import', id: 'i',
      rows: [{ symbol: 'BTC', shares: 0.07, cost: 30000, invested: 2100, lastTrade: '2026-01-01' },
        { symbol: 'ADA', shares: 10, cost: 0.5, invested: 5, lastTrade: '' }],
    }]);
    expect(after.rows[1]!.slice(0, 6)).toEqual(table.rows[1]);
    expect(diffTables(table, after).map((change) => [change.symbol, change.isNew])).toEqual([['BTC', false], ['ADA', true]]);
    expect(after.rows[2]![1]).toBe('ADA Crypto');
  });
});
