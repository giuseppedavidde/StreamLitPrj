import { describe, expect, it } from 'vitest';
import { parseCsv } from '../src/core/csv';
import { parseFlatexHoldings, parseFlatexTransactions } from '../src/importers/flatex';
import { snapshotOf, transferCostsFromText } from '../src/importers/ledger';
import { decode, detect, sanitize } from '../src/importers/index';
import { parseTradeRepublic } from '../src/importers/tradeRepublic';
import { costBasis, load } from '../src/importers/store';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FLATEX_A, FLATEX_B, flatexA, HOLDINGS, TR_HEADER, trCsv, trRow } from './importFixtures';

const tr = (...rows: string[]) => parseTradeRepublic(parseCsv(trCsv(...rows), ','));

describe('Trade Republic migration and Stockperk', () => {
  const move = (id: string, shares: string) => trRow({
    transaction_id: id, category: 'DELIVERY', type: 'MIGRATION', asset_class: 'FUND', symbol: 'IE000TEST001', shares,
  });

  it('drops a migration that nets to zero and the Stockperk cash credit', () => {
    const parsed = tr(
      move('M1', '-36.082259'), move('M2', '36.082259'),
      trRow({ transaction_id: 'P1', category: 'CASH', type: 'STOCKPERK', symbol: 'US0000000001', shares: '', amount: '10.02' }),
    );
    expect(parsed.movements).toEqual([]);
    expect(parsed.ignored).toEqual({});
  });

  it('gives a cost to a large crypto transfer, not to a staking reward', () => {
    const receipt = (id: string, shares: string, price: string) => trRow({
      transaction_id: id, category: 'DELIVERY', type: 'FREE_RECEIPT', asset_class: 'CRYPTO', symbol: 'SOL', shares, price,
      amount: '', fee: '',
    });
    const [transfer, reward] = tr(receipt('F1', '10', '192'), receipt('F2', '0.01', '80')).movements;
    expect(transfer).toMatchObject({ kind: 'buy', shares: 10, cost: 1920 });
    expect(reward).toMatchObject({ kind: 'reward', shares: 0.01, cost: null });
  });

  it('prefers the true unit cost over the file price of a transfer', () => {
    const table = parseCsv(trCsv(trRow({
      category: 'DELIVERY', type: 'FREE_RECEIPT', asset_class: 'CRYPTO', symbol: 'SOL', shares: '10', price: '192', amount: '', fee: '',
    })), ',');
    expect(parseTradeRepublic(table, { 'SOL-EUR': 100 }).movements[0]).toMatchObject({ kind: 'buy', cost: 1000 });
  });

  it('keeps a migration without its counterpart as an issue', () => {
    const parsed = tr(move('M1', '36.082259'));
    expect(parsed.movements[0]?.issue).toContain('DELIVERY MIGRATION');
  });
});
const fa = (...rows: string[]) => parseFlatexTransactions(parseCsv(`${FLATEX_A}\n${rows.join('\n')}\n`));

describe('detect and decode', () => {
  it('detects the formats in any column order and with a BOM', () => {
    expect(detect(`\uFEFF${TR_HEADER}\n`)).toEqual({ format: 'traderepublic/transactions', delimiter: ',' });
    expect(detect(TR_HEADER.split(',').reverse().join(',')).format).toBe('traderepublic/transactions');
    expect(detect(FLATEX_A).format).toBe('flatex/transactions');
    expect(detect(FLATEX_B).format).toBe('flatex/transactions');
    expect(detect(HOLDINGS).format).toBe('flatex/holdings');
  });

  it('names the missing columns', () => {
    expect(() => detect('account_type,datetime,symbol')).toThrow('mancano le colonne: category');
    expect(() => detect('ISIN;Buchungsinformation;Kurs')).toThrow('Flatex Depotumsätze riconosciuto, ma mancano le colonne: Buchtag');
    expect(() => detect('a;b;c')).toThrow('Formati attesi');
  });

  it('decodes UTF-8 and windows-1252 and rejects binary or large files', () => {
    expect(decode(Buffer.from('Erträgnis', 'utf8'))).toBe('Erträgnis');
    expect(decode(Buffer.from('Erträgnis', 'latin1'))).toBe('Erträgnis');
    expect(() => decode(Buffer.from([65, 0]))).toThrow('testo');
    expect(() => decode(new Uint8Array(5 * 1024 * 1024 + 1))).toThrow('5 MB');
  });
});

describe('Trade Republic', () => {
  it('reads each row kind', () => {
    const result = tr(
      trRow({}),
      trRow({ transaction_id: 'T2', type: 'SAVINGS_PLAN_EXECUTED', fee: '', asset_class: 'FUND' }),
      trRow({ transaction_id: 'T3', type: 'SELL', shares: '-1', amount: '60' }),
      trRow({ transaction_id: 'T4', category: 'CORPORATE_ACTION', type: 'REDEMPTION', shares: '-1' }),
      trRow({ transaction_id: 'T5', category: 'DELIVERY', type: 'FREE_RECEIPT', asset_class: 'CRYPTO', symbol: 'XF000BTC0017', shares: '0.1' }),
      trRow({ transaction_id: 'T6', category: 'CORPORATE_ACTION', type: 'SPLIT', shares: '4' }),
      trRow({ transaction_id: 'T7', category: 'CASH', type: 'DIVIDEND' }),
      trRow({ transaction_id: 'T8', category: 'CASH', type: 'MERGER' }),
      trRow({ transaction_id: 'T9', category: 'NEW', type: 'THING' }),
    );
    expect(result.movements.map((item) => [item.kind, item.shares, item.cost])).toEqual([
      ['buy', 2, 101], ['buy', 2, 100], ['sell', -1, null], ['sell', -1, null], ['reward', 0.1, null],
      ['unknown', 0, null], ['unknown', 0, null], ['unknown', 0, null],
    ]);
    expect(result.movements[1]!.category).toBe('ETF');
    expect(result.movements[4]).toMatchObject({ instrument: 'BTC-EUR', isin: null, category: 'Crypto' });
    expect(result.movements[5]!.issue).toBe('Split da verificare');
    expect(result.ignored).toEqual({ 'CASH MERGER': 1, 'NEW THING': 1 });
  });

  it('numbers equal rows without an ID and stops at two account types', () => {
    const rows = tr(trRow({ transaction_id: '' }), trRow({ transaction_id: '' })).movements;
    expect(new Set(rows.map((item) => item.key)).size).toBe(2);
    expect(() => tr(trRow({}), trRow({ account_type: 'CHILD' }))).toThrow('account_type');
  });

  it('removes personal cells and rows without a symbol', () => {
    const source = trCsv(
      trRow({ description: 'Shop', counterparty_iban: 'IT60X0542811101000000123456', mcc_code: '5411' }),
      trRow({ category: 'CASH', type: 'CARD', symbol: '', counterparty_name: 'Mario', counterparty_iban: 'DE89370400440532013000' }),
    );
    const text = sanitize({ format: 'traderepublic/transactions', table: parseCsv(source, ',') });
    expect(text).not.toMatch(/IT60|DE89|Shop|Mario|5411/);
    expect(text.split('\n')[0]).toBe(TR_HEADER);
    expect(text.trim().split('\n')).toHaveLength(2);
  });
});

describe('Flatex', () => {
  it('reads German decimals, each row kind and reverses a newest-first file', () => {
    const result = fa(
      flatexA('05.02.2026', 'XX0000000003', '-1', 'ORDER Verkauf XX', '5'),
      flatexA('04.02.2026', 'XX0000000003', '1', 'Thesaurierung', '4'),
      flatexA('03.02.2026', 'XX0000000003', '2', 'Fusion', '3'),
      flatexA('02.02.2026', 'XX0000000003', '1.000', 'ORDER Kauf XX', '2', '2,50'),
    );
    expect(result.movements.map((item) => [item.date, item.kind, item.shares, item.cost])).toEqual([
      ['2026-02-02', 'buy', 1000, 2500], ['2026-02-03', 'unknown', 2, null], ['2026-02-04', 'neutral', 1, null],
      ['2026-02-05', 'sell', -1, null],
    ]);
    expect(result.movements[2]!.issue).toContain('senza ordine');
    expect(result).toMatchObject({ from: '2026-02-02', to: '2026-02-05' });
  });

  it('reads point decimals and converts a foreign amount', () => {
    const rows = [
      '03.02.2026;03.02.2026;Delta;XX0000000004;1.5;Stk.;-110.0;USD;80.0;USD;1.1;7;ORDER Kauf',
      '03.02.2026;03.02.2026;Delta;XX0000000004;1;Stk.;-90.0;USD;90.0;USD;1;8;ORDER Kauf',
      '03.02.2026;03.02.2026;Bond;XX0000000005;1000;EUR;-990.0;EUR;99.0;%;;9;ORDER Kauf',
    ];
    const result = parseFlatexTransactions(parseCsv(`${FLATEX_B}\n${rows.join('\n')}\n`));
    expect(result.movements[0]).toMatchObject({ shares: 1.5, currency: 'EUR' });
    expect(result.movements[0]!.cost).toBeCloseTo(100);
    expect(result.movements[1]).toMatchObject({ cost: 90, currency: 'USD' });
    expect(result.skipped).toEqual([{ label: 'Bond', reason: 'quantità non in pezzi (valore nominale)' }]);
  });

  it('stops at a bad number or a wrong sign, with the line number', () => {
    expect(() => fa(flatexA('02.02.2026', 'XX0000000003', 'x', 'ORDER Kauf', '1'))).toThrow('Riga 2');
    expect(() => fa(flatexA('02.02.2026', 'XX0000000003', '-1', 'ORDER Kauf', '1'))).toThrow('segno');
  });

  it('removes account numbers and rejects two depots', () => {
    const one = `${FLATEX_A}\n${flatexA('02.02.2026', 'XX0000000003', '1', 'ORDER Kauf', '1')}\n`;
    const text = sanitize({ format: 'flatex/transactions', table: parseCsv(one) });
    expect(text).not.toMatch(/12345678|9876543/);
    const two = `${one}${flatexA('02.02.2026', 'XX0000000003', '1', 'ORDER Kauf', '2').replace('9876543', '111')}\n`;
    expect(() => sanitize({ format: 'flatex/transactions', table: parseCsv(two) })).toThrow('Depot');
  });

  it('reads holdings', () => {
    const [item] = parseFlatexHoldings(parseCsv(`${HOLDINGS}\nGamma;XX0000000003;ETF;3,5;1.000,00;EUR\n`));
    expect(item).toMatchObject({ isin: 'XX0000000003', category: 'ETF', shares: 3.5, invested: 1000, currency: 'EUR' });
  });
});

describe('crypto unit cost', () => {
  const file = 'Symbol;Name;Shares;Share Cost (EUR);Invested (EUR);Last Update (Buy/Sell);Last Update (Staking)\n'
    + 'SOL;Solana;30;100;3000;2026-05-31;2026-09-15\nXRP;XRP;10;3;30;;\n';
  const cost = (history: { date: string; shares: number; cost: number }[] | undefined, shares = 23, invested = 1300) => {
    const root = mkdtempSync(join(tmpdir(), 'costs-'));
    writeFileSync(join(root, 'Crypto_Portfolio_csv.csv'), file);
    const costs = Object.fromEntries(Object.entries(costBasis(root, [{ symbol: 'SOL-EUR', shares, invested, currency: 'EUR', history } as never])).map(([key, basis]) => [key, basis.unit]));
    rmSync(root, { recursive: true, force: true });
    return costs;
  };

  it('removes the Bitpanda buys and rewards after the dates of the file', () => {
    // At the file dates Bitpanda had 20 units for 1000 EUR, so the rest is 10 units for 2000 EUR.
    expect(cost([
      { date: '2026-08-01', shares: 2, cost: 300 },
      { date: '2026-09-01', shares: 5, cost: 0 },
      { date: '2026-10-01', shares: 1, cost: 0 },
    ])).toEqual({ 'SOL-EUR': 200, 'XRP-EUR': 3 });
  });

  it('keeps the file average without a history or after a later sale', () => {
    expect(cost(undefined)['SOL-EUR']).toBe(100);
    expect(cost([{ date: '2026-08-01', shares: -1, cost: 0 }])['SOL-EUR']).toBe(100);
  });

  it('takes the exact rest of the file when the quantity agrees with the export', () => {
    const root = mkdtempSync(join(tmpdir(), 'costs-'));
    const folder = join(root, 'Portfolio', 'trade-republic', 'transactions');
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(root, 'Crypto_Portfolio_csv.csv'),
      'Symbol;Name;Shares;Share Cost (EUR);Invested (EUR);Last Update (Buy/Sell);Last Update (Staking)\n'
      + 'SOL;Solana;11;100;1100;2026-02-01;\n');
    const row = (id: string, date: string, shares: string, price: string) => trRow({
      transaction_id: id, datetime: `${date}T10:00:00Z`, category: 'DELIVERY', type: 'FREE_RECEIPT', asset_class: 'CRYPTO',
      symbol: 'SOL', shares, price, amount: '', fee: '',
    });
    writeFileSync(join(folder, '2026-01-01_2026-03-01_a.csv'),
      trCsv(row('A', '2026-01-01', '10', '190'), row('B', '2026-01-15', '1', '10'), row('C', '2026-03-01', '2', '50')));
    // 1100 from the file (the small reward is free) plus the later transfer at the file cost.
    expect(load(root).snapshots[0]!.positions[0]!.invested).toBeCloseTo(1300);
    rmSync(root, { recursive: true, force: true });
  });
});

describe('Flatex transfer costs', () => {
  const rows = [
    flatexA('01.02.2026', 'XX0000000009', '40', 'WP-Eingang XX', '1'),
    flatexA('02.02.2026', 'XX0000000009', '-40', 'Storno WP-Eingang XX', '2'),
    flatexA('03.02.2026', 'XX0000000009', '40', 'WP-Eingang XX', '3'),
  ];
  const file = { format: 'flatex/transactions' as const, text: `${FLATEX_A}\n${rows.join('\n')}\n`, name: 'a', end: '2026-02-03', modified: '' };
  const position = (text: string) => snapshotOf('flatex', [file], {}, {}, transferCostsFromText(text))!.positions[0]!;

  it('gives the cost to the transfer and removes the cancelled rows', () => {
    expect(position('ISIN;Shares;Invested (EUR)\nXX0000000009;40;1000.50\n'))
      .toMatchObject({ shares: 40, invested: 1000.5, issue: null });
  });

  it('does nothing if the quantity is different', () => {
    expect(position('ISIN;Shares;Invested (EUR)\nXX0000000009;39;1000\n').invested).toBe(0);
  });
});

describe('Flatex transfer costs on import', () => {
  const rows = [
    flatexA('01.02.2026', 'XX0000000009', '40', 'WP-Eingang XX', '1'),
    flatexA('02.02.2026', 'XX0000000009', '-40', 'Storno WP-Eingang XX', '2'),
  ];
  const snapshot = (list: string[]) => snapshotOf('flatex', [
    { format: 'flatex/transactions', text: `${FLATEX_A}\n${list.join('\n')}\n`, name: 'a', end: '2026-02-03', modified: '' },
  ], {})!;

  it('asks for the cost of a transfer and ignores a cancelled transfer', () => {
    expect(snapshot([rows[0]!]).positions[0]!.issue).toContain('transfer-costs.csv');
    expect(snapshot(rows)).toMatchObject({ positions: [], skipped: [] });
  });
});
