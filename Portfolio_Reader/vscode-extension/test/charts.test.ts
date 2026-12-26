import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EvaluatedRow } from '../src/core/portfolio';
import { summarize } from '../src/core/summary';
import { donutChart, gainChart, labelColors, treemapChart } from '../src/webview-ui/charts';
import { DARK } from '../src/webview-ui/theme';

function stubPlotly(): () => Record<string, unknown>[] {
  const react = vi.fn(async () => undefined);
  vi.stubGlobal('document', { body: { classList: { contains: () => false } } });
  vi.stubGlobal('window', { Plotly: { react }, innerWidth: 1000 });
  return () => (react.mock.calls as unknown[][]).map((call) => (call[1] as Record<string, unknown>[])[0]!);
}
const element = {} as HTMLElement;
const row = (symbol: string, category: string, value: number, gain: number): EvaluatedRow => ({
  symbol, category, value, gain, invested: value - gain, shares: 1, gainPct: (gain / (value - gain)) * 100,
  priceUsd: null, priceEur: null, costUsd: null, costEur: null,
});

afterEach(() => vi.unstubAllGlobals());

describe('charts', () => {
  it('builds the treemap ids and values', () => {
    const traces = stubPlotly();
    treemapChart(element, summarize([row('A', 'ETF', 110, 10), row('B', '', 50, -5), row('Z', 'ETF', 0, -1)]));
    expect(traces()[0]).toMatchObject({
      type: 'treemap',
      ids: ['root', 'c:ETF', 's:A', 'c:Senza categoria', 's:B'],
      parents: ['', 'root', 'c:ETF', 'root', 'c:Senza categoria'],
      values: [0, 0, 110, 0, 50],
      branchvalues: 'remainder',
    });
  });

  it('leaves a negative value out of the treemap', () => {
    const traces = stubPlotly();
    treemapChart(element, summarize([row('A', 'ETF', 110, 10), row('SHORT', 'Stock', -50, -5)]));
    expect(traces()[0]).toMatchObject({ ids: ['root', 'c:ETF', 's:A'] });
  });

  it('sorts the gain bars and colors them by sign', () => {
    const traces = stubPlotly();
    gainChart(element, [row('A', 'ETF', 110, 10), row('B', 'ETF', 50, -5)]);
    expect(traces()[0]).toMatchObject({ y: ['B', 'A'], marker: { color: [DARK.red, DARK.green] } });
  });

  it('gives equal colors to equal labels in two donuts', () => {
    const traces = stubPlotly();
    const colors = labelColors(['Stock', 'ETF']);
    donutChart(element, ['Stock', 'ETF'], [1, 2], colors);
    donutChart(element, ['ETF', 'Stock'], [3, 4], colors);
    const [first, second] = traces().map((trace) => (trace.marker as { colors: string[] }).colors);
    expect(first).toEqual([...second!].reverse());
    expect(new Set(first).size).toBe(2);
  });
});
