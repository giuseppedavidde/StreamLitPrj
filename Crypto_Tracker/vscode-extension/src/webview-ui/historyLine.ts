/** Value of the present quantities over time. */
import type { HistoryPoint } from '../core/history';
import type { AppState } from '../types';
import { el } from './dom';
import { day, eur } from './format';

const WIDTH = 800;
const HEIGHT = 200;
const RANGES: [string, number | null][] = [['1 anno', 1], ['5 anni', 5], ['Tutto', null]];

export function sample(points: readonly HistoryPoint[], limit = 600): HistoryPoint[] {
  if (points.length <= limit) return [...points];
  return Array.from({ length: limit }, (_, i) => points[Math.round((i * (points.length - 1)) / (limit - 1))]!);
}

const svg = (tag: string, attrs: Record<string, string>): SVGElement => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
};

export function createHistory(): { root: HTMLElement; render(state: AppState): void } {
  let all: HistoryPoint[] = [];
  let invested = 0;
  let shown: HistoryPoint[] = [];
  let years: number | null = 1;
  let index = -1;
  let cursor: SVGElement | null = null;
  const buttons = RANGES.map(([label, value]) => {
    const button = el('button', { text: label, attrs: { type: 'button' } });
    button.addEventListener('click', () => {
      years = value;
      draw();
    });
    return { button, value };
  });
  const chart = svg('svg', { viewBox: `0 0 ${WIDTH} ${HEIGHT}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  const readout = el('p', { className: 'readout', attrs: { 'aria-live': 'polite' } });
  const top = el('span', { className: 'muted' });
  const bottom = el('span', { className: 'muted' });
  const first = el('span');
  const last = el('span');
  const plot = el('div', { className: 'plot', attrs: { tabindex: '0', role: 'group', 'aria-label': 'Grafico del valore. Usa le frecce per leggere le date.' } });
  plot.append(chart);
  const root = el('section', { className: 'history' }, [
    el('h2', { text: 'Andamento' }),
    el('div', { className: 'ranges' }, buttons.map((item) => item.button)),
    readout, top, plot, bottom,
    el('p', { className: 'dates muted' }, [first, last]),
    el('p', { className: 'muted', text: 'Valore delle quantità di oggi ai prezzi di allora. La linea tratteggiata è il totale investito.' }),
  ]);

  const point = (i: number): void => {
    if (!shown.length || !cursor) return;
    index = Math.max(0, Math.min(shown.length - 1, i));
    const x = String((index / Math.max(1, shown.length - 1)) * WIDTH);
    cursor.setAttribute('x1', x);
    cursor.setAttribute('x2', x);
    cursor.setAttribute('visibility', 'visible');
    readout.textContent = `${day(shown[index]!.date)}: ${eur(shown[index]!.value)}`;
  };
  plot.addEventListener('pointermove', (event) => {
    const box = plot.getBoundingClientRect();
    if (box.width > 0) point(Math.round(((event.clientX - box.left) / box.width) * (shown.length - 1)));
  });
  plot.addEventListener('keydown', (event) => {
    const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
    if (!step) return;
    event.preventDefault();
    point((index < 0 ? shown.length - 1 : index) + step);
  });

  function draw(): void {
    for (const item of buttons) item.button.setAttribute('aria-pressed', String(item.value === years));
    const end = all.at(-1)?.date;
    const from = years !== null && end ? `${Number(end.slice(0, 4)) - years}${end.slice(4)}` : '';
    shown = sample(all.filter((item) => item.date >= from));
    chart.replaceChildren();
    cursor = null;
    index = -1;
    if (shown.length < 2) return;
    const values = [...shown.map((item) => item.value), ...(invested > 0 ? [invested] : [])];
    const low = Math.min(...values);
    const high = Math.max(...values);
    const y = (value: number): number => HEIGHT - 4 - ((value - low) / (high - low || 1)) * (HEIGHT - 8);
    const path = shown.map((item, i) => `${i ? 'L' : 'M'}${((i / (shown.length - 1)) * WIDTH).toFixed(1)},${y(item.value).toFixed(1)}`).join('');
    if (invested > 0) chart.append(svg('line', { class: 'invested', x1: '0', x2: String(WIDTH), y1: String(y(invested)), y2: String(y(invested)) }));
    chart.append(svg('path', { class: 'value', d: path }));
    cursor = svg('line', { class: 'cursor', y1: '0', y2: String(HEIGHT), visibility: 'hidden' });
    chart.append(cursor);
    top.textContent = eur(high);
    bottom.textContent = eur(low);
    first.textContent = day(shown[0]!.date);
    last.textContent = day(shown.at(-1)!.date);
    readout.textContent = `${day(shown.at(-1)!.date)}: ${eur(shown.at(-1)!.value)}`;
  }

  let key = '';
  return {
    root,
    render(state) {
      root.hidden = state.history.length < 2;
      // Redraw only for new data, so that the cursor stays.
      const next = `${state.history.length}|${state.history.at(-1)?.value}|${state.history[0]?.value}|${state.totals.invested}`;
      if (next === key) return;
      key = next;
      all = state.history;
      invested = state.totals.invested;
      draw();
    },
  };
}
