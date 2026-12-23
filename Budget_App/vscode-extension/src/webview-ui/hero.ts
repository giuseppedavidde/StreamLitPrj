/** Band at the top of the dashboard: total wealth, split, savings ring and changes. Inline SVG only. */
import { computeWealthSplit, type DerivedRow } from '../metrics';
import { addMonths } from '../forecast';
import { MONTHS_IT } from '../types';
import { el, fmtEur, fmtEur0, fmtPct } from './dom';

const SVG_NS = 'http://www.w3.org/2000/svg';
const DURATION_MS = 900;
const RING_RADIUS = 42;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

// The dashboard rebuilds its DOM often. This state keeps one animation per value change:
// a render with the same values continues or skips the animation, it does not start it again.
let animation: { total: number; rate: number; fromTotal: number; fromRate: number; start: number } | null = null;

function svg(tag: string, attrs: Record<string, string | number>): SVGElement {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  return node;
}

function areaChart(values: readonly number[]): SVGElement {
  const chart = svg('svg', { class: 'hero-area', viewBox: '0 0 100 40', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  if (values.length < 2) return chart;
  const min = Math.min(...values);
  const range = Math.max(...values) - min || 1;
  const line = values
    .map((value, index) => `${((index / (values.length - 1)) * 100).toFixed(2)},${(38 - ((value - min) / range) * 34).toFixed(2)}`)
    .join(' L');
  chart.append(
    svg('path', { class: 'hero-area-fill', d: `M${line} L100,40 L0,40 Z` }),
    svg('path', { class: 'hero-area-line', d: `M${line}`, 'vector-effect': 'non-scaling-stroke' }),
  );
  return chart;
}

function chip(label: string, delta: number): HTMLElement {
  const tone = delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat';
  return el('span', { className: `hero-chip ${tone}`, text: `${label}: ${delta > 0 ? '+' : ''}${fmtEur0(delta)}` });
}

function play(total: number, rate: number, apply: (total: number, rate: number) => void, node: HTMLElement): void {
  if (!animation || animation.total !== total || animation.rate !== rate) {
    animation = {
      total,
      rate,
      fromTotal: animation?.total ?? 0,
      fromRate: animation?.rate ?? 0,
      start: Date.now(),
    };
  }
  const run = animation;
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const progress = (): number => (reduced ? 1 : Math.min(1, (Date.now() - run.start) / DURATION_MS));
  const paint = (): boolean => {
    const t = progress();
    const eased = 1 - (1 - t) ** 3;
    apply(
      t === 1 ? run.total : run.fromTotal + (run.total - run.fromTotal) * eased,
      t === 1 ? run.rate : run.fromRate + (run.rate - run.fromRate) * eased,
    );
    return t === 1;
  };
  if (paint()) return;
  const frame = (): void => {
    if (node.isConnected && !paint()) window.requestAnimationFrame(frame);
  };
  window.requestAnimationFrame(frame);
}

export function renderHero(
  asc: readonly DerivedRow[],
  selected: DerivedRow,
  investmentsAreExpense: boolean,
  windowMonths: number | null,
): HTMLElement {
  const history = asc.filter((row) => row.DateObj.getTime() <= selected.DateObj.getTime());
  const splits = history.map((row) => computeWealthSplit(row, investmentsAreExpense));
  const current = computeWealthSplit(selected, investmentsAreExpense);
  const monthName = (row: DerivedRow): string => `${MONTHS_IT[row.DateObj.getMonth()]} ${row.Year}`;

  const chips: HTMLElement[] = [];
  const previous = splits[splits.length - 2];
  if (previous) chips.push(chip('Mese precedente', current.total - previous.total));
  const yearAgo = history.find((row) => row.Year === selected.Year - 1 && row.MonthNum === selected.MonthNum);
  if (yearAgo) {
    chips.push(chip('Un anno fa', current.total - computeWealthSplit(yearAgo, investmentsAreExpense).total));
  }
  let recordIndex = 0;
  splits.forEach((split, index) => {
    if (split.total > splits[recordIndex]!.total) recordIndex = index;
  });
  const record = splits[recordIndex];
  if (record && history.length > 1) {
    chips.push(
      current.total >= record.total
        ? el('span', { className: 'hero-chip record', text: '🏆 Nuovo record' })
        : chip(`Dal record (${monthName(history[recordIndex]!)})`, current.total - record.total),
    );
  }

  // Growth over the selected time window.
  let past: DerivedRow | undefined;
  if (windowMonths !== null) {
    const target = addMonths(selected.DateObj, -windowMonths).getTime();
    past = [...history].reverse().find((row) => row.DateObj.getTime() <= target);
  }
  const growth = (now: number, before: number): string => {
    const delta = now - before;
    const pct = before !== 0 ? (delta / Math.abs(before)) * 100 : 0;
    return `${delta >= 0 ? '+' : ''}${fmtEur(delta)} (${fmtPct(pct)})`;
  };
  const pastSplit = past ? computeWealthSplit(past, investmentsAreExpense) : null;
  const part = (label: string, value: number, before: number | undefined): HTMLElement =>
    el('div', { className: 'hero-part' }, [
      el('div', { className: 'metric-label', text: label }),
      el('div', { className: 'hero-part-value', text: fmtEur(value) }),
      before === undefined
        ? null
        : el('div', { className: `metric-delta ${value >= before ? 'up' : 'down'}`, text: growth(value, before) }),
    ]);

  const value = el('div', { className: 'hero-value', attrs: { 'aria-hidden': 'true' } });
  const ring = svg('svg', { class: 'hero-ring', viewBox: '0 0 100 100', 'aria-hidden': 'true' });
  const arc = svg('circle', {
    class: `hero-ring-arc ${selected.risparmioPct >= 0 ? 'up' : 'down'}`,
    cx: 50,
    cy: 50,
    r: RING_RADIUS,
    'stroke-dasharray': RING_LENGTH.toFixed(2),
    transform: 'rotate(-90 50 50)',
  });
  ring.append(svg('circle', { class: 'hero-ring-track', cx: 50, cy: 50, r: RING_RADIUS }), arc);
  const rateText = el('div', { className: 'hero-ring-value' });

  const windowText =
    windowMonths === null
      ? 'Crescita: tutto lo storico'
      : pastSplit
        ? `Crescita ultimi ${windowMonths} mesi: ${growth(current.total, pastSplit.total)}`
        : `Crescita ultimi ${windowMonths} mesi: n/a`;

  const hero = el('section', { className: 'hero', attrs: { 'aria-label': 'Patrimonio totale' } });
  hero.append(
    areaChart(splits.map((split) => split.total)),
    el('div', { className: 'hero-content' }, [
      el('div', { className: 'hero-main' }, [
        el('div', { className: 'metric-label', text: `Patrimonio totale · dati al ${monthName(selected)}` }),
        value,
        el('span', { className: 'sr-only', text: fmtEur(current.total) }),
        el('div', { className: 'hero-window', text: windowText }),
        el('div', { className: 'hero-parts' }, [
          part('🏦 Liquidità', current.liquid, pastSplit?.liquid),
          part('📈 Investimenti', current.invested, pastSplit?.invested),
        ]),
        el('div', { className: 'hero-chips' }, chips),
      ]),
      el('div', { className: 'hero-ring-wrap' }, [
        el('div', { className: 'hero-ring-box' }, [ring as unknown as HTMLElement, rateText]),
        el('div', { className: 'metric-label', text: 'Tasso di risparmio del mese' }),
      ]),
    ]),
    el('p', {
      className: 'hero-caption',
      text: 'Patrimonio = somma dei flussi mensili dal primo mese registrato. Non è un saldo bancario e non include i rendimenti di mercato.',
    }),
  );

  play(
    current.total,
    selected.risparmioPct,
    (total, rate) => {
      value.textContent = fmtEur(total);
      rateText.textContent = fmtPct(rate);
      const share = Math.min(Math.abs(rate), 100) / 100;
      arc.setAttribute('stroke-dashoffset', (RING_LENGTH * (1 - share)).toFixed(2));
    },
    hero,
  );
  return hero;
}
