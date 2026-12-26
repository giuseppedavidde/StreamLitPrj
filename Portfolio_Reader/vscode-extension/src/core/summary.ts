/** Totals of the valued positions. Pure functions for the webview and the host. */
import type { EvaluatedOption } from './options';
import type { EvaluatedRow } from './portfolio';

export interface CategorySummary { name: string; invested: number; value: number; rows: EvaluatedRow[] }
export interface Summary {
  valued: EvaluatedRow[];
  /** Number of stock rows. */
  count: number;
  /** Options that are not expired. They are in the totals, not in the categories. */
  options: EvaluatedOption[];
  /** Sum of the absolute costs: the base of the total return. */
  gross: number;
  excluded: string[];
  /** Valued rows without a known cost: in the value, not in the gain. */
  noCost: string[];
  invested: number;
  value: number;
  gain: number;
  gainPct: number;
  categories: CategorySummary[];
  best: EvaluatedRow | null;
  worst: EvaluatedRow | null;
}

export function summarize(rows: readonly EvaluatedRow[], options: readonly EvaluatedOption[] = []): Summary {
  const valued = rows.filter((row) => row.value !== null);
  const excluded = rows.filter((row) => row.value === null).map((row) => row.symbol);
  const costed = valued.filter((row) => row.gain !== null);
  const noCost = valued.filter((row) => row.gain === null).map((row) => row.symbol);
  const sum = (list: readonly EvaluatedRow[], key: 'invested' | 'value' | 'gain'): number =>
    list.reduce((total, row) => total + (row[key] ?? 0), 0);
  const active = options.filter((option) => !option.expired);
  excluded.push(...active.filter((option) => option.value === null).map((option) => option.label));
  noCost.push(...active.filter((option) => option.value !== null && option.gain === null).map((option) => option.label));
  const amounts = [...costed, ...active.filter((option) => option.gain !== null)];
  const invested = amounts.reduce((total, item) => total + (item.invested ?? 0), 0);
  const gain = amounts.reduce((total, item) => total + (item.gain ?? 0), 0);
  const gross = amounts.reduce((total, item) => total + Math.abs(item.invested ?? 0), 0);

  const groups = new Map<string, EvaluatedRow[]>();
  for (const row of valued) {
    // Same as pandas groupby: a blank category has no group.
    if (!row.category.trim()) continue;
    const group = groups.get(row.category);
    if (group) group.push(row);
    else groups.set(row.category, [row]);
  }
  const categories = [...groups.keys()].sort().map((name) => {
    const list = groups.get(name)!;
    return { name, invested: sum(list, 'invested'), value: sum(list, 'value'), rows: list };
  });

  const ranked = valued
    .filter((row) => row.shares !== 0 && row.gainPct !== null)
    .sort((a, b) => b.gainPct! - a.gainPct!);

  return {
    valued,
    count: rows.length,
    options: active,
    gross,
    excluded,
    noCost,
    invested,
    value: sum(valued, 'value') + active.reduce((total, option) => total + (option.value ?? 0), 0),
    gain,
    // A premium lowers the net capital, so the net capital is not a safe divisor.
    gainPct: gross === 0 ? 0 : (gain / gross) * 100,
    categories,
    best: ranked[0] ?? null,
    worst: ranked[ranked.length - 1] ?? null,
  };
}

const quote = (cell: string): string => (/[,"\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell);

export function analysisCsv(rows: readonly EvaluatedRow[]): string {
  const header = [
    'Symbol', 'BEGINNING: Invested Capital (EUR)', 'TODAY: Invested Capital (EUR)', 'Shares',
    'Share Value (USD)', 'Share Value (EUR)', 'Share Cost (USD)', 'Share Cost (EUR)', 'Gain (EUR)', 'Gain %',
  ];
  const lines = rows.map((row) => [
    row.symbol, row.invested, row.value, row.shares, row.priceUsd, row.priceEur,
    row.costUsd, row.costEur, row.gain, row.gainPct,
  ].map((cell) => quote(cell === null ? '' : String(cell))).join(','));
  return [header.join(','), ...lines].join('\n') + '\n';
}

export function optionsCsv(options: readonly EvaluatedOption[]): string {
  const header = [
    'Contract', 'Underlying', 'Type', 'Strike', 'Expiry', 'Days to expiry', 'Contracts (negative = short)', 'Multiplier',
    'Currency', 'Price', 'Price date', 'Cost (EUR)', 'Value (EUR)', 'Gain (EUR)', 'Gain %', 'Status',
  ];
  const lines = options.map((option) => [
    option.symbol, option.underlying, option.right === 'C' ? 'Call' : 'Put', option.strike, option.expiry,
    option.daysToExpiry, option.contracts, option.multiplier, option.currency, option.price, option.priceDate,
    option.invested, option.value, option.gain, option.gainPct, option.expired ? 'expired, not in totals' : 'open',
  ].map((cell) => quote(cell === null ? '' : String(cell))).join(','));
  return [header.join(','), ...lines].join('\n') + '\n';
}
