import type { DerivedRow } from '../metrics';
import type { ForecastPoint } from '../types';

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

const TEXT_COLOR = '#e6edf3';
const MUTED_COLOR = '#8b98a9';
const GRID_COLOR = 'rgba(255,255,255,0.07)';
const ZERO_COLOR = 'rgba(255,255,255,0.2)';
const FONT = { color: TEXT_COLOR, family: 'system-ui, -apple-system, sans-serif', size: 12 };
const TICK_FONT = { color: MUTED_COLOR, size: 11 };
const AXIS_TITLE_FONT = { color: MUTED_COLOR, size: 12 };
export const HOVER_LABEL = {
  bgcolor: '#1b222c',
  bordercolor: '#3d4757',
  font: { color: TEXT_COLOR, size: 13, family: FONT.family },
  align: 'left',
  namelength: -1,
};
const CONFIG = { displayModeBar: false, responsive: true };

export function resizeCharts(container: HTMLElement): void {
  const plots = window.Plotly?.Plots;
  if (!plots) return;
  for (const node of container.querySelectorAll<HTMLElement>('.js-plotly-plot')) {
    void Promise.resolve(plots.resize(node)).catch(() => undefined);
  }
}

/** Month step between two x-axis ticks, so that labels do not repeat or crowd. */
export function monthTickStep(count: number): number {
  if (count <= 12) return 1;
  if (count <= 24) return 2;
  if (count <= 48) return 3;
  if (count <= 96) return 6;
  return 12;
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
  const width = element.clientWidth || element.parentElement?.clientWidth || window.innerWidth;
  const finalLayout = document.body.classList.contains('web') ? compactLayout(layout, width) : layout;
  void window.Plotly.react(element, data, finalLayout, CONFIG);
}

/** Layout changes for narrow screens in the web app. */
export function compactLayout(layout: Record<string, unknown>, width: number): Record<string, unknown> {
  if (width >= 520) return layout;
  const margin = (layout.margin ?? {}) as Record<string, number>;
  const compact: Record<string, unknown> = {
    ...layout,
    margin: {
      ...margin,
      l: Math.min(margin.l ?? 40, 40),
      r: Math.min(margin.r ?? 12, 12),
    },
    font: { ...((layout.font as Record<string, unknown> | undefined) ?? {}), size: 10 },
    dragmode: false,
  };
  if (layout.legend && layout.showlegend !== false) {
    compact.legend = {
      ...(layout.legend as Record<string, unknown>),
      orientation: 'h',
      x: 0,
      xanchor: 'left',
      y: -0.2,
      yanchor: 'top',
      font: { size: 10, color: TEXT_COLOR },
    };
  }
  return compact;
}

export function baseLayout(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    paper_bgcolor: 'rgba(0,0,0,0)',
    plot_bgcolor: 'rgba(0,0,0,0)',
    font: FONT,
    margin: { l: 56, r: 24, t: 36, b: 48, pad: 4 },
    hovermode: 'x unified',
    hoverlabel: HOVER_LABEL,
    legend: {
      orientation: 'h',
      x: 0,
      xanchor: 'left',
      y: 1.02,
      yanchor: 'bottom',
      font: { size: 11, color: TEXT_COLOR },
      bgcolor: 'rgba(0,0,0,0)',
    },
    ...extra,
  };
}

function isoDates(rows: readonly { DateStr: string }[]): string[] {
  return rows.map((row) => `${row.DateStr}-01`);
}

function spikeStyle(): Record<string, unknown> {
  return {
    showspikes: true,
    spikemode: 'across',
    spikesnap: 'cursor',
    spikethickness: 1,
    spikedash: 'dot',
    spikecolor: 'rgba(230,237,243,0.25)',
  };
}

export function monthAxis(count: number): Record<string, unknown> {
  return {
    type: 'date',
    tickformat: '%b %Y',
    hoverformat: '%B %Y',
    dtick: `M${monthTickStep(count)}`,
    ticklabelmode: 'instant',
    tickfont: TICK_FONT,
    gridcolor: GRID_COLOR,
    linecolor: GRID_COLOR,
    automargin: true,
    ...spikeStyle(),
  };
}

export function categoryAxis(): Record<string, unknown> {
  return {
    type: 'category',
    tickfont: TICK_FONT,
    gridcolor: GRID_COLOR,
    linecolor: GRID_COLOR,
    automargin: true,
    ...spikeStyle(),
  };
}

export function yAxis(title: string, side?: 'right'): Record<string, unknown> {
  return {
    title: { text: title, font: AXIS_TITLE_FONT, standoff: 10 },
    tickfont: TICK_FONT,
    gridcolor: GRID_COLOR,
    zerolinecolor: ZERO_COLOR,
    automargin: true,
    ...(side === 'right'
      ? { overlaying: 'y', side: 'right', showgrid: false, zeroline: false }
      : {}),
  };
}

export function patrimonioChart(
  element: HTMLElement,
  rows: readonly DerivedRow[],
  forecast: readonly ForecastPoint[],
): void {
  const dates = isoDates(rows);
  const values = rows.map((row) => row.patrimonio);
  const data: unknown[] = [
    {
      type: 'scatter',
      mode: 'lines+markers',
      name: 'Patrimonio',
      x: dates,
      y: values,
      fill: 'tozeroy',
      line: { color: '#3498db', width: 3 },
      fillcolor: 'rgba(52, 152, 219, 0.15)',
      hovertemplate: '%{x|%b %Y}: € %{y:,.2f}<extra></extra>',
    },
  ];
  const shapes: unknown[] = [
    {
      type: 'line',
      xref: 'paper',
      x0: 0,
      x1: 1,
      y0: 0,
      y1: 0,
      line: { color: 'rgba(255,255,255,0.3)', dash: 'dash', width: 1 },
    },
  ];

  let netAbsMax = 0;
  if (forecast.length > 0 && rows.length > 0) {
    const last = values[values.length - 1] ?? 0;
    let cumulative = last;
    let lower = last;
    let upper = last;
    const fDates: string[] = [];
    const fPat: number[] = [];
    const fNet: number[] = [];
    const fUpper: number[] = [];
    const fLower: number[] = [];
    for (const point of forecast) {
      cumulative += point.net;
      lower += point.lower;
      upper += point.upper;
      fDates.push(point.date);
      fPat.push(cumulative);
      fNet.push(point.net);
      fUpper.push(upper);
      fLower.push(lower);
    }
    netAbsMax = Math.max(...fNet.map((value) => Math.abs(value)), 1);
    data.push(
      {
        type: 'scatter',
        mode: 'lines',
        name: 'Intervallo 80%',
        x: [...fDates, ...[...fDates].reverse()],
        y: [...fUpper, ...[...fLower].reverse()],
        fill: 'toself',
        fillcolor: 'rgba(52, 152, 219, 0.12)',
        line: { color: 'rgba(0,0,0,0)' },
        hoverinfo: 'skip',
      },
      {
        type: 'scatter',
        mode: 'lines',
        name: 'Proiezione Patrimonio',
        x: fDates,
        y: fPat,
        line: { color: '#3498db', width: 2, dash: 'dash' },
        hovertemplate: '%{x|%b %Y}: € %{y:,.2f}<extra></extra>',
      },
      {
        type: 'bar',
        name: 'Netto mensile (futuro)',
        x: fDates,
        y: fNet,
        yaxis: 'y2',
        marker: {
          color: fNet.map((value) => (value >= 0 ? '#2ecc71' : '#e74c3c')),
          line: { width: 0 },
        },
        opacity: 0.25,
        hovertemplate: '%{x|%b %Y}: € %{y:,.2f}<extra></extra>',
      },
    );
    shapes.push({
      type: 'rect',
      xref: 'x',
      yref: 'paper',
      x0: fDates[0],
      x1: fDates[fDates.length - 1],
      y0: 0,
      y1: 1,
      fillcolor: 'rgba(241, 196, 15, 0.06)',
      line: { width: 0 },
      layer: 'below',
    });
  }

  plot(element, data, baseLayout({
    xaxis: monthAxis(rows.length + forecast.length),
    yaxis: yAxis('Patrimonio (€)'),
    ...(netAbsMax > 0
      ? { yaxis2: { ...yAxis('Netto mensile (€)', 'right'), range: [-netAbsMax * 1.1, netAbsMax * 3] } }
      : {}),
    margin: { l: 64, r: 72, t: 40, b: 48, pad: 4 },
    shapes,
    height: 400,
  }));
}

export function sparkline(element: HTMLElement, values: readonly number[], color: string): void {
  plot(
    element,
    [
      {
        type: 'scatter',
        mode: 'lines',
        y: values,
        line: { color, width: 2 },
        fill: 'tozeroy',
        fillcolor: `${color}22`,
        hoverinfo: 'skip',
      },
    ],
    {
      height: 58,
      margin: { l: 0, r: 0, t: 0, b: 0 },
      paper_bgcolor: 'rgba(0,0,0,0)',
      plot_bgcolor: 'rgba(0,0,0,0)',
      xaxis: { visible: false },
      yaxis: { visible: false },
      showlegend: false,
    },
  );
}

export function investedCharts(element: HTMLElement, rows: readonly DerivedRow[]): void {
  const dates = isoDates(rows);
  const data: unknown[] = [
    {
      type: 'scatter',
      mode: 'lines+markers',
      name: 'Investimenti Cumulativo',
      x: dates,
      y: rows.map((row) => row.investimentiCumulativo),
      fill: 'tozeroy',
      line: { color: '#9b59b6', width: 3 },
      fillcolor: 'rgba(155, 89, 182, 0.15)',
      hovertemplate: '%{x|%b %Y}: € %{y:,.2f}<extra></extra>',
    },
    {
      type: 'bar',
      name: 'Investimenti Mensili',
      x: dates,
      y: rows.map((row) => row['Investimenti']),
      marker: {
        color: rows.map((row) => (row['Investimenti'] >= 0 ? '#2ecc71' : '#e74c3c')),
      },
      hovertemplate: '%{x|%b %Y}: € %{y:,.2f}<extra></extra>',
    },
  ];
  plot(element, data, baseLayout({
    xaxis: monthAxis(rows.length),
    yaxis: yAxis('€ Euro'),
    height: 300,
  }));
}

export function cashflowChart(
  element: HTMLElement,
  rows: readonly DerivedRow[],
  selectedDate: string,
): void {
  const dates = isoDates(rows);
  const income = rows.map((row) => row.totaleEntrate);
  const expense = rows.map((row) => row.totaleUscite);
  const avgIncome = income.length ? income.reduce((a, b) => a + b, 0) / income.length : 0;
  const avgExpense = expense.length ? expense.reduce((a, b) => a + b, 0) / expense.length : 0;
  plot(
    element,
    [
      {
        type: 'scatter',
        mode: 'lines',
        name: 'Entrate',
        x: dates,
        y: income,
        fill: 'tozeroy',
        line: { color: '#2ecc71', width: 3 },
        fillcolor: 'rgba(46, 204, 113, 0.1)',
      },
      {
        type: 'scatter',
        mode: 'lines',
        name: 'Uscite',
        x: dates,
        y: expense,
        fill: 'tozeroy',
        line: { color: '#e74c3c', width: 3 },
        fillcolor: 'rgba(231, 76, 60, 0.1)',
      },
    ],
    baseLayout({
      xaxis: monthAxis(rows.length),
      yaxis: yAxis('€ Euro'),
      height: 350,
      shapes: [
        {
          type: 'line',
          xref: 'paper',
          x0: 0,
          x1: 1,
          y0: avgIncome,
          y1: avgIncome,
          line: { color: '#2ecc71', dash: 'dot', width: 1 },
        },
        {
          type: 'line',
          xref: 'paper',
          x0: 0,
          x1: 1,
          y0: avgExpense,
          y1: avgExpense,
          line: { color: '#e74c3c', dash: 'dot', width: 1 },
        },
        {
          type: 'line',
          xref: 'x',
          yref: 'paper',
          x0: `${selectedDate}-01`,
          x1: `${selectedDate}-01`,
          y0: 0,
          y1: 1,
          line: { color: 'rgba(241,196,15,0.45)', dash: 'dash', width: 1 },
        },
      ],
      annotations: [
        {
          xref: 'paper',
          yref: 'y',
          x: 0,
          xanchor: 'left',
          y: avgIncome,
          text: `Media Entrate: €${avgIncome.toFixed(0)}`,
          showarrow: false,
          font: { size: 10, color: '#2ecc71' },
          yshift: 8,
        },
        {
          xref: 'paper',
          yref: 'y',
          x: 0,
          xanchor: 'left',
          y: avgExpense,
          text: `Media Uscite: €${avgExpense.toFixed(0)}`,
          showarrow: false,
          font: { size: 10, color: '#e74c3c' },
          yshift: -8,
        },
      ],
    }),
  );
}

export function waterfallChart(
  element: HTMLElement,
  labels: readonly string[],
  values: readonly number[],
  measures: readonly string[],
): void {
  const shortLabels = uniqueShortLabels(labels);
  plot(
    element,
    [
      {
        type: 'waterfall',
        x: shortLabels,
        customdata: [...labels],
        y: values,
        measure: measures,
        textposition: 'outside',
        cliponaxis: false,
        textfont: { size: 11, color: TEXT_COLOR },
        connector: { line: { color: 'rgba(255,255,255,0.3)' } },
        increasing: { marker: { color: '#2ecc71' } },
        decreasing: { marker: { color: '#e74c3c' } },
        totals: { marker: { color: '#3498db' } },
        hovertemplate: '%{customdata}: € %{y:,.2f}<extra></extra>',
      },
    ],
    baseLayout({
      xaxis: categoryAxis(),
      yaxis: yAxis('€ Euro'),
      height: 400,
      showlegend: false,
      hovermode: 'closest',
      margin: { l: 64, r: 24, t: 32, b: 72, pad: 4 },
    }),
  );
}

export function benchmarkChart(
  element: HTMLElement,
  categories: readonly string[],
  actual: readonly number[],
  target: readonly number[],
  delta = false,
): void {
  const shortCategories = uniqueShortLabels(categories);
  const fullCategories = [...categories];
  if (delta) {
    const values = categories.map((_, index) => (actual[index] ?? 0) - (target[index] ?? 0));
    plot(
      element,
      [
        {
          type: 'bar',
          x: shortCategories,
          customdata: fullCategories,
          y: values,
          marker: { color: values.map((value) => (value > 0 ? '#e74c3c' : '#2ecc71')) },
          hovertemplate: '%{customdata}: € %{y:,.2f}<extra></extra>',
        },
      ],
      baseLayout({
        xaxis: categoryAxis(),
        yaxis: yAxis('Delta €'),
        height: 350,
        showlegend: false,
        hovermode: 'closest',
        margin: { l: 64, r: 24, t: 32, b: 72, pad: 4 },
        shapes: [
          {
            type: 'line',
            xref: 'paper',
            x0: 0,
            x1: 1,
            y0: 0,
            y1: 0,
            line: { color: 'rgba(255,255,255,0.3)', dash: 'dash' },
          },
        ],
      }),
    );
    return;
  }
  plot(
    element,
    [
      {
        type: 'bar',
        name: 'Effettivo',
        x: shortCategories,
        customdata: fullCategories,
        y: actual,
        marker: { color: '#3498db' },
        hovertemplate: 'Effettivo: € %{y:,.2f}<extra></extra>',
      },
      {
        type: 'bar',
        name: 'Target',
        x: shortCategories,
        customdata: fullCategories,
        y: target,
        marker: { color: '#95a5a6', opacity: 0.7 },
        hovertemplate: 'Target: € %{y:,.2f}<extra></extra>',
      },
    ],
    baseLayout({
      barmode: 'group',
      xaxis: categoryAxis(),
      yaxis: yAxis('€ Euro'),
      height: 350,
      margin: { l: 64, r: 24, t: 40, b: 72, pad: 4 },
    }),
  );
}

export function donutChart(
  element: HTMLElement,
  labels: readonly string[],
  values: readonly number[],
): void {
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
        textfont: { size: 12, color: '#ffffff' },
        sort: true,
        marker: { line: { color: '#161b22', width: 2 } },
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
        font: { size: 11, color: TEXT_COLOR },
        bgcolor: 'rgba(0,0,0,0)',
      },
      margin: { l: 8, r: 8, t: 16, b: 16 },
    }),
  );
}

export function savingsRateChart(
  element: HTMLElement,
  dates: readonly string[],
  values: readonly number[],
): void {
  plot(
    element,
    [
      {
        type: 'scatter',
        mode: 'lines+markers',
        name: 'Risparmio %',
        x: dates,
        y: values,
        line: { color: '#f1c40f', width: 3 },
        hovertemplate: '%{y:.1f}%<extra></extra>',
      },
    ],
    baseLayout({
      xaxis: monthAxis(dates.length),
      yaxis: yAxis('%'),
      height: 300,
      shapes: [
        {
          type: 'line',
          xref: 'paper',
          x0: 0,
          x1: 1,
          y0: 0,
          y1: 0,
          line: { color: 'rgba(255,255,255,0.3)', dash: 'dash' },
        },
        {
          type: 'line',
          xref: 'paper',
          x0: 0,
          x1: 1,
          y0: 20,
          y1: 20,
          line: { color: 'rgba(46, 204, 113, 0.5)', dash: 'dash' },
        },
      ],
    }),
  );
}

export function netChart(
  element: HTMLElement,
  dates: readonly string[],
  net: readonly number[],
  movingAverage: readonly number[],
): void {
  plot(
    element,
    [
      {
        type: 'bar',
        name: 'Netto mensile',
        x: dates,
        y: net,
        marker: { color: net.map((value) => (value >= 0 ? '#2ecc71' : '#e74c3c')) },
        hovertemplate: '%{x|%b %Y}: € %{y:,.2f}<extra></extra>',
      },
      {
        type: 'scatter',
        mode: 'lines',
        name: 'Media mobile 6 mesi',
        x: dates,
        y: movingAverage,
        line: { color: '#f1c40f', width: 3 },
        hovertemplate: '%{x|%b %Y}: € %{y:,.2f}<extra></extra>',
      },
    ],
    baseLayout({
      xaxis: monthAxis(dates.length),
      yaxis: yAxis('€ Euro'),
      height: 350,
      shapes: [
        {
          type: 'line',
          xref: 'paper',
          x0: 0,
          x1: 1,
          y0: 0,
          y1: 0,
          line: { color: 'rgba(255,255,255,0.3)', dash: 'dash' },
        },
      ],
    }),
  );
}

export function heatmapChart(
  element: HTMLElement,
  years: readonly string[],
  matrix: readonly (number | null)[][],
): void {
  plot(
    element,
    [
      {
        type: 'heatmap',
        x: ['Gen', 'Feb', 'Mar', 'Apr', 'Mag', 'Giu', 'Lug', 'Ago', 'Set', 'Ott', 'Nov', 'Dic'],
        y: years,
        z: matrix,
        colorscale: 'RdYlGn',
        reversescale: true,
        hovertemplate: '%{y} %{x}: € %{z:,.0f}<extra></extra>',
        colorbar: { title: { text: '€', font: AXIS_TITLE_FONT }, thickness: 12, tickfont: TICK_FONT },
      },
    ],
    baseLayout({
      height: 400,
      hovermode: 'closest',
      xaxis: { ...categoryAxis(), showspikes: false },
      yaxis: { ...categoryAxis(), showspikes: false },
      margin: { l: 56, r: 24, t: 24, b: 40, pad: 4 },
    }),
  );
}

export function trendCategoriesChart(
  element: HTMLElement,
  dates: readonly string[],
  series: readonly { name: string; values: readonly number[] }[],
): void {
  plot(
    element,
    series.map((entry) => ({
      type: 'scatter',
      mode: 'lines',
      name: entry.name,
      x: dates,
      y: entry.values,
      stackgroup: 'one',
      line: { width: 0.6 },
      hovertemplate: '%{x|%b %Y}: € %{y:,.2f}<extra>%{fullData.name}</extra>',
    })),
    baseLayout({
      xaxis: monthAxis(dates.length),
      yaxis: yAxis('€ Euro'),
      height: 350,
    }),
  );
}

export function yoyChart(
  element: HTMLElement,
  labels: readonly string[],
  income: readonly number[],
  expense: readonly number[],
  net: readonly number[],
): void {
  plot(
    element,
    [
      {
        type: 'bar',
        name: 'Entrate',
        x: labels,
        y: income,
        marker: { color: '#2ecc71' },
        hovertemplate: '€ %{y:,.2f}<extra></extra>',
      },
      {
        type: 'bar',
        name: 'Uscite',
        x: labels,
        y: expense,
        marker: { color: '#e74c3c' },
        hovertemplate: '€ %{y:,.2f}<extra></extra>',
      },
      {
        type: 'scatter',
        mode: 'lines+markers',
        name: 'Netto',
        x: labels,
        y: net,
        line: { color: '#f1c40f', width: 3 },
        hovertemplate: '€ %{y:,.2f}<extra></extra>',
      },
    ],
    baseLayout({
      barmode: 'group',
      xaxis: categoryAxis(),
      yaxis: yAxis('€ Euro'),
      height: 350,
    }),
  );
}

export function gaugeChart(element: HTMLElement, value: number): void {
  plot(
    element,
    [
      {
        type: 'indicator',
        mode: 'gauge+number+delta',
        value,
        title: { text: 'Risparmio Mensile %', font: { size: 13, color: TEXT_COLOR } },
        number: { suffix: '%', valueformat: '.1f', font: { size: 34, color: TEXT_COLOR } },
        delta: {
          reference: 20,
          valueformat: '.1f',
          increasing: { color: '#2ecc71' },
          decreasing: { color: '#e74c3c' },
        },
        gauge: {
          axis: {
            range: [-100, 100],
            tickvals: [-100, -50, 0, 20, 50, 100],
            tickwidth: 1,
            tickcolor: MUTED_COLOR,
            tickfont: { size: 11, color: MUTED_COLOR },
          },
          bar: { color: value > 0 ? '#2ecc71' : '#e74c3c' },
          bgcolor: 'rgba(0,0,0,0)',
          borderwidth: 2,
          bordercolor: '#2b333f',
          steps: [
            { range: [-100, 0], color: '#550000' },
            { range: [0, 20], color: '#555500' },
            { range: [20, 100], color: '#005500' },
          ],
        },
      },
    ],
    {
      paper_bgcolor: 'rgba(0,0,0,0)',
      font: FONT,
      margin: { l: 40, r: 40, t: 56, b: 16 },
      height: 300,
    },
  );
}
