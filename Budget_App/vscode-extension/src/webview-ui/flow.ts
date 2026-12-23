/** Data for the money-flow (Sankey) chart. Pure: no DOM. */
import { num, round2 } from '../metrics';
import type { MonthlyRow } from '../types';

export interface FlowNode {
  label: string;
  role: 'income' | 'hub' | 'expense' | 'investment' | 'savings';
}

export interface FlowLink {
  source: number;
  target: number;
  value: number;
}

export interface Flow {
  nodes: FlowNode[];
  links: FlowLink[];
}

/**
 * Sankey links cannot be negative. A category with a net refund becomes part of the income
 * source `Rimborsi`. A deficit comes from the source `Dal patrimonio`.
 * The money goes from the sources through one hub node to the categories and to the savings.
 */
export function buildFlow(
  rows: readonly MonthlyRow[],
  incomeColumns: readonly string[],
  expenseColumns: readonly string[],
): Flow {
  const total = (column: string): number => round2(rows.reduce((sum, row) => sum + num(row, column), 0));
  const sources: { label: string; value: number }[] = [];
  const targets: { label: string; value: number; role: FlowNode['role'] }[] = [];
  let refunds = 0;

  for (const column of incomeColumns) {
    const value = total(column);
    if (value > 0) sources.push({ label: column, value });
    else if (value < 0) targets.push({ label: column, value: -value, role: 'expense' });
  }
  for (const column of expenseColumns) {
    const value = total(column);
    if (value > 0) {
      targets.push({ label: column, value, role: column === 'Investimenti' ? 'investment' : 'expense' });
    } else if (value < 0) {
      refunds -= value;
    }
  }
  if (refunds > 0) sources.push({ label: 'Rimborsi', value: round2(refunds) });

  const balance = round2(
    sources.reduce((sum, entry) => sum + entry.value, 0) - targets.reduce((sum, entry) => sum + entry.value, 0),
  );
  if (balance < 0) sources.push({ label: 'Dal patrimonio', value: -balance });
  else if (balance > 0) targets.push({ label: 'Risparmio', value: balance, role: 'savings' });

  if (sources.length === 0) return { nodes: [], links: [] };

  const hub = sources.length;
  return {
    nodes: [
      ...sources.map((entry): FlowNode => ({ label: entry.label, role: 'income' })),
      { label: 'Disponibile', role: 'hub' },
      ...targets.map((entry): FlowNode => ({ label: entry.label, role: entry.role })),
    ],
    links: [
      ...sources.map((entry, index) => ({ source: index, target: hub, value: entry.value })),
      ...targets.map((entry, index) => ({ source: hub, target: hub + 1 + index, value: entry.value })),
    ],
  };
}
