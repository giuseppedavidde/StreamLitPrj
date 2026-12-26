/** Totals of the valued positions. Pure functions for the webview and the host. */
import type { EvaluatedRow } from './portfolio';

export interface CategorySummary { name: string; invested: number; value: number; rows: EvaluatedRow[] }
export interface Summary {
  valued: EvaluatedRow[];
  excluded: string[];
  invested: number;
  value: number;
  gain: number;
  gainPct: number;
  categories: CategorySummary[];
  best: EvaluatedRow | null;
  worst: EvaluatedRow | null;
}

export function summarize(rows: readonly EvaluatedRow[]): Summary {
  const valued = rows.filter((row) => row.gain !== null);
  const excluded = rows.filter((row) => row.gain === null).map((row) => row.symbol);
  const sum = (list: readonly EvaluatedRow[], key: 'invested' | 'value' | 'gain'): number =>
    list.reduce((total, row) => total + (row[key] ?? 0), 0);
  const invested = sum(valued, 'invested');
  const gain = sum(valued, 'gain');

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
    .filter((row) => row.shares > 0 && row.gainPct !== null)
    .sort((a, b) => b.gainPct! - a.gainPct!);

  return {
    valued,
    excluded,
    invested,
    value: sum(valued, 'value'),
    gain,
    gainPct: invested === 0 ? 0 : (gain / invested) * 100,
    categories,
    best: ranked[0] ?? null,
    worst: ranked[ranked.length - 1] ?? null,
  };
}

export function analysisCsv(rows: readonly EvaluatedRow[]): string {
  const header = [
    'Symbol', 'BEGINNING: Invested Capital (EUR)', 'TODAY: Invested Capital (EUR)', 'Shares',
    'Share Value (USD)', 'Share Value (EUR)', 'Share Cost (USD)', 'Share Cost (EUR)', 'Gain (EUR)', 'Gain %',
  ];
  const quote = (cell: string): string => (/[,"\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell);
  const lines = rows.map((row) => [
    row.symbol, row.invested, row.value, row.shares, row.priceUsd, row.priceEur,
    row.costUsd, row.costEur, row.gain, row.gainPct,
  ].map((cell) => quote(cell === null ? '' : String(cell))).join(','));
  return [header.join(','), ...lines].join('\n') + '\n';
}
