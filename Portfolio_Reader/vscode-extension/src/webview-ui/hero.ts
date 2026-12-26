/** Band at the top of the dashboard: portfolio value, split, return ring and category shares. */
import type { EvaluatedRow } from '../core/portfolio';
import type { Summary } from '../core/summary';
import { labelColors } from './charts';
import { el, fmtEur, fmtPct } from './dom';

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

function chip(label: string, row: EvaluatedRow): HTMLElement {
  const pct = row.gainPct ?? 0;
  const tone = pct > 0 ? 'up' : pct < 0 ? 'down' : 'flat';
  return el('span', { className: `hero-chip ${tone}`, text: `${label}: ${row.symbol} ${pct > 0 ? '+' : ''}${fmtPct(pct)}` });
}

export function renderHero(summary: Summary, custody: HTMLElement | null = null): HTMLElement {
  const chips: HTMLElement[] = [el('span', { className: 'hero-chip', text: `${summary.count} titoli` })];
  const contracts = summary.options.length;
  if (contracts > 0) {
    chips.push(el('span', { className: 'hero-chip', text: contracts === 1 ? '1 opzione' : `${contracts} opzioni` }));
  }
  if (summary.best) chips.push(chip('🏆 Migliore', summary.best));
  if (summary.worst) chips.push(chip('🔻 Peggiore', summary.worst));

  const part = (label: string, text: string, tone = ''): HTMLElement =>
    el('div', { className: 'hero-part' }, [
      el('div', { className: 'metric-label', text: label }),
      el('div', { className: `hero-part-value ${tone}`, text }),
    ]);

  const value = el('div', { className: 'hero-value', attrs: { 'aria-hidden': 'true' } });
  const ring = svg('svg', { class: 'hero-ring', viewBox: '0 0 100 100', 'aria-hidden': 'true' });
  const arc = svg('circle', {
    class: `hero-ring-arc ${summary.gainPct >= 0 ? 'up' : 'down'}`,
    cx: 50,
    cy: 50,
    r: RING_RADIUS,
    'stroke-dasharray': RING_LENGTH.toFixed(2),
    transform: 'rotate(-90 50 50)',
  });
  ring.append(svg('circle', { class: 'hero-ring-track', cx: 50, cy: 50, r: RING_RADIUS }), arc);
  const rateText = el('div', { className: 'hero-ring-value' });

  const hero = el('section', { className: 'hero', attrs: { 'aria-label': 'Valore del portafoglio' } });
  hero.append(
    el('div', { className: 'hero-content' }, [
      el('div', { className: 'hero-main' }, [
        el('div', { className: 'metric-label', text: 'Valore del portafoglio' }),
        value,
        el('span', { className: 'sr-only', text: fmtEur(summary.value) }),
        el('div', { className: 'hero-parts' }, [
          part('🏦 Capitale investito', fmtEur(summary.invested)),
          part('📈 Guadagno', `${summary.gain > 0 ? '+' : ''}${fmtEur(summary.gain)}`, summary.gain >= 0 ? 'good' : 'bad'),
        ]),
        Math.abs(summary.gross - summary.invested) > 0.005
          ? el('p', {
            className: 'muted',
            text: `Il capitale è al netto dei premi incassati e delle vendite allo scoperto. Il rendimento è calcolato su ${fmtEur(summary.gross)}.`,
          })
          : null,
        el('div', { className: 'hero-chips' }, chips),
      ]),
      el('div', { className: 'hero-ring-wrap' }, [
        el('div', { className: 'hero-ring-box' }, [ring as unknown as HTMLElement, rateText]),
        el('div', { className: 'metric-label', text: 'Rendimento totale' }),
      ]),
    ]),
  );

  if (custody) hero.append(custody);

  const shares = summary.categories.filter((category) => category.value > 0);
  const total = shares.reduce((sum, category) => sum + category.value, 0);
  if (total > 0) {
    // The same map as the category donuts, so that each category keeps its color.
    const colors = labelColors(summary.categories.map((category) => category.name));
    const bar = el('div', { className: 'alloc-bar' });
    const legend = el('div', { className: 'alloc-legend' });
    for (const category of shares) {
      const share = (category.value / total) * 100;
      const segment = el('span', { title: `${category.name}: ${fmtPct(share)}` });
      segment.style.width = `${share}%`;
      segment.style.background = colors.get(category.name)!;
      bar.append(segment);
      const dot = el('span', { className: 'alloc-dot' });
      dot.style.background = colors.get(category.name)!;
      legend.append(el('span', {}, [dot, `${category.name} ${fmtPct(share)}`]));
    }
    if (contracts > 0) legend.append(el('span', { text: 'opzioni non incluse nelle quote' }));
    hero.append(bar, legend);
  }

  play(
    summary.value,
    summary.gainPct,
    (totalValue, rate) => {
      value.textContent = fmtEur(totalValue);
      rateText.textContent = fmtPct(rate);
      const share = Math.min(Math.abs(rate), 100) / 100;
      arc.setAttribute('stroke-dashoffset', (RING_LENGTH * (1 - share)).toFixed(2));
    },
    hero,
  );
  return hero;
}
