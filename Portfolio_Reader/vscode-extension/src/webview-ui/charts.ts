import type { EvaluatedRow } from '../core/portfolio';
import type { Summary } from '../core/summary';
import type { StockResult } from '../types';
import { readPalette } from './theme';

declare global {
  interface Window {
    Plotly?: {
      react: (
        element: HTMLElement,
        data: unknown[],
        layout?: unknown,
        config?: unknown,
      ) => Promise<unknown>;
      purge: (element: HTMLElement) => void;
      Plots?: { resize: (element: HTMLElement) => unknown };
    };
  }
}

const FONT_FAMILY = 'system-ui, -apple-system, sans-serif';
// The functions below read the active palette at call time, so a theme change applies on the next render.
const font = () => ({ color: readPalette().text, family: FONT_FAMILY, size: 12 });
const tickFont = () => ({ color: readPalette().muted, size: 11 });
const axisTitleFont = () => ({ color: readPalette().muted, size: 12 });
export function hoverLabel(): Record<string, unknown> {
  const palette = readPalette();
  return {
    bgcolor: palette.hoverBg,
    bordercolor: palette.hoverBorder,
    font: { color: palette.text, size: 13, family: FONT_FAMILY },
    align: 'left',
    namelength: -1,
  };
}
const CONFIG = { displayModeBar: false, responsive: true };

export function resizeCharts(container: HTMLElement): void {
  const plots = window.Plotly?.Plots;
  if (!plots) return;
  for (const node of container.querySelectorAll<HTMLElement>('.js-plotly-plot')) {
    void Promise.resolve(plots.resize(node)).catch(() => undefined);
  }
}

export function purgeCharts(element: HTMLElement): void {
  if (element.classList.contains('js-plotly-plot')) window.Plotly?.purge(element);
}

/** Short label for an axis or a legend. The full label stays in the hover text. */
export function shortLabel(label: string, max = 16): string {
  const base = label.replace(/\s*\(.*\)\s*$/, '').trim() || label;
  return base.length <= max ? base : `${base.slice(0, max - 1).trimEnd()}…`;
}

/** Short labels that stay unique. If two short labels are equal, the function returns the full labels. */
export function uniqueShortLabels(labels: readonly string[], max = 16): string[] {
  const short = labels.map((label) => shortLabel(label, max));
  return new Set(short).size === short.length ? short : [...labels];
}

/** Slice text for the donut: percent with one decimal for large slices, empty text for small slices. */
export function donutTexts(values: readonly number[], minShare = 0.04): string[] {
  const total = values.reduce((sum, value) => sum + value, 0);
  return values.map((value) => {
    const share = total > 0 ? value / total : 0;
    return share >= minShare ? `${(share * 100).toFixed(1)}%` : '';
  });
}

function plot(element: HTMLElement, data: unknown[], layout: Record<string, unknown>): void {
  if (!window.Plotly) {
    element.textContent = 'Plotly non disponibile';
    return;
  }
  void window.Plotly.react(element, data, layout, CONFIG);
}

export function baseLayout(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    paper_bgcolor: 'rgba(0,0,0,0)',
    plot_bgcolor: 'rgba(0,0,0,0)',
    font: font(),
    margin: { l: 56, r: 24, t: 36, b: 48, pad: 4 },
    hovermode: 'x unified',
    hoverlabel: hoverLabel(),
    legend: {
      orientation: 'h',
      x: 0,
      xanchor: 'left',
      y: 1.02,
      yanchor: 'bottom',
      font: { size: 11, color: readPalette().text },
      bgcolor: 'rgba(0,0,0,0)',
    },
    ...extra,
  };
}

function spikeStyle(): Record<string, unknown> {
  return {
    showspikes: true,
    spikemode: 'across',
    spikesnap: 'cursor',
    spikethickness: 1,
    spikedash: 'dot',
    spikecolor: readPalette().spike,
  };
}

export function categoryAxis(): Record<string, unknown> {
  return {
    type: 'category',
    tickfont: tickFont(),
    gridcolor: readPalette().grid,
    linecolor: readPalette().grid,
    automargin: true,
    ...spikeStyle(),
  };
}

export function yAxis(title: string, side?: 'right'): Record<string, unknown> {
  return {
    title: { text: title, font: axisTitleFont(), standoff: 10 },
    tickfont: tickFont(),
    gridcolor: readPalette().grid,
    zerolinecolor: readPalette().zero,
    automargin: true,
    ...(side === 'right'
      ? { overlaying: 'y', side: 'right', showgrid: false, zeroline: false }
      : {}),
  };
}

export function donutChart(
  element: HTMLElement,
  labels: readonly string[],
  values: readonly number[],
  colors: ReadonlyMap<string, string>,
): void {
  const palette = readPalette();
  plot(
    element,
    [
      {
        type: 'pie',
        hole: 0.6,
        labels: uniqueShortLabels(labels, 22),
        values,
        customdata: [...labels],
        text: donutTexts(values),
        textinfo: 'text',
        textposition: 'inside',
        insidetextorientation: 'horizontal',
        textfont: { size: 12, color: palette.sliceText },
        sort: true,
        marker: { colors: labels.map((label) => colors.get(label)), line: { color: palette.donutBorder, width: 2 } },
        hovertemplate: '%{customdata}<br>€ %{value:,.2f} (%{percent:.1%})<extra></extra>',
      },
    ],
    baseLayout({
      height: 440,
      hovermode: 'closest',
      legend: {
        orientation: 'h',
        x: 0.5,
        xanchor: 'center',
        y: -0.05,
        yanchor: 'top',
        font: { size: 11, color: palette.text },
        bgcolor: 'rgba(0,0,0,0)',
      },
      margin: { l: 8, r: 8, t: 16, b: 16 },
    }),
  );
}

/** Readable with white slice text in both themes. */
const LABEL_COLORS = [
  '#2980b9', '#1e8e4f', '#8e44ad', '#d35400', '#c0392b', '#138a72',
  '#a86d14', '#5d6d7e', '#b83b73', '#4a5bd0', '#5f7d1c', '#0e7c9b',
];

/** The same set of labels always gives the same color to a label. */
export function labelColors(labels: readonly string[]): Map<string, string> {
  return new Map([...new Set(labels)].sort().map((label, index) => [label, LABEL_COLORS[index % LABEL_COLORS.length]!]));
}

export function gainChart(element: HTMLElement, rows: readonly EvaluatedRow[]): void {
  const palette = readPalette();
  // Plotly draws the first category at the bottom, so ascending order puts the largest gain on top.
  const sorted = rows.filter((row) => row.gain !== null).sort((a, b) => a.gain! - b.gain!);
  plot(
    element,
    [
      {
        type: 'bar',
        orientation: 'h',
        x: sorted.map((row) => row.gain),
        y: sorted.map((row) => row.symbol),
        marker: { color: sorted.map((row) => (row.gain! >= 0 ? palette.green : palette.red)) },
        hovertemplate: '%{y}: € %{x:,.2f}<extra></extra>',
      },
    ],
    baseLayout({
      height: Math.max(260, rows.length * 30 + 80),
      showlegend: false,
      hovermode: 'closest',
      xaxis: yAxis('Guadagno (€)'),
      yaxis: { ...categoryAxis(), showspikes: false },
      margin: { l: 64, r: 16, t: 16, b: 48, pad: 4 },
    }),
  );
}

const NO_CATEGORY = 'Senza categoria';

export function treemapChart(element: HTMLElement, summary: Summary): void {
  const palette = readPalette();
  const rows = summary.valued.filter((row) => (row.value ?? 0) > 0);
  const groups = new Map<string, EvaluatedRow[]>();
  for (const row of rows) {
    const name = row.category.trim() ? row.category : NO_CATEGORY;
    const group = groups.get(name);
    if (group) group.push(row);
    else groups.set(name, [row]);
  }
  const ids: string[] = [];
  const labels: string[] = [];
  const parents: string[] = [];
  const values: number[] = [];
  const colors: number[] = [];
  const unknown = new Set<number>();
  const add = (id: string, label: string, parent: string, value: number, pct: number): void => {
    ids.push(id);
    labels.push(label);
    parents.push(parent);
    values.push(value);
    colors.push(pct);
  };
  // Return of the shown rows only.
  const rate = (list: readonly EvaluatedRow[]): number => {
    const invested = list.reduce((sum, row) => sum + (row.gain === null ? 0 : row.invested ?? 0), 0);
    const gain = list.reduce((sum, row) => sum + (row.gain ?? 0), 0);
    return invested === 0 ? 0 : (gain / invested) * 100;
  };
  // An explicit root gets a label. Plotly draws an implicit root as a dark empty strip.
  add('root', 'Portafoglio', '', 0, rate(rows));
  for (const [name, list] of groups) {
    add(`c:${name}`, name, 'root', 0, rate(list));
    for (const row of list) {
      // A position without cost has no return: it must not show 0%.
      if (row.gainPct === null) unknown.add(ids.length);
      add(`s:${row.symbol}`, row.symbol, `c:${name}`, row.value!, row.gainPct ?? 0);
    }
  }
  const limit = Math.max(1, ...rows.map((row) => Math.abs(row.gainPct ?? 0)));
  plot(
    element,
    [
      {
        type: 'treemap',
        ids,
        labels,
        parents,
        values,
        branchvalues: 'remainder',
        pathbar: { visible: false },
        customdata: colors.map((pct, index) => (unknown.has(index) ? 'n/d' : `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`)),
        texttemplate: '%{label}<br>%{customdata}',
        textfont: { color: palette.sliceText, size: 13 },
        marker: {
          colors,
          colorscale: [[0, '#c0392b'], [0.5, '#6b7685'], [1, '#1e8e4f']],
          cmin: -limit,
          cmax: limit,
          line: { color: palette.donutBorder, width: 1 },
        },
        hovertemplate: '%{label}<br>€ %{value:,.2f} · %{customdata}<extra></extra>',
      },
    ],
    { paper_bgcolor: 'rgba(0,0,0,0)', font: font(), hoverlabel: hoverLabel(), margin: { l: 0, r: 0, t: 0, b: 0 }, height: 420 },
  );
}

export function priceChart(element: HTMLElement, result: StockResult): void {
  const palette = readPalette();
  const dates = result.rows.map((row) => row.date);
  // The moving average can be outside the price range, so it is part of the axis range.
  const shown = result.rows.flatMap((row) => [row.price, row.ma].filter((value): value is number => value !== null));
  const low = Math.min(...shown);
  const high = Math.max(...shown);
  const pad = (high - low) * 0.08 || high * 0.05 || 1;
  plot(
    element,
    [
      {
        type: 'scatter',
        mode: 'lines',
        name: result.symbol,
        x: dates,
        y: result.rows.map((row) => row.price),
        fill: 'tozeroy',
        fillcolor: palette.blueFill,
        line: { color: palette.blue, width: 2 },
        hovertemplate: '%{y:,.2f}<extra>%{fullData.name}</extra>',
      },
      {
        type: 'scatter',
        mode: 'lines',
        name: `MA${result.maPeriod}`,
        x: dates,
        y: result.rows.map((row) => row.ma),
        line: { color: palette.yellow, width: 2 },
        hovertemplate: '%{y:,.2f}<extra>%{fullData.name}</extra>',
      },
    ],
    baseLayout({
      height: 400,
      xaxis: { type: 'date', tickfont: tickFont(), gridcolor: palette.grid, linecolor: palette.grid, automargin: true, ...spikeStyle() },
      // The fill goes down to zero, but the axis shows only the price range.
      yaxis: { ...yAxis(result.currency ? `Prezzo (${result.currency})` : 'Prezzo'), range: [Math.max(0, low - pad), high + pad] },
    }),
  );
}
