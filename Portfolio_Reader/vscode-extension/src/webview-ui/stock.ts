import { priceChart } from './charts';
import type { UiContext } from './context';
import { card, grid, metric, table } from './dashboard';
import { clear, el, fmtPct } from './dom';

const today = new Date();
const threeYearsAgo = new Date(today.getFullYear() - 3, today.getMonth(), today.getDate());

// The draft stays here, so that a new render does not clear the form.
const draft = {
  symbol: 'AAPL',
  start: threeYearsAgo.toLocaleDateString('sv-SE'),
  end: today.toLocaleDateString('sv-SE'),
  maPeriod: '200',
};

function number(value: number | null, decimals = 2): string {
  return value === null
    ? 'n/d'
    : value.toLocaleString('it-IT', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

export function renderStock(root: HTMLElement, ctx: UiContext): void {
  clear(root);
  const { state } = ctx;
  root.append(
    el('div', { className: 'page-head' }, [
      el('div', {}, [
        el('h1', { text: '🔎 Analisi titolo' }),
        el('p', { className: 'muted', text: 'Prezzo, media mobile e volumi da Yahoo Finance.' }),
      ]),
    ]),
  );

  const field = (label: string, key: keyof typeof draft, type: string): HTMLElement => {
    const control = el('input', { className: 'control', attrs: { type, name: key } });
    control.value = draft[key];
    control.addEventListener('input', () => {
      draft[key] = control.value;
    });
    return el('label', { className: 'field' }, [el('span', { text: label }), control]);
  };
  const analyze = el('button', { className: 'btn primary', text: 'Analizza', attrs: { type: 'button' } });
  analyze.disabled = state.stockLoading;
  analyze.addEventListener('click', () => {
    state.stockLoading = true;
    state.stockError = null;
    ctx.post({
      type: 'loadStock',
      request: { symbol: draft.symbol, start: draft.start, end: draft.end, maPeriod: Number(draft.maPeriod) },
    });
    ctx.renderMain();
  });
  const form = card('⚙️ Parametri');
  form.body.append(
    el('div', { className: 'form-grid' }, [
      field('Ticker', 'symbol', 'text'),
      field('Data iniziale', 'start', 'date'),
      field('Data finale', 'end', 'date'),
      field('Periodo media mobile', 'maPeriod', 'number'),
    ]),
    el('div', { className: 'button-row' }, [analyze]),
  );
  root.append(form.section);

  if (state.stockLoading) {
    root.append(el('div', { className: 'alert info', text: 'Caricamento dati…' }));
    return;
  }
  if (state.stockError) {
    root.append(el('div', { className: 'alert error', text: state.stockError }));
    return;
  }
  const result = state.stock;
  if (!result) return;

  if (result.adjustedEnd) {
    root.append(el('div', { className: 'alert info', text: `Data finale spostata all'ultimo giorno di borsa: ${result.end}` }));
  }
  const priced = result.rows.filter((row) => row.price !== null);
  const first = priced[0]?.price ?? null;
  const last = priced[priced.length - 1]?.price ?? null;
  const change = first && last !== null ? ((last - first) / first) * 100 : null;
  const metrics = grid([
    metric('Ultimo prezzo', `${number(last)} ${result.currency}`),
    metric(
      'Variazione nel periodo',
      change === null ? 'n/d' : fmtPct(change),
      first !== null && last !== null ? `${last - first >= 0 ? '+' : ''}${number(last - first)} ${result.currency}` : undefined,
      change !== null && change < 0 ? 'down' : 'up',
    ),
    metric(`Ultima MA${result.maPeriod}`, number(result.rows[result.rows.length - 1]?.ma ?? null)),
  ]);
  metrics.style.marginBottom = '16px';

  const chart = card(`📈 ${result.symbol}`, `${result.start} → ${result.end}`);
  const element = el('div', { className: 'chart' });
  chart.body.append(element);
  const data = card('📋 Dati giornalieri');
  data.body.append(
    table(
      ['Data', 'Prezzo', 'Volume', `MA${result.maPeriod}`, 'OBV'],
      [...result.rows].reverse().map((row) => [row.date, number(row.price), number(row.volume, 0), number(row.ma), number(row.obv, 0)]),
    ),
  );
  root.append(metrics, chart.section, data.section);
  priceChart(element, result);
}
