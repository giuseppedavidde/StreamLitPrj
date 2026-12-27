/** Port of the Bitpanda import: `collect_data_utils.py` and `portfolio_utils.py`. */
import { parseCsv } from './csv';
import type { Holding } from './holdings';

export interface BitpandaRow { id: string; date: string; type: string; fiat: number; amount: number; asset: string }
export interface Aggregated { asset: string; amount: number; fiat: number; median: number; lastTrade: string }
export interface Position { shares: number | null; cost: number | null; invested: number | null }
export interface ImportChange {
  symbol: string;
  before: Position | null;
  after: { shares: number; cost: number; invested: number };
  lastTrade: string;
  preselected: boolean;
  note: string | null;
}

const BTC_DEPOSIT_PRICE = 34279.00569;
const DOGE_PRICE = 0.08632094;
const XRP_START_ID = 'T80949796-c9a0-46d1-9e07-09d63d79b6e4';
const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

export function parseBitpanda(text: string): BitpandaRow[] {
  const rest = text.replace(/^\uFEFF/, '').split(/\r?\n/).slice(6).join('\n');
  const wrong = 'Il file non è un export delle transazioni Bitpanda (intestazione non riconosciuta).';
  if (!rest.trim()) throw new Error(wrong);
  const table = parseCsv(rest, ',');
  if (table.columns[0] !== 'Transaction ID' || table.columns[7] !== 'Asset') throw new Error(wrong);
  const number = (value: string): number => (NUMBER.test(value.trim()) ? Number(value) : NaN);
  return table.rows.map((row) => ({
    id: row[0] ?? '',
    date: (row[1] ?? '').slice(0, 10),
    type: row[2] ?? '',
    fiat: number(row[4] ?? ''),
    amount: number(row[6] ?? ''),
    asset: row[7] ?? '',
  }));
}

export function filterRows(rows: readonly BitpandaRow[]): BitpandaRow[] {
  return rows
    .filter((row) => row.type !== 'stake' && row.type !== 'transfer')
    .filter((row) => !['ETH', 'EUR', 'BNB'].includes(row.asset))
    .filter((row) => !(row.asset === 'SOL' && row.type !== 'buy'))
    .filter((row) => row.asset !== 'XRP' || row.id >= XRP_START_ID)
    // A sale makes the asset amount negative. Its EUR amount stays positive, as in Python.
    .map((row) => (row.type === 'sell' ? { ...row, amount: -row.amount } : row));
}

export function aggregate(rows: readonly BitpandaRow[]): Aggregated[] {
  const sum = (values: number[]): number => values.reduce((total, value) => (Number.isNaN(value) ? total : total + value), 0);
  const isDeposit = (row: BitpandaRow): boolean => row.asset === 'BTC' && row.type === 'deposit';
  const btcDeposit = sum(rows.filter(isDeposit).map((row) => row.amount));
  const groups = new Map<string, BitpandaRow[]>();
  for (const row of rows) {
    if (!row.asset || isDeposit(row)) continue;
    groups.set(row.asset, [...(groups.get(row.asset) ?? []), row]);
  }
  const lastTrade = (list: BitpandaRow[]): string =>
    list.filter((row) => row.type === 'buy' || row.type === 'sell').map((row) => row.date).sort().at(-1) ?? '';
  const out = [...groups.keys()].sort().map((asset) => {
    const list = groups.get(asset)!;
    const amount = sum(list.map((row) => row.amount));
    const fiat = sum(list.map((row) => row.fiat));
    return { asset, amount, fiat, median: fiat / amount, lastTrade: lastTrade(list) };
  });
  const doge = out.find((item) => item.asset === 'DOGE');
  if (doge) {
    doge.fiat = doge.amount * DOGE_PRICE;
    doge.median = DOGE_PRICE;
  }
  const btc = out.find((item) => item.asset === 'BTC');
  if (btc) {
    btc.amount += btcDeposit;
    btc.fiat += btcDeposit * BTC_DEPOSIT_PRICE;
    btc.median = btc.fiat / btc.amount;
  } else {
    out.push({ asset: 'BTC', amount: btcDeposit, fiat: btcDeposit * BTC_DEPOSIT_PRICE, median: BTC_DEPOSIT_PRICE, lastTrade: '' });
  }
  return out;
}

export function planImport(holdings: readonly Holding[], aggregated: readonly Aggregated[]): ImportChange[] {
  const changes: ImportChange[] = [];
  for (const item of aggregated) {
    const holding = holdings.find((candidate) => candidate.symbol === item.asset);
    if (!holding && item.amount === 0) continue;
    const fewer = holding?.shares != null && item.amount < holding.shares - 1e-9;
    changes.push({
      symbol: item.asset,
      before: holding ? { shares: holding.shares, cost: holding.cost, invested: holding.invested } : null,
      after: { shares: item.amount, cost: Number.isFinite(item.median) ? item.median : 0, invested: item.fiat },
      lastTrade: item.lastTrade,
      preselected: !fewer && item.amount >= 0,
      note: fewer ? 'Il file ha meno quantità: possono mancare le ricompense di staking.' : null,
    });
  }
  return changes;
}

export function importWarnings(rows: readonly BitpandaRow[]): string[] {
  return rows.some((row) => row.type === 'sell' || row.type === 'withdrawal')
    ? ['Il file contiene vendite o prelievi. Le regole di importazione sommano il loro importo in EUR o la loro quantità: controlla i totali.']
    : [];
}
