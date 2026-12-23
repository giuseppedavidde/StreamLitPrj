import { describe, expect, it } from 'vitest';
import { buildFlow, type Flow } from '../src/webview-ui/flow';
import { EXPENSE_COLUMNS, INCOME_COLUMNS, type MonthlyRow } from '../src/types';

const row = (values: Record<string, number>): MonthlyRow => values as unknown as MonthlyRow;
const flow = (...rows: MonthlyRow[]): Flow => buildFlow(rows, INCOME_COLUMNS, EXPENSE_COLUMNS);

/** Value of the link that starts or ends at the node with this label. */
function amount(data: Flow, label: string): number | undefined {
  const index = data.nodes.findIndex((node) => node.label === label);
  return data.links.find((link) => link.source === index || link.target === index)?.value;
}

function expectBalanced(data: Flow): void {
  const hub = data.nodes.findIndex((node) => node.role === 'hub');
  const sum = (end: 'source' | 'target') =>
    data.links.filter((link) => link[end] === hub).reduce((total, link) => total + link.value, 0);
  expect(sum('target')).toBeCloseTo(sum('source'), 2);
  expect(data.links.every((link) => link.value > 0)).toBe(true);
}

describe('buildFlow', () => {
  it('sends the rest of the income to savings and sums all rows', () => {
    const month = row({ Stipendio: 2000, 'Reddito aggiuntivo': 100, Alimentari: 300, Investimenti: 500 });
    const data = flow(month, month);
    expectBalanced(data);
    expect(amount(data, 'Stipendio')).toBe(4000);
    expect(amount(data, 'Alimentari')).toBe(600);
    expect(amount(data, 'Risparmio')).toBe(2600);
    expect(data.nodes.find((node) => node.label === 'Investimenti')!.role).toBe('investment');
  });

  it('puts a deficit on the income side', () => {
    const data = flow(row({ Stipendio: 1000, Alimentari: 1500 }));
    expectBalanced(data);
    expect(amount(data, 'Dal patrimonio')).toBe(500);
    expect(amount(data, 'Risparmio')).toBeUndefined();
  });

  it('puts a net refund on the income side', () => {
    const data = flow(row({ Stipendio: 1000, Alimentari: 200, Medicinali: -80 }));
    expectBalanced(data);
    expect(amount(data, 'Rimborsi')).toBe(80);
    expect(amount(data, 'Medicinali')).toBeUndefined();
    expect(amount(data, 'Risparmio')).toBe(880);
  });

  it('works with zero income', () => {
    const data = flow(row({ Alimentari: 200 }));
    expectBalanced(data);
    expect(amount(data, 'Dal patrimonio')).toBe(200);
    expect(amount(data, 'Stipendio')).toBeUndefined();
  });

  it('returns no nodes without any amount', () => {
    expect(flow(row({}))).toEqual({ nodes: [], links: [] });
  });
});
