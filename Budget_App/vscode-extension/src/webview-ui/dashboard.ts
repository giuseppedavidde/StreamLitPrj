import {
  applyOptionalExpenseFilter,
  availableMonthRefs,
  calculateMetrics,
  computeRunrateMetrics,
  computeStatMetrics,
  monthLabelIt,
  num,
  prepareTimeseries,
  rollingMean,
  type DerivedRow,
} from '../metrics';
import { buildInsights } from '../insights';
import { buildForecast } from '../forecast';
import { MONTHS_IT, type DistributionStats, type TimeWindow } from '../types';
import { el, fmtEur, fmtEur0, fmtNum, fmtPct, clear } from './dom';
import * as charts from './charts';
import { readPalette } from './theme';
import { renderHero } from './hero';
import { buildFlow } from './flow';
import { INCOME_COLUMNS } from '../types';
import { DASHBOARD_CARD_IDS, mergeCardOrder, moveCard, type DashboardCardId, type DropPosition } from './cardOrder';
import type { UiContext } from './context';

const WINDOWS: TimeWindow[] = [3, 6, 12, 24, 'All'];
const ENTER_MS = 600;
let enteredAt = 0;

function card(title: string, subtitle?: string): { section: HTMLElement; body: HTMLElement } {
  const section = el('section', { className: 'card' });
  const head = el('div', { className: 'card-head' }, [
    el('h2', { text: title }),
    subtitle ? el('p', { className: 'muted', text: subtitle }) : null,
  ]);
  const body = el('div', { className: 'card-body' });
  section.append(head, body);
  return { section, body };
}

function metric(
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

function grid(children: HTMLElement[], columns = 4): HTMLElement {
  const node = el('div', { className: 'metric-grid' });
  node.style.gridTemplateColumns = `repeat(auto-fit, minmax(${columns >= 4 ? 190 : 240}px, 1fr))`;
  for (const child of children) node.append(child);
  return node;
}

function distGrid(distribution: DistributionStats, formatter: (value: number) => string): HTMLElement {
  return el('div', { className: 'stat-grid' }, [
    metric('Media', formatter(distribution.mean)),
    metric('Mediana', formatter(distribution.median)),
    metric('Dev. Std', formatter(distribution.std)),
    metric('Min', formatter(distribution.min), distribution.minMonth, 'flat'),
    metric('Max', formatter(distribution.max), distribution.maxMonth, 'flat'),
    metric('P25 / P75', `${formatter(distribution.p25)} / ${formatter(distribution.p75)}`),
  ]);
}

export function renderDashboard(root: HTMLElement, ctx: UiContext): void {
  const { state } = ctx;
  // Cards animate only when the dashboard opens, not on each new render.
  if (!root.querySelector('.dashboard-cards')) enteredAt = Date.now();
  clear(root);

  const calculated = calculateMetrics(state.rows);
  const disabled: string[] = [];
  if (!state.filters.investimenti) disabled.push('Investimenti');
  if (!state.filters.straordinarie) disabled.push('Spese Straordinarie');
  const filtered = applyOptionalExpenseFilter(
    calculated.rows,
    calculated.expenseColumns,
    disabled,
    state.filters.capex,
  );
  const { asc, desc } = prepareTimeseries(filtered.rows);
  const activeExpenseColumns = filtered.activeExpenseColumns;
  const availableMonths = availableMonthRefs(state.rows);

  if (asc.length === 0) {
    root.append(
      card(
        '📊 Dashboard',
        'Nessun dato. Apri Gestione Dati per inserire il primo mese oppure importa un estratto conto.',
      ).section,
    );
    return;
  }

  let selectedRef = state.selectedMonth;
  if (!selectedRef || !availableMonths.includes(selectedRef)) {
    selectedRef = availableMonths[0] ?? '';
    state.selectedMonth = selectedRef;
  }
  const selected =
    asc.find((row) => `${row.Month} ${row.Year}` === selectedRef) ?? asc[asc.length - 1];
  if (!selected) return;

  const windowMonths = state.window === 'All' ? null : Number(state.window);
  const refMonthIt = MONTHS_IT[selected.DateObj.getMonth()] ?? selected.Month;

  const runrate = computeRunrateMetrics(asc, 12);
  const stats = computeStatMetrics(asc, state.filters.investimenti);
  const forecast = buildForecast(asc, 12, 1.28);

  const refreshButton = el('button', {
    className: 'btn ghost',
    text: '⟳ Aggiorna dati',
    attrs: { type: 'button' },
  });
  const resetOrderButton = el('button', {
    className: 'btn ghost',
    text: '↺ Ordine predefinito',
    title: 'Ripristina l\'ordine predefinito delle card',
    attrs: { type: 'button' },
  });
  const header = el('div', { className: 'page-head' }, [
    el('div', {}, [
      el('h1', { text: '📊 Dashboard' }),
      el('p', {
        className: 'muted',
        text: `Storico: ${monthLabelIt(asc[0]!.DateObj)} → ${monthLabelIt(asc[asc.length - 1]!.DateObj)}`,
      }),
    ]),
    el('div', { className: 'page-actions' }, [refreshButton, resetOrderButton]),
  ]);
  refreshButton.addEventListener('click', () => {
    ctx.post({ type: 'refreshAll' });
    ctx.toast('info', 'Aggiornamento richiesto.');
  });
  resetOrderButton.addEventListener('click', () => {
    state.dashboardOrder = [];
    ctx.post({ type: 'saveDashboardOrder', order: [] });
    ctx.renderMain();
    ctx.toast('info', 'Ordine delle card ripristinato.');
  });
  root.append(header);

  root.append(renderHero(asc, selected, state.filters.investimenti, windowMonths));

  const cardsHost = el('div', { className: 'dashboard-cards' });
  const elapsed = Date.now() - enteredAt;
  if (elapsed < ENTER_MS) {
    // A negative delay continues the entry animation after a quick second render.
    cardsHost.classList.add('enter');
    cardsHost.style.setProperty('--enter-delay', `${-elapsed}ms`);
    // Remove the class after the entry: a moved card would start the animation again.
    setTimeout(() => cardsHost.classList.remove('enter'), ENTER_MS - elapsed);
  }
  root.append(cardsHost);
  const sections = new Map<DashboardCardId, HTMLElement>();
  const addCard = (id: DashboardCardId, section: HTMLElement): void => {
    section.dataset.cardId = id;
    section.classList.add('draggable-card');
    const head = section.querySelector<HTMLElement>('.card-head');
    head?.classList.add('has-handle');
    head?.append(
      el('span', {
        className: 'card-drag',
        text: '⠿',
        title: 'Trascina per riordinare',
        attrs: { draggable: 'true', role: 'button', 'aria-label': 'Trascina per riordinare la card' },
      }),
    );
    sections.set(id, section);
    cardsHost.append(section);
  };

  // Filters
  const filters = card('🎛️ Filtri', 'I filtri modificano solo la vista, non i dati salvati.');
  const monthSelect = el('select', { className: 'control' });
  for (const option of availableMonths) {
    const opt = el('option', { text: option });
    opt.value = option;
    opt.selected = option === selectedRef;
    monthSelect.append(opt);
  }
  monthSelect.addEventListener('change', () => {
    state.selectedMonth = monthSelect.value;
    ctx.persist();
    ctx.post({ type: 'loadTransactions', monthRef: monthSelect.value });
    ctx.renderMain();
  });

  const windowSelect = el('select', { className: 'control' });
  for (const option of WINDOWS) {
    const opt = el('option', { text: option === 'All' ? 'Tutto lo storico' : `${option} mesi` });
    opt.value = String(option);
    opt.selected = String(option) === String(state.window);
    windowSelect.append(opt);
  }
  windowSelect.addEventListener('change', () => {
    state.window = (windowSelect.value === 'All' ? 'All' : Number(windowSelect.value)) as TimeWindow;
    ctx.persist();
    ctx.renderMain();
  });

  const toggle = (
    label: string,
    checked: boolean,
    onChange: (value: boolean) => void,
  ): HTMLElement => {
    const input = el('input', { attrs: { type: 'checkbox' } }) as HTMLInputElement;
    input.checked = checked;
    input.addEventListener('change', () => onChange(input.checked));
    return el('label', { className: 'toggle' }, [input, el('span', { text: label })]);
  };

  filters.body.append(
    el('div', { className: 'filter-row' }, [
      el('label', { className: 'field' }, [
        el('span', { text: 'Mese selezionato' }),
        monthSelect,
      ]),
      el('label', { className: 'field' }, [
        el('span', { text: 'Orizzonte trend' }),
        windowSelect,
      ]),
      el('div', { className: 'field' }, [
        el('span', { text: 'Spese incluse' }),
        el('div', { className: 'toggle-list' }, [
          toggle('💼 Investimenti', state.filters.investimenti, (value) => {
            state.filters.investimenti = value;
            ctx.persist();
            ctx.renderMain();
          }),
          toggle('🎢 Spese Straordinarie', state.filters.straordinarie, (value) => {
            state.filters.straordinarie = value;
            ctx.persist();
            ctx.renderMain();
          }),
          toggle('🚗 Acquisto Auto (vista)', state.filters.capex, (value) => {
            state.filters.capex = value;
            ctx.persist();
            ctx.renderMain();
          }),
        ]),
      ]),
    ]),
  );
  addCard('filters', filters.section);

  // Month KPI + gauge
  const monthCard = card('📅 Mese selezionato', `Riferimento: ${refMonthIt} ${selected.Year}`);
  const gaugeDiv = el('div', { className: 'gauge' });
  const expensesOnly = activeExpenseColumns.map((column) => ({
    column,
    value: num(selected, column),
  }));
  const topCategory = [...expensesOnly].sort((a, b) => b.value - a.value)[0];
  const usciteVista = state.filters.capex ? selected.totaleSpeseVista : selected.totaleUscite;
  monthCard.body.append(
    el('div', { className: 'month-grid' }, [
      el('div', { className: 'gauge-wrap' }, [
        gaugeDiv,
        el('div', {
          className: `net-highlight ${selected.redditoMenoSpese > 0 ? 'up' : 'down'}`,
          text: fmtEur(selected.redditoMenoSpese),
        }),
      ]),
      el('div', {}, [
        el('div', { className: 'metric-grid three' }, [
          metric('Entrate Totali', fmtEur(selected.totaleEntrate), 'Incassato', 'up'),
          metric('Uscite Totali', fmtEur(usciteVista), '- Speso', 'down'),
          metric('Spese in conto capitale (capex)', fmtEur(selected.totaleCapex), 'CAPEX', 'flat'),
        ]),
        el('div', { className: 'critical' }, [
          el('h3', { text: '⚠️ Categoria Critica' }),
          el('p', {
            text: topCategory
              ? `${topCategory.column}: ${fmtEur(topCategory.value)}`
              : 'Nessuna spesa nel mese.',
          }),
          el('div', { className: 'progress' }, [
            el('div', {
              className: 'progress-bar',
              attrs: {
                style: `width:${Math.min(
                  topCategory && selected.totaleEntrate ? topCategory.value / selected.totaleEntrate : 0,
                  1,
                ) * 100}%`,
              },
            }),
          ]),
          el('p', { className: 'muted', text: 'Pressione sul Budget' }),
        ]),
      ]),
    ]),
  );
  addCard('month', monthCard.section);
  charts.gaugeChart(gaugeDiv, selected.risparmioPct);

  // What changed
  const insightCard = card('🔎 Cosa è cambiato', `${refMonthIt} ${selected.Year}, in ordine di effetto in euro.`);
  const insights = buildInsights(asc, asc.indexOf(selected), activeExpenseColumns);
  insightCard.body.append(
    insights.length === 0
      ? el('p', { className: 'muted', text: 'Nessun cambiamento rilevante rispetto alla tua storia recente.' })
      : el(
          'ul',
          { className: 'insights' },
          insights.map((entry) =>
            el('li', { className: `insight ${entry.tone}` }, [
              el('strong', { text: entry.title }),
              el('span', { text: entry.detail }),
            ]),
          ),
        ),
  );
  addCard('insights', insightCard.section);

  // Run-rate
  const runrateCard = card('⚡ Run-rate & KPI (ultimi 12 mesi)', 'Media, mediana e sparkline delle ultime 12 mensilità.');
  const sparkIncome = el('div', { className: 'spark' });
  const sparkExpense = el('div', { className: 'spark' });
  const sparkSavings = el('div', { className: 'spark' });
  const sparkRate = el('div', { className: 'spark' });
  runrateCard.body.append(
    el('div', { className: 'runrate-grid' }, [
      el('div', { className: 'kpi' }, [
        metric('Media Entrate', fmtEur0(runrate.avgIncome), `Mediana ${fmtEur0(runrate.medianIncome)}`),
        sparkIncome,
      ]),
      el('div', { className: 'kpi' }, [
        metric('Media Uscite', fmtEur0(runrate.avgExpense), `Mediana ${fmtEur0(runrate.medianExpense)}`),
        sparkExpense,
      ]),
      el('div', { className: 'kpi' }, [
        metric('Risparmio Medio', fmtEur0(runrate.avgSavings), `Mediana ${fmtEur0(runrate.medianSavings)}`),
        sparkSavings,
      ]),
      el('div', { className: 'kpi' }, [
        metric('Tasso Risparmio', fmtPct(runrate.savingsRate), `Mediana ${fmtPct(runrate.medianSavingsRate)}`),
        sparkRate,
      ]),
    ]),
  );
  addCard('runrate', runrateCard.section);
  const palette = readPalette();
  charts.sparkline(sparkIncome, runrate.incomeSeries, palette.green);
  charts.sparkline(sparkExpense, runrate.expenseSeries, palette.red);
  charts.sparkline(sparkSavings, runrate.netSeries, palette.yellow);
  charts.sparkline(sparkRate, runrate.savingsRateSeries, palette.blue);

  // Stats
  const statsCard = card(
    '📊 Statistiche Patrimonio',
    `Statistiche descrittive su tutto lo storico (${stats.nMonths} mesi) — si aggiornano con i filtri spese.`,
  );
  statsCard.body.append(
    el('div', { className: 'stats-columns' }, [
      el('div', {}, [
        el('h3', { text: '💰 Entrate' }),
        distGrid(stats.income, (value) => fmtEur0(value)),
      ]),
      el('div', {}, [
        el('h3', { text: '💸 Uscite (filtrate)' }),
        distGrid(stats.expense, (value) => fmtEur0(value)),
      ]),
    ]),
    el('div', { className: 'stats-columns' }, [
      el('div', {}, [
        el('h3', { text: '🐷 Risparmio mensile netto' }),
        el('div', { className: 'stat-grid' }, [
          metric('Media', fmtEur0(stats.savings.mean)),
          metric('Mediana', fmtEur0(stats.savings.median)),
          metric('Dev. Std', fmtEur0(stats.savings.std)),
          metric('CV (std/media)', stats.savings.cv === null ? 'n/a' : stats.savings.cv.toFixed(2)),
          metric('Mesi positivi', `${Math.round(stats.savings.positiveMonthsPct)}%`),
          metric('Miglior mese', fmtEur0(stats.savings.bestValue), stats.savings.bestMonth, 'up'),
        ]),
        el('p', {
          className: 'muted',
          text: `Miglior mese: ${stats.savings.bestMonth} — Peggiore: ${stats.savings.worstMonth} (${fmtEur0(stats.savings.worstValue)})`,
        }),
      ]),
      el('div', {}, [
        el('h3', { text: '📈 Tasso Risparmio' }),
        distGrid(stats.savingsRate, (value) => fmtPct(value)),
      ]),
    ]),
    el('div', { className: 'stats-columns' }, [
      el('div', {}, [
        el('h3', { text: '🏦 Patrimonio' }),
        el('div', { className: 'stat-grid' }, [
          metric('Iniziale', fmtEur0(stats.patrimonio.initial)),
          metric('Finale', fmtEur0(stats.patrimonio.final)),
          metric('CAGR', stats.patrimonio.cagr === null ? 'n/a' : fmtPct(stats.patrimonio.cagr * 100, 2)),
          metric('Crescita YoY', stats.patrimonio.yoyGrowthPct === null ? 'n/a' : fmtPct(stats.patrimonio.yoyGrowthPct)),
          metric('Accumulo medio annuo', fmtEur0(stats.patrimonio.avgYearlyAccumulation)),
        ]),
        el('p', {
          className: 'muted',
          text: `CAGR = (fin/iniz)^(12/mesi) − 1.${stats.patrimonio.cagrNote ? ` ${stats.patrimonio.cagrNote}.` : ''}`,
        }),
      ]),
      el('div', {}, [
        el('h3', { text: '⏳ Runway' }),
        el('div', { className: 'stat-grid' }, [
          metric(
            'Mesi di copertura',
            stats.runwayMonths === null ? 'n/a' : stats.runwayMonths.toFixed(1),
          ),
        ]),
        el('p', {
          className: 'muted',
          text: state.filters.investimenti
            ? 'Runway = Patrimonio (gli investimenti sono già esclusi) / Uscite medie mensili. Se ≤ 0 viene mostrato n/a.'
            : 'Runway = (Patrimonio − Totale Investito) / Uscite medie mensili. Se ≤ 0 viene mostrato n/a.',
        }),
      ]),
    ]),
  );
  addCard('stats', statsCard.section);

  // Patrimonio
  const patrimonioCard = card('📈 Evoluzione Patrimonio (con proiezione 12 mesi)');
  const patrimonioDiv = el('div', { className: 'chart' });
  patrimonioCard.body.append(patrimonioDiv);
  addCard('patrimonio', patrimonioCard.section);
  charts.patrimonioChart(patrimonioDiv, asc, forecast.points);

  // Investimenti
  const investCard = card('📈 Andamento Investimenti', 'Cumulativo e flusso mensile.');
  const investDiv = el('div', { className: 'chart' });
  investCard.body.append(investDiv);
  addCard('investments', investCard.section);
  charts.investedCharts(investDiv, asc);


  // Cash flow
  let trendRows = asc.filter((row) => row.DateObj.getTime() <= selected.DateObj.getTime());
  if (windowMonths !== null) trendRows = trendRows.slice(-windowMonths);
  const cashCard = card('🌊 Flusso di Cassa', `${trendRows.length} mensilità visualizzate.`);
  const cashDiv = el('div', { className: 'chart' });
  cashCard.body.append(cashDiv);
  addCard('cashflow', cashCard.section);
  charts.cashflowChart(cashDiv, trendRows, selected.DateStr);

  // Waterfall
  const waterfallRows = expensesOnly
    .filter((entry) => entry.value !== 0)
    .sort((a, b) => b.value - a.value);
  const topExpenses = waterfallRows.slice(0, 6);
  const otherExpenses = waterfallRows.slice(6).reduce((sum, entry) => sum + entry.value, 0);
  const wfLabels = ['Entrate'];
  const wfValues = [selected.totaleEntrate];
  const wfMeasures = ['absolute'];
  for (const entry of topExpenses) {
    wfLabels.push(entry.column);
    wfValues.push(-entry.value);
    wfMeasures.push('relative');
  }
  if (otherExpenses > 0) {
    wfLabels.push('Altre spese');
    wfValues.push(-otherExpenses);
    wfMeasures.push('relative');
  }
  wfLabels.push('Risparmio Netto');
  wfValues.push(0);
  wfMeasures.push('total');
  const waterfallCard = card(`🌊 Flusso del denaro — ${refMonthIt} ${selected.Year}`);
  const windowLabel = windowMonths === null ? 'Tutto lo storico' : `Periodo (${windowMonths} mesi)`;
  const tab = (text: string): HTMLButtonElement =>
    el('button', { className: 'tab', text, attrs: { type: 'button' } });
  const flowTab = tab('Flusso');
  const stepTab = tab('Waterfall');
  const flowPane = el('div', { className: 'tab-pane' });
  const stepPane = el('div', { className: 'tab-pane' });
  const scopeMonth = tab('Mese selezionato');
  const scopePeriod = tab(windowLabel);
  const sankeyDiv = el('div', { className: 'chart' });
  const waterfallDiv = el('div', { className: 'chart' });
  flowPane.append(el('div', { className: 'tab-buttons flow-scope' }, [scopeMonth, scopePeriod]), sankeyDiv);
  stepPane.append(el('p', { className: 'muted', text: 'Mese selezionato' }), waterfallDiv);
  waterfallCard.body.append(el('div', { className: 'tab-buttons' }, [flowTab, stepTab]), flowPane, stepPane);
  addCard('waterfall', waterfallCard.section);

  const showPane = (showFlow: boolean): void => {
    flowTab.classList.toggle('active', showFlow);
    stepTab.classList.toggle('active', !showFlow);
    flowPane.classList.toggle('hidden', !showFlow);
    stepPane.classList.toggle('hidden', showFlow);
    charts.resizeCharts(showFlow ? flowPane : stepPane);
  };
  const showScope = (scope: 'month' | 'period'): void => {
    state.flowScope = scope;
    scopeMonth.classList.toggle('active', scope === 'month');
    scopePeriod.classList.toggle('active', scope === 'period');
    const flow = buildFlow(scope === 'month' ? [selected] : trendRows, INCOME_COLUMNS, activeExpenseColumns);
    if (flow.links.length === 0) {
      charts.purgeCharts(sankeyDiv);
      sankeyDiv.textContent = 'Nessun movimento da mostrare.';
    } else {
      charts.sankeyChart(sankeyDiv, flow);
    }
  };
  flowTab.addEventListener('click', () => showPane(true));
  stepTab.addEventListener('click', () => showPane(false));
  scopeMonth.addEventListener('click', () => showScope('month'));
  scopePeriod.addEventListener('click', () => showScope('period'));
  charts.waterfallChart(waterfallDiv, wfLabels, wfValues, wfMeasures);
  showPane(true);
  showScope(state.flowScope ?? 'month');

  // Breakdown + details
  const breakdownCard = card('🍩 Breakdown Spese e dettaglio');
  const donutDiv = el('div', { className: 'chart' });
  const breakdownData = expensesOnly.filter((entry) => entry.value > 0);
  const detailWrap = el('div', { className: 'detail-tabs' });
  const tabButtons = el('div', { className: 'tab-buttons' });
  const monthTab = el('button', { className: 'tab active', text: 'Mese Selezionato', attrs: { type: 'button' } });
  const periodTab = el('button', {
    className: 'tab',
    text: windowMonths === null ? 'Tutto lo storico' : `Periodo (${windowMonths} mesi)`,
    attrs: { type: 'button' },
  });
  const monthPane = el('div', { className: 'tab-pane' });
  const periodPane = el('div', { className: 'tab-pane hidden' });
  tabButtons.append(monthTab, periodTab);
  detailWrap.append(tabButtons, monthPane, periodPane);
  monthTab.addEventListener('click', () => {
    monthTab.classList.add('active');
    periodTab.classList.remove('active');
    monthPane.classList.remove('hidden');
    periodPane.classList.add('hidden');
  });
  periodTab.addEventListener('click', () => {
    periodTab.classList.add('active');
    monthTab.classList.remove('active');
    periodPane.classList.remove('hidden');
    monthPane.classList.add('hidden');
  });

  const nonZeroMonth = expensesOnly
    .filter((entry) => entry.value !== 0)
    .sort((a, b) => b.value - a.value);
  const positiveMonthTotal = expensesOnly
    .filter((entry) => entry.value > 0)
    .reduce((sum, entry) => sum + entry.value, 0);
  monthPane.append(
    el('p', { className: 'muted', text: 'Top 5 Voci' }),
    simpleTable(
      ['Categoria', 'Importo', '%'],
      nonZeroMonth.slice(0, 5).map((entry) => [
        entry.column,
        fmtEur(entry.value),
        positiveMonthTotal > 0 ? fmtPct((entry.value / positiveMonthTotal) * 100) : '0%',
      ]),
    ),
  );
  if (nonZeroMonth.length > 5) {
    const details = el('details', { className: 'expander' }, [
      el('summary', {
        text: nonZeroMonth.some((entry) => entry.value < 0)
          ? '🔍 Altre Spese e Rimborsi'
          : '🔍 Altre Spese',
      }),
    ]);
    details.append(
      simpleTable(
        ['Categoria', 'Importo', '%'],
        nonZeroMonth.slice(5).map((entry) => [
          entry.column,
          fmtEur(entry.value),
          positiveMonthTotal > 0 ? fmtPct((entry.value / positiveMonthTotal) * 100) : '0%',
        ]),
      ),
    );
    monthPane.append(details);
  }

  const periodSums = activeExpenseColumns.map((column) => ({
    column,
    total: trendRows.reduce((sum, row) => sum + num(row, column), 0),
  }));
  const periodMeans = trendRows.length > 0 ? periodSums.map((entry) => entry.total / trendRows.length) : periodSums.map(() => 0);
  const positivePeriodTotal = periodSums.filter((entry) => entry.total > 0).reduce((sum, entry) => sum + entry.total, 0);
  const periodRows = periodSums
    .map((entry, index) => ({ ...entry, mean: periodMeans[index] ?? 0 }))
    .filter((entry) => entry.total !== 0)
    .sort((a, b) => b.total - a.total);
  periodPane.append(
    el('p', { className: 'muted', text: `Analisi su ${trendRows.length} mensilità` }),
    simpleTable(
      ['Categoria', 'Totale', 'Media Mensile', '% Incidenza'],
      periodRows.map((entry) => [
        entry.column,
        fmtEur(entry.total),
        fmtEur(entry.mean),
        positivePeriodTotal > 0 ? fmtPct((entry.total / positivePeriodTotal) * 100) : '0%',
      ]),
    ),
  );
  breakdownCard.body.append(
    el('div', { className: 'breakdown-grid' }, [
      el('div', {}, [el('h3', { text: 'Ripartizione' }), donutDiv]),
      detailWrap,
    ]),
  );
  addCard('breakdown', breakdownCard.section);
  if (breakdownData.length > 0) {
    charts.donutChart(donutDiv, breakdownData.map((entry) => entry.column), breakdownData.map((entry) => entry.value));
  } else {
    donutDiv.textContent = 'Nessuna spesa positiva nel mese.';
  }

  // Daily transactions
  const monthRef = `${selected.Month} ${selected.Year}`;
  const transactions = state.transactions.filter((row) => row.month_ref === monthRef);
  const txCard = card('🧾 Transazioni Giornaliere', `${transactions.length} transazioni per ${refMonthIt} ${selected.Year}.`);
  if (transactions.length === 0) {
    txCard.body.append(
      el('p', {
        className: 'muted',
        text: 'Nessuna transazione giornaliera per questo mese. Importa un estratto conto in Gestione Mese.',
      }),
    );
    const go = el('button', { className: 'btn', text: 'Vai a Gestione Mese', attrs: { type: 'button' } });
    go.addEventListener('click', () => {
      ctx.state.page = 'month';
      ctx.persist();
      ctx.renderAll();
    });
    txCard.body.append(go);
  } else {
    txCard.body.append(
      simpleTable(
        ['Data', 'Descrizione', 'Categoria', 'Importo'],
        transactions.map((row) => [row.date, row.description, row.category, fmtEur(row.amount)]),
      ),
    );
  }
  addCard('transactions', txCard.section);

  // Benchmark
  const benchmarkCard = card('🎯 Benchmark: Spesa Effettiva vs Budget Pianificato');
  const targetColumns = Object.keys(state.targets).filter((column) =>
    activeExpenseColumns.includes(column),
  );
  if (targetColumns.length === 0) {
    benchmarkCard.body.append(
      el('p', {
        className: 'muted',
        text: 'Nessun target salvato. Imposta i target mensili in Gestione Dati.',
      }),
    );
    const go = el('button', { className: 'btn', text: 'Imposta target', attrs: { type: 'button' } });
    go.addEventListener('click', () => {
      ctx.state.page = 'data';
      ctx.persist();
      ctx.renderAll();
    });
    benchmarkCard.body.append(go);
  } else {
    const actual = targetColumns.map((column) => num(selected, column));
    const target = targetColumns.map((column) => Number(state.targets[column] ?? 0));
    const benchDiv = el('div', { className: 'chart' });
    const deltaDiv = el('div', { className: 'chart' });
    benchmarkCard.body.append(
      el('div', { className: 'two-col' }, [
        el('div', {}, [el('p', { className: 'muted', text: 'Effettivo vs Target' }), benchDiv]),
        el('div', {}, [el('p', { className: 'muted', text: 'Scostamento (verde = sotto budget)' }), deltaDiv]),
      ]),
    );
    addCard('benchmark', benchmarkCard.section);
    charts.benchmarkChart(benchDiv, targetColumns, actual, target, false);
    charts.benchmarkChart(deltaDiv, targetColumns, actual, target, true);
  }
  if (targetColumns.length === 0) addCard('benchmark', benchmarkCard.section);

  // Savings advanced
  const savingsCard = card('🏆 Analisi Risparmio Avanzata');
  const rateDiv = el('div', { className: 'chart' });
  const bestMonths = [...desc]
    .sort((a, b) => b.risparmioPct - a.risparmioPct)
    .slice(0, 3);
  const best = bestMonths[0];
  const avgExpenses = activeExpenseColumns.map((column) => ({
    column,
    mean: asc.reduce((sum, row) => sum + num(row, column), 0) / asc.length,
  }));
  const drivers =
    best !== undefined
      ? activeExpenseColumns
          .map((column) => {
            const average = avgExpenses.find((entry) => entry.column === column)?.mean ?? 0;
            return { column, diff: num(best, column) - average };
          })
          .sort((a, b) => a.diff - b.diff)
          .slice(0, 3)
      : [];
  const incomeDiff =
    best !== undefined
      ? best.totaleEntrate -
        asc.reduce((sum, row) => sum + row.totaleEntrate, 0) / asc.length
      : 0;

  savingsCard.body.append(
    el('div', { className: 'chart' }, [rateDiv]),
    el('div', { className: 'two-col' }, [
      el('div', {}, [
        el('h3', { text: '🌟 Mesi Migliori' }),
        ...bestMonths.map((row, index) =>
          el('div', { className: 'rank' }, [
            el('div', { className: 'rank-value', text: `#${index + 1} ${fmtPct(row.risparmioPct)}` }),
            el('div', {}, [
              el('div', { text: `${MONTHS_IT[row.DateObj.getMonth()]} ${row.Year}` }),
              el('div', { className: 'muted', text: `Netto: ${fmtEur0(row.redditoMenoSpese)}` }),
            ]),
          ]),
        ),
      ]),
      el('div', {}, [
        el('h3', { text: '🔍 Driver di Successo' }),
        best
          ? el('p', {
              text: `Nel mese migliore (${MONTHS_IT[best.DateObj.getMonth()]} ${best.Year}) hai speso meno della media in:`,
            })
          : el('p', { className: 'muted', text: 'Dati insufficienti.' }),
        ...drivers
          .filter((entry) => entry.diff < 0)
          .map((entry) =>
            el('div', { className: 'driver', text: `• ${entry.column}: ${fmtEur0(entry.diff)} rispetto alla media` }),
          ),
        incomeDiff > 0
          ? el('p', { className: 'good', text: `💰 Inoltre, hai guadagnato ${fmtEur0(incomeDiff)} in più della media.` })
          : null,
      ]),
    ]),
  );
  addCard('savings', savingsCard.section);
  charts.savingsRateChart(
    rateDiv,
    asc.map((row) => `${row.DateStr}-01`),
    asc.map((row) => row.risparmioPct),
  );

  // Net savings
  const netCard = card('💶 Risparmio Netto Mensile', 'Barre mensili e media mobile a 6 mesi.');
  const netDiv = el('div', { className: 'chart' });
  netCard.body.append(netDiv);
  addCard('net-savings', netCard.section);
  charts.netChart(
    netDiv,
    asc.map((row) => `${row.DateStr}-01`),
    asc.map((row) => row.redditoMenoSpese),
    rollingMean(asc.map((row) => row.redditoMenoSpese), 6),
  );

  // Heatmap
  const heatCard = card('🗓️ Heatmap Spese Mensili (Anno × Mese)');
  const heatDiv = el('div', { className: 'chart' });
  heatCard.body.append(heatDiv);
  addCard('heatmap', heatCard.section);
  const years = [...new Set(asc.map((row) => row.Year))].sort((a, b) => a - b);
  const matrix = years.map((year) => {
    const rowValues: (number | null)[] = [];
    for (let month = 1; month <= 12; month += 1) {
      const row = asc.find((item) => item.Year === year && item.MonthNum === month);
      rowValues.push(row ? row.totaleUscite : null);
    }
    return rowValues;
  });
  charts.heatmapChart(heatDiv, years.map(String), matrix);

  // Trend categories
  const trendCard = card('📊 Trend Spese per Categoria', 'Top 5 categorie + Altro.');
  const trendDiv = el('div', { className: 'chart' });
  trendCard.body.append(trendDiv);
  addCard('category-trend', trendCard.section);
  const totals = activeExpenseColumns.map((column) => ({
    column,
    total: asc.reduce((sum, row) => sum + num(row, column), 0),
  }));
  const topColumns = [...totals].sort((a, b) => b.total - a.total).slice(0, 5).map((entry) => entry.column);
  const otherColumns = activeExpenseColumns.filter((column) => !topColumns.includes(column));
  const series = topColumns.map((column) => ({
    name: column,
    values: asc.map((row) => num(row, column)),
  }));
  if (otherColumns.length > 0) {
    series.push({
      name: 'Altro',
      values: asc.map((row) => otherColumns.reduce((sum, column) => sum + num(row, column), 0)),
    });
  }
  charts.trendCategoriesChart(
    trendDiv,
    asc.map((row) => `${row.DateStr}-01`),
    series,
  );

  // YoY
  const yoyCard = card(`🔁 Confronto Anno su Anno — ${refMonthIt}`);
  const yoyDiv = el('div', { className: 'chart' });
  yoyCard.body.append(yoyDiv);
  addCard('yoy', yoyCard.section);
  const targetYears = [selected.Year - 2, selected.Year - 1, selected.Year];
  const yoyRows = asc
    .filter((row) => row.Month === selected.Month && targetYears.includes(row.Year))
    .sort((a, b) => a.Year - b.Year);
  charts.yoyChart(
    yoyDiv,
    yoyRows.map((row) => `${row.Month} ${row.Year}`),
    yoyRows.map((row) => row.totaleEntrate),
    yoyRows.map((row) => row.totaleUscite),
    yoyRows.map((row) => row.redditoMenoSpese),
  );

  applyCardOrder(cardsHost, sections, mergeCardOrder(state.dashboardOrder, DASHBOARD_CARD_IDS));
  enableCardDrag(cardsHost, ctx);
}

function applyCardOrder(
  host: HTMLElement,
  sections: ReadonlyMap<string, HTMLElement>,
  order: readonly string[],
): void {
  for (const id of order) {
    const section = sections.get(id);
    if (section) host.append(section);
  }
}

function enableCardDrag(host: HTMLElement, ctx: UiContext): void {
  let draggedId: string | null = null;
  const cardOf = (target: EventTarget | null): HTMLElement | null => {
    if (!(target instanceof Element)) return null;
    const section = target.closest<HTMLElement>('section.card[data-card-id]');
    return section && section.parentElement === host ? section : null;
  };
  const clearIndicators = (): void => {
    for (const node of host.querySelectorAll('.drop-before, .drop-after')) {
      node.classList.remove('drop-before', 'drop-after');
    }
  };
  const dropTarget = (event: DragEvent): { section: HTMLElement; position: DropPosition } | null => {
    const section = cardOf(event.target);
    if (!section || section.dataset.cardId === draggedId) return null;
    const rect = section.getBoundingClientRect();
    return { section, position: event.clientY < rect.top + rect.height / 2 ? 'before' : 'after' };
  };

  host.addEventListener('dragstart', (event) => {
    const target = event.target;
    if (!(target instanceof Element) || !target.classList.contains('card-drag')) return;
    const section = cardOf(target);
    const id = section?.dataset.cardId;
    if (!section || !id) return;
    draggedId = id;
    host.classList.remove('enter');
    section.classList.add('dragging');
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', id);
      event.dataTransfer.setDragImage(section, 24, 16);
    }
  });
  host.addEventListener('dragover', (event) => {
    if (!draggedId) return;
    const target = dropTarget(event);
    clearIndicators();
    if (!target) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    target.section.classList.add(target.position === 'before' ? 'drop-before' : 'drop-after');
  });
  host.addEventListener('dragleave', (event) => {
    const next = event.relatedTarget;
    if (!(next instanceof Node) || !host.contains(next)) clearIndicators();
  });
  host.addEventListener('drop', (event) => {
    const dragged = draggedId;
    if (!dragged) return;
    const target = dropTarget(event);
    clearIndicators();
    const targetId = target?.section.dataset.cardId;
    if (!target || !targetId) return;
    event.preventDefault();
    const cards = [...host.querySelectorAll<HTMLElement>(':scope > section.card[data-card-id]')];
    const byId = new Map(cards.map((section) => [section.dataset.cardId ?? '', section]));
    const next = moveCard(
      cards.map((section) => section.dataset.cardId ?? ''),
      dragged,
      targetId,
      target.position,
    );
    applyCardOrder(host, byId, next);
    ctx.state.dashboardOrder = next;
    ctx.post({ type: 'saveDashboardOrder', order: next });
    const moved = byId.get(dragged);
    if (moved) charts.resizeCharts(moved);
  });
  host.addEventListener('dragend', () => {
    clearIndicators();
    for (const node of host.querySelectorAll('.dragging')) node.classList.remove('dragging');
    draggedId = null;
  });
}

function simpleTable(headers: readonly string[], rows: readonly (readonly string[])[]): HTMLElement {
  const table = el('table', { className: 'data-table' });
  const head = el('thead');
  const headRow = el('tr');
  for (const header of headers) headRow.append(el('th', { text: header }));
  head.append(headRow);
  const body = el('tbody');
  for (const row of rows) {
    const tr = el('tr');
    for (const cell of row) tr.append(el('td', { text: cell }));
    body.append(tr);
  }
  table.append(head, body);
  return table;
}

export function selectedDerived(ctx: UiContext): DerivedRow[] {
  const calculated = calculateMetrics(ctx.state.rows);
  const disabled: string[] = [];
  if (!ctx.state.filters.investimenti) disabled.push('Investimenti');
  if (!ctx.state.filters.straordinarie) disabled.push('Spese Straordinarie');
  const filtered = applyOptionalExpenseFilter(
    calculated.rows,
    calculated.expenseColumns,
    disabled,
    ctx.state.filters.capex,
  );
  return prepareTimeseries(filtered.rows).asc;
}

export function formatWindowLabel(window: TimeWindow): string {
  return window === 'All' ? 'tutto lo storico' : `${window} mesi`;
}
