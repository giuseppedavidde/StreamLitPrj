/** Options of the dashboard, grouped by expiry. Broker data goes into the DOM as text only. */
import type { EvaluatedOption } from '../core/options';
import { el, fmtEur, fmtPct } from './dom';

const COLUMNS = ['Contratto', 'Posizione', 'Prezzo', 'Costo', 'Valore', 'Guadagno'];
const SOON_DAYS = 7;

const isoDay = (value: string, options: Intl.DateTimeFormatOptions = {}): string =>
  new Date(`${value}T00:00:00Z`).toLocaleDateString('it-IT', { ...options, timeZone: 'UTC' });
const money = (value: number | null): string => (value === null ? 'n/d' : fmtEur(value));

function summaryLine(options: readonly EvaluatedOption[]): string {
  const open = options.filter((option) => !option.expired && option.value !== null);
  const total = (list: readonly EvaluatedOption[], key: 'value' | 'gain'): number =>
    list.reduce((sum, option) => sum + (option[key] ?? 0), 0);
  const gains = open.filter((option) => option.gain !== null);
  return [
    `Valore netto ${fmtEur(total(open, 'value'))}`,
    `comprate ${fmtEur(total(open.filter((option) => option.contracts > 0), 'value'))}`,
    `vendute ${fmtEur(total(open.filter((option) => option.contracts < 0), 'value'))}`,
    `guadagno ${gains.length > 0 ? fmtEur(total(gains, 'gain')) : 'n/d'}`,
  ].join(' · ');
}

function expiryRow(option: EvaluatedOption): HTMLElement {
  const days = option.daysToExpiry;
  const when = option.expired ? 'scaduta, esclusa dai totali'
    : days === 0 ? 'scade oggi' : days === 1 ? 'scade domani' : `tra ${days} giorni`;
  const tone = option.expired ? ' expired' : days <= SOON_DAYS ? ' soon' : '';
  const date = isoDay(option.expiry, { day: 'numeric', month: 'long', year: 'numeric' });
  return el('tr', { className: `expiry${tone}` }, [
    el('th', { text: `${date} · ${when}`, attrs: { colspan: '6', scope: 'rowgroup' } }),
  ]);
}

function optionRow(option: EvaluatedOption): HTMLElement {
  const cell = (column: number, content: string | HTMLElement, className = ''): HTMLElement => {
    const attrs = { 'data-label': COLUMNS[column]! };
    return typeof content === 'string'
      ? el('td', { text: content, className, attrs })
      : el('td', { className, attrs }, [content]);
  };
  const price = option.price === null ? 'n/d' : el('div', {}, [
    `${option.price.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 4 })} ${option.currency}`,
    el('span', {
      className: 'muted',
      text: `${option.priceSource === 'yahoo' ? 'Yahoo' : 'IBKR'}, ${option.priceDate ? isoDay(option.priceDate) : 'data non nota'}`,
    }),
  ]);
  const gain = option.gain === null ? 'n/d'
    : `${fmtEur(option.gain)}${option.gainPct === null ? '' : ` (${fmtPct(option.gainPct)})`}`;
  const tone = option.gain === null || option.gain === 0 ? '' : option.gain > 0 ? 'up' : 'down';
  const type = option.right === 'C' ? 'Call' : 'Put';
  return el('tr', {}, [
    cell(0, `${option.underlying} ${type} ${option.strike.toLocaleString('it-IT')} ${option.currency}`),
    cell(1, `${option.contracts < 0 ? 'Venduta' : 'Comprata'} ${Math.abs(option.contracts)} × ${option.multiplier}`),
    cell(2, price),
    cell(3, money(option.invested)),
    cell(4, money(option.value)),
    cell(5, gain, tone),
  ]);
}

/** `options` is ordered by expiry. */
export function renderOptions(options: readonly EvaluatedOption[]): HTMLElement {
  const groups = new Map<string, EvaluatedOption[]>();
  for (const option of options) {
    const group = groups.get(option.expiry);
    if (group) group.push(option);
    else groups.set(option.expiry, [option]);
  }
  return el('section', { className: 'options', attrs: { 'aria-labelledby': 'options-title' } }, [
    el('h2', { text: 'Opzioni', attrs: { id: 'options-title' } }),
    el('p', { text: summaryLine(options) }),
    options.some((option) => !option.expired && option.contracts < 0)
      ? el('p', { className: 'muted', text: 'Le opzioni vendute hanno valore negativo: è il costo per richiuderle oggi.' })
      : null,
    el('table', { className: 'options-table' }, [
      el('thead', {}, [el('tr', {}, COLUMNS.map((text) => el('th', { text, attrs: { scope: 'col' } })))]),
      ...[...groups.values()].map((list) => el('tbody', {}, [expiryRow(list[0]!), ...list.map(optionRow)])),
    ]),
  ]);
}
