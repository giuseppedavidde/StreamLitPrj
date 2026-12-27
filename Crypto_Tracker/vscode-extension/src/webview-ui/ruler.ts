/** The cost ruler: one linear percent scale, with the average cost in the center. */
import type { Row } from '../core/holdings';
import { el } from './dom';
import { percent, price, signedPercent } from './format';

export interface RulerRow {
  symbol: string;
  pct: number | null;
  /** 0 is the left edge, 1 is the right edge. */
  position: number;
  edge: 'left' | 'right' | null;
  reason: string | null;
  price: number | null;
  cost: number | null;
}

export interface RulerLayout { scale: number; main: RulerRow[]; dust: RulerRow[] }

const SCALES = [10, 25, 50, 100];

export function rulerLayout(rows: readonly Row[], dustPercent: number): RulerLayout {
  const total = rows.reduce((sum, row) => sum + (row.value ?? 0), 0);
  const isDust = (row: Row): boolean => row.value !== null && total > 0 && row.value < (total * dustPercent) / 100;
  const allDust = rows.every(isDust);
  const main = rows.filter((row) => allDust || !isDust(row));
  const dust = rows.filter((row) => !main.includes(row));
  const widest = Math.max(0, ...main.map((row) => Math.abs(row.pctFromCost ?? 0)));
  const scale = SCALES.find((value) => value >= widest) ?? 100;
  const place = (row: Row): RulerRow => {
    const pct = row.pctFromCost;
    return {
      symbol: row.symbol,
      pct,
      position: pct === null ? 0.5 : 0.5 + Math.max(-1, Math.min(1, pct / scale)) / 2,
      edge: pct === null || Math.abs(pct) <= scale ? null : pct < 0 ? 'left' : 'right',
      reason: pct !== null ? null : row.price === null ? 'prezzo non disponibile' : 'nessun costo di carico',
      price: row.price,
      cost: row.cost,
    };
  };
  const order = (a: RulerRow, b: RulerRow): number => {
    if (a.pct === null || b.pct === null) return Number(a.pct === null) - Number(b.pct === null);
    return a.pct - b.pct;
  };
  return { scale, main: main.map(place).sort(order), dust: dust.map(place).sort(order) };
}

function sentence(row: RulerRow): string {
  if (row.pct === null) return `${row.symbol}: ${row.reason}.`;
  const side = row.pct < 0 ? 'sotto' : 'sopra';
  return `${row.symbol}: ${percent(Math.abs(row.pct))} ${side} il costo medio. Prezzo ${price(row.price)}, costo medio ${price(row.cost)}.`;
}

interface RowNodes { root: HTMLElement; bar: HTMLElement; marker: HTMLElement; pct: HTMLElement; detail: HTMLElement }

function createRow(symbol: string): RowNodes {
  const bar = el('span', { className: 'bar' });
  const marker = el('span', { className: 'marker' });
  const pct = el('span', { className: 'pct' });
  const detail = el('span', { className: 'detail' });
  const track = el('span', { className: 'track', attrs: { 'aria-hidden': 'true' } }, [
    el('span', { className: 'rail' }, [el('span', { className: 'axis' }), bar, marker]),
  ]);
  const root = el('li', { className: 'ruler-row', dataset: { symbol } }, [
    el('strong', { className: 'symbol', text: symbol }), track, pct, detail,
  ]);
  return { root, bar, marker, pct, detail };
}

function updateRow(nodes: RowNodes, row: RulerRow): void {
  nodes.root.setAttribute('aria-label', sentence(row));
  const placed = row.pct !== null;
  nodes.root.classList.toggle('unplaced', !placed);
  nodes.bar.className = `bar ${row.position < 0.5 ? 'below' : 'above'}`;
  nodes.bar.style.setProperty('left', `${Math.min(row.position, 0.5) * 100}%`);
  nodes.bar.style.setProperty('width', `${Math.abs(row.position - 0.5) * 100}%`);
  nodes.marker.className = row.edge ? `marker edge ${row.edge}` : 'marker';
  nodes.marker.style.setProperty('left', `${row.position * 100}%`);
  nodes.pct.textContent = placed ? signedPercent(row.pct!) : row.reason;
  nodes.detail.textContent = placed
    ? `${price(row.price)} · costo ${price(row.cost)}`
    : row.price !== null ? `prezzo ${price(row.price)}` : `costo ${price(row.cost)}`;
}

/** Keeps the row nodes, so that the marker moves and the small positions stay open or closed. */
export function createRuler(dustOpen: boolean): { root: HTMLElement; render(rows: readonly Row[], dustPercent: number): void } {
  const rows = new Map<string, RowNodes>();
  const low = el('span', { className: 'low' });
  const high = el('span', { className: 'high' });
  const scale = el('div', { className: 'ruler-scale', attrs: { 'aria-hidden': 'true' } }, [
    el('div', { className: 'scale-labels' }, [
      el('span', { className: 'zones' }, [el('span', { text: 'zona di accumulo' }), el('span', { text: 'sopra il costo' })]),
      el('span', { className: 'ticks' }, [low, el('span', { className: 'mid', text: 'costo medio' }), high]),
    ]),
  ]);
  const main = el('ul', { className: 'ruler-list' });
  const dust = el('ul', { className: 'ruler-list' });
  const summary = el('summary');
  const details = el('details', { className: 'dust' }, [summary, dust]);
  details.open = dustOpen;
  const root = el('section', { className: 'ruler' }, [el('h2', { text: 'Dove sei rispetto al costo medio' }), scale, main, details]);

  const fill = (list: HTMLElement, layout: RulerRow[]): void => {
    layout.forEach((row, index) => {
      const nodes = rows.get(row.symbol) ?? createRow(row.symbol);
      rows.set(row.symbol, nodes);
      updateRow(nodes, row);
      if (list.children[index] !== nodes.root) list.insertBefore(nodes.root, list.children[index] ?? null);
    });
    while (list.children.length > layout.length) list.lastElementChild!.remove();
  };

  return {
    root,
    render(data, dustPercent) {
      const layout = rulerLayout(data, dustPercent);
      low.textContent = `−${layout.scale}%`;
      high.textContent = `+${layout.scale}%`;
      fill(main, layout.main);
      fill(dust, layout.dust);
      summary.textContent = layout.dust.length === 1 ? 'Un’altra posizione piccola' : `Altre ${layout.dust.length} posizioni piccole`;
      details.hidden = layout.dust.length === 0;
    },
  };
}
