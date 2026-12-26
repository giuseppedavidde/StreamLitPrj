import type { EvaluatedRow } from '../core/portfolio';
import { summarize, type Summary } from '../core/summary';
import * as charts from './charts';
import { liveWarnings, renderStrip, viewSelector } from './brokers';
import type { UiContext } from './context';
import { clear, el, fmtEur, fmtPct } from './dom';
import { renderHero } from './hero';
import { renderOptions } from './options';

const ENTER_MS = 600;
let enteredAt = 0;

export function card(title: string, subtitle?: string): { section: HTMLElement; body: HTMLElement } {
  const section = el('section', { className: 'card' });
  const head = el('div', { className: 'card-head' }, [
    el('h2', { text: title }),
    subtitle ? el('p', { className: 'muted', text: subtitle }) : null,
  ]);
  const body = el('div', { className: 'card-body' });
  section.append(head, body);
  return { section, body };
}

export function metric(
  label: string,
  value: string,
  delta?: string,
  deltaClass?: 'up' | 'down' | 'flat',
  caption?: string,
): HTMLElement {
  return el('div', { className: 'metric-card' }, [
    el('div', { className: 'metric-label', text: label }),
    el('div', { className: 'metric-value', text: value }),
    delta
      ? el('div', { className: `metric-delta ${deltaClass ?? 'flat'}`, text: delta })
      : null,
    caption ? el('div', { className: 'metric-caption', text: caption }) : null,
  ]);
}

export function grid(children: HTMLElement[], columns = 4): HTMLElement {
  const node = el('div', { className: 'metric-grid' });
  node.style.gridTemplateColumns = `repeat(auto-fit, minmax(${columns >= 4 ? 190 : 240}px, 1fr))`;
  for (const child of children) node.append(child);
  return node;
}

export function openCsvButton(ctx: UiContext): HTMLElement {
  if (ctx.state.platform === 'web') {
    // With a file, the error above tells the problem.
    return ctx.state.portfolio.filePath
      ? el('span') : el('p', { className: 'muted', text: 'My_Portfolio.csv non trovato nel repository dati.' });
  }
  const button = el('button', { className: 'btn primary', text: '📂 Apri CSV', attrs: { type: 'button' } });
  button.addEventListener('click', () => ctx.post({ type: 'openCsv' }));
  return button;
}

const PUBLISH_HINT = 'nell\'estensione VS Code premi "Pubblica per il web" nella pagina Broker.';
const OLD_DATA = 3 * 24 * 3_600_000;

/** Web app: where the prices come from, and the age of the data. */
function priceSources(ctx: UiContext): { text: string; warnings: string[] } {
  const pricesAt = ctx.state.cloud?.pricesAt ?? null;
  const auto = ctx.state.cloud?.auto ?? null;
  const crypto = ctx.state.cloud?.cryptoLive ? 'Crypto: prezzi di adesso.' : 'Crypto: prezzi dell\'ultima pubblicazione.';
  const warnings: string[] = [];
  let text = crypto;
  if (!pricesAt) warnings.push(`Prezzi non pubblicati: ${PUBLISH_HINT}`);
  else {
    const when = new Date(pricesAt).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' });
    text = `Azioni ed ETF: prezzi scaricati il ${when}. ${crypto}`;
    if (Date.now() - Date.parse(pricesAt) > OLD_DATA) warnings.push(`La pubblicazione ha più di 3 giorni: ${PUBLISH_HINT}`);
  }
  if (auto && Date.now() - Date.parse(auto.checkedAt) > OLD_DATA) {
    const since = new Date(auto.checkedAt).toLocaleDateString('it-IT');
    warnings.push(`L'aggiornamento automatico è fermo dal ${since}: controlla la pagina Actions di Data_for_Analysis.`);
  }
  return { text, warnings };
}

/** Read-only table. `tone` gives a class to a cell. */
export function table(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
  tone: (row: number, column: number) => string = () => '',
): HTMLElement {
  return el('div', { className: 'table-scroll' }, [
    el('table', { className: 'data-table' }, [
      el('thead', {}, [el('tr', {}, headers.map((text) => el('th', { text })))]),
      el('tbody', {}, rows.map((row, r) => el('tr', {}, row.map((text, c) => el('td', { text, className: tone(r, c) }))))),
    ]),
  ]);
}

export function renderDashboard(root: HTMLElement, ctx: UiContext): void {
  const { portfolio } = ctx.state;
  // Cards animate only when the dashboard opens, not on each new render.
  if (!root.querySelector('.dashboard-cards')) enteredAt = Date.now();
  clear(root);

  const refresh = el('button', { className: 'btn ghost', text: '⟳ Aggiorna dati', attrs: { type: 'button' } });
  refresh.addEventListener('click', () => {
    ctx.post({ type: 'refreshAll' });
    ctx.toast('info', 'Aggiornamento richiesto.');
  });
  const { analysis } = portfolio;
  const web = ctx.state.platform === 'web';
  const sources = web ? priceSources(ctx) : null;
  const updated = !analysis ? ''
    : sources?.text ?? `Prezzi aggiornati alle ${new Date(analysis.updatedAt).toLocaleTimeString('it-IT')}`;
  root.append(
    el('div', { className: 'page-head' }, [
      el('div', {}, [
        el('h1', { text: '📊 Dashboard' }),
        el('p', { className: 'muted', text: portfolio.loading && analysis ? `${updated} · aggiornamento in corso…` : updated }),
      ]),
      el('div', { className: 'page-actions' }, [viewSelector(ctx), refresh]),
    ]),
  );

  for (const text of sources?.warnings ?? []) root.append(el('div', { className: 'alert warn', text }));

  const live = ctx.state.brokers?.view === 'live' ? ctx.state.brokers : null;
  if (live) root.append(...liveWarnings(live));

  if (portfolio.error) {
    root.append(el('div', { className: 'alert error', text: portfolio.error }), openCsvButton(ctx));
    return;
  }
  if (!analysis) {
    if (portfolio.loading) {
      root.append(card('⏳ Prezzi in caricamento', 'Recupero delle quotazioni in corso…').section);
    } else if (!portfolio.filePath) {
      const empty = card('📄 Nessun file CSV', web
        ? 'Nel repository dati non ci sono ancora titoli.'
        : 'Apri il CSV del portafoglio (separatore ;) oppure collega un broker nella pagina Broker.');
      empty.body.append(openCsvButton(ctx));
      root.append(empty.section);
    }
    return;
  }
  if (analysis.rows.length === 0 && analysis.options.length === 0) {
    root.append(card('📊 Portafoglio vuoto', 'Il portafoglio non contiene titoli.').section);
    return;
  }

  const summary = summarize(analysis.rows, analysis.options);
  if (analysis.usdRateMissing) {
    root.append(el('div', { className: 'alert warn', text: 'Cambio USD/EUR non disponibile: le posizioni in dollari sono escluse dai totali.' }));
  }
  if (summary.excluded.length > 0) {
    root.append(
      el('div', {
        className: 'alert warn',
        text: `Prezzo o cambio non disponibile, titoli esclusi dai totali: ${summary.excluded.join(', ')}`,
      }),
    );
  }
  if (summary.noCost.length > 0) {
    root.append(el('div', {
      className: 'alert warn', text: `Costo non disponibile, esclusi dal guadagno: ${summary.noCost.join(', ')}`,
    }));
  }
  const expired = analysis.options.filter((option) => option.expired).map((option) => option.label);
  if (expired.length > 0) {
    root.append(el('div', {
      className: 'alert warn',
      text: `Opzioni scadute, escluse dai totali: ${expired.join(', ')}. Sincronizza IBKR per aggiornarle.`,
    }));
  }
  root.append(renderHero(summary, live ? renderStrip(ctx, live) : null));
  if (analysis.options.length > 0) root.append(renderOptions(analysis.options));

  const host = el('div', { className: 'dashboard-cards' });
  const elapsed = Date.now() - enteredAt;
  if (elapsed < ENTER_MS) {
    // A negative delay continues the entry animation after a quick second render.
    host.classList.add('enter');
    host.style.setProperty('--enter-delay', `${-elapsed}ms`);
    setTimeout(() => host.classList.remove('enter'), ENTER_MS - elapsed);
  }
  root.append(host);

  // Charts draw after the whole page is in the DOM: then each element has its final width.
  const draw: Array<() => void> = [];
  const chartBox: ChartBox = (render) => {
    const element = el('div', { className: 'chart' });
    draw.push(() => render(element));
    return element;
  };
  const addCard = (title: string, subtitle: string, children: HTMLElement[]): void => {
    const { section, body } = card(title, subtitle);
    body.append(...children);
    host.append(section);
  };

  const short = summary.valued.filter((row) => (row.value ?? 0) < 0).map((row) => row.symbol);
  addCard('🗺️ Mappa del portafoglio', 'Area = valore di oggi, colore = rendimento.', [
    summary.valued.some((row) => (row.value ?? 0) > 0)
      ? chartBox((element) => charts.treemapChart(element, summary))
      : emptyText(),
    ...(short.length > 0 ? [el('p', { className: 'muted', text: `Posizioni corte non mostrate: ${short.join(', ')}.` })] : []),
  ]);
  addCard('🥧 Capitale per categoria', 'Capitale investito e valore di oggi.', [categoryPair(summary, chartBox)]);
  addCard('📊 Guadagno per titolo', 'In euro.', [
    summary.valued.length > 0 ? chartBox((element) => charts.gainChart(element, summary.valued)) : emptyText(),
  ]);
  addCard('⚖️ Pesi per categoria', 'Peso di ogni titolo nella sua categoria.', weightPairs(summary, chartBox));
  addCard('📋 DCA e guadagni', 'n/d = dato non disponibile.', [analysisTable(analysis.rows)]);

  for (const render of draw) render();
}

type ChartBox = (render: (element: HTMLElement) => void) => HTMLElement;

function emptyText(): HTMLElement {
  return el('p', { className: 'muted', text: 'Nessun dato da mostrare.' });
}

function donutPair(
  names: readonly string[],
  invested: readonly number[],
  today: readonly number[],
  chartBox: ChartBox,
): HTMLElement {
  const colors = charts.labelColors(names);
  const donut = (title: string, values: readonly number[]): HTMLElement => {
    // A donut cannot show a zero or a negative slice.
    const shown = names.map((name, index) => ({ name, value: values[index]! })).filter((item) => item.value > 0);
    return el('div', {}, [
      el('h3', { text: title }),
      shown.length > 0
        ? chartBox((element) => charts.donutChart(element, shown.map((item) => item.name), shown.map((item) => item.value), colors))
        : emptyText(),
    ]);
  };
  return el('div', { className: 'two-col' }, [donut('Investito', invested), donut('Oggi', today)]);
}

function categoryPair(summary: Summary, chartBox: ChartBox): HTMLElement {
  return donutPair(
    summary.categories.map((category) => category.name),
    summary.categories.map((category) => category.invested),
    summary.categories.map((category) => category.value),
    chartBox,
  );
}

function weightPairs(summary: Summary, chartBox: ChartBox): HTMLElement[] {
  const nodes = summary.categories
    .filter((category) => category.name !== 'Forex' && category.rows.some((row) => (row.invested ?? 0) > 0))
    .map((category) =>
      el('div', {}, [
        el('h3', { text: category.name }),
        donutPair(
          category.rows.map((row) => row.symbol),
          category.rows.map((row) => row.invested ?? 0),
          category.rows.map((row) => row.value ?? 0),
          chartBox,
        ),
      ]),
    );
  return nodes.length > 0 ? nodes : [emptyText()];
}

function analysisTable(rows: readonly EvaluatedRow[]): HTMLElement {
  const money = (value: number | null): string => (value === null ? 'n/d' : fmtEur(value));
  const usd = (value: number | null): string =>
    value === null ? 'n/d' : `$ ${value.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const headers = ['Titolo', 'Categoria', 'Investito', 'Valore oggi', 'Quote', 'Prezzo $', 'Prezzo €', 'Costo medio $', 'Costo medio €', 'Guadagno', 'Guadagno %'];
  const cells = rows.map((row) => [
    row.symbol, row.category, money(row.invested), money(row.value),
    row.shares.toLocaleString('it-IT', { maximumFractionDigits: 6 }),
    usd(row.priceUsd), money(row.priceEur), usd(row.costUsd), money(row.costEur),
    money(row.gain), row.gainPct === null ? 'n/d' : fmtPct(row.gainPct),
  ]);
  return table(headers, cells, (r, c) => {
    const gain = rows[r]!.gain;
    return c >= 9 && gain !== null && gain !== 0 ? (gain > 0 ? 'up' : 'down') : '';
  });
}
