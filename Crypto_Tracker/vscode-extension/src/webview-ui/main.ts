/** Builds the page once. Each new state updates the sections in place. */
import type { AppState, HostMessage, ProblemAction, WebviewMessage } from '../types';
import { createAiSettings } from './aiSettings';
import { clear, el } from './dom';
import { eur, moment, percent } from './format';
import { createHistory } from './historyLine';
import { createLedger } from './ledger';
import { createNextBuy } from './nextBuy';
import { createReport } from './report';
import { createRuler } from './ruler';
import type { UiTransport } from './transport';

const ACTIONS: Record<ProblemAction, [string, WebviewMessage]> = {
  selectEnv: ['Seleziona il file .env', { type: 'selectEnv' }],
  openSettings: ['Apri le impostazioni', { type: 'openSettings' }],
  pull: ['Scarica di nuovo', { type: 'pull' }],
  openLocal: ['Apri un CSV locale', { type: 'openLocal' }],
  refresh: ['Riprova con i prezzi', { type: 'refresh' }],
};

const SOURCES: Record<AppState['source'], string> = {
  github: 'Dati da GitHub', cache: 'Copia salvata', local: 'File locale', none: 'Nessun dato',
};

function summarySentence(state: AppState): string {
  const { totals, rows } = state;
  if (rows.length === 0) return 'Scarica il file da GitHub per vedere il portafoglio.';
  const missing = totals.excluded.length ? ` Senza prezzo o importo, fuori dal totale: ${totals.excluded.join(', ')}.` : '';
  if (totals.excluded.length === rows.length) return `In attesa dei prezzi.${missing}`;
  const change = totals.gainPct === null ? ''
    : `: ${percent(Math.abs(totals.gainPct))} ${totals.gain < 0 ? 'sotto il' : 'sopra il'} costo`;
  return `Hai investito ${eur(totals.invested)}, oggi valgono ${eur(totals.value)}${change}.${missing}`;
}

export function startUi(transport: UiTransport, surface: 'sidebar' | 'panel'): void {
  const post = (message: WebviewMessage): void => transport.post(message);
  const button = (text: string, message: WebviewMessage, className = ''): HTMLButtonElement => {
    const node = el('button', { text, className, attrs: { type: 'button' } });
    node.addEventListener('click', () => post(message));
    return node;
  };

  const source = el('p', { className: 'source', attrs: { 'aria-live': 'polite' } });
  const pull = button('Scarica', { type: 'pull' });
  const push = button('Invia', { type: 'push' });
  const refresh = button('Aggiorna prezzi', { type: 'refresh' });
  const local = button('Apri un CSV locale', { type: 'openLocal' }, 'link');
  const problem = el('div', { className: 'problem', attrs: { role: 'alert' } });
  const header = el('header', {}, [source, el('div', { className: 'actions' }, [pull, push, refresh, local]), problem]);
  const summary = el('p', { className: 'summary' });
  const ruler = createRuler(surface === 'panel');
  const toasts = el('div', { className: 'toasts', attrs: { 'aria-live': 'polite' } });

  const root = document.getElementById('root')!;
  clear(root);
  root.append(header, summary, ruler.root);

  const panel = surface === 'panel'
    ? { next: createNextBuy(post), history: createHistory(), ledger: createLedger(post), report: createReport(post), ai: createAiSettings(post) }
    : null;
  const count = el('p', { className: 'pending-count' });
  if (panel) root.append(panel.next.root, panel.history.root, panel.ledger.root, panel.report.root, panel.ai.root);
  else root.append(count, button('Apri dashboard', { type: 'openPanel' }, 'primary'));
  root.append(toasts);

  const render = (state: AppState): void => {
    const when = state.pulledAt ? `, scaricati il ${moment(state.pulledAt)}` : '';
    const prices = state.pricesAt ? ` Prezzi del ${moment(state.pricesAt)}.` : '';
    source.textContent = state.busy ?? `${SOURCES[state.source]}${when}.${prices}`;
    source.title = `${state.repository}/${state.path}`;
    pull.disabled = Boolean(state.busy);
    push.disabled = !state.canPush;
    refresh.disabled = Boolean(state.busy) || state.source === 'none';
    local.hidden = state.source !== 'none';
    clear(problem);
    problem.hidden = !state.problem;
    if (state.problem) {
      const action = state.problem.action ? ACTIONS[state.problem.action] : null;
      problem.append(el('span', { text: state.problem.message }));
      if (action) problem.append(button(action[0], action[1]));
      // A second way in while GitHub does not work.
      local.hidden = state.problem.action === 'openLocal';
    }
    summary.textContent = summarySentence(state);
    ruler.render(state.rows, state.dustPercent);
    ruler.root.hidden = state.rows.length === 0;
    const pending = state.operations.length;
    count.textContent = pending === 1 ? '1 modifica da inviare.' : `${pending} modifiche da inviare.`;
    count.hidden = pending === 0;
    if (panel) {
      panel.next.render(state);
      panel.history.render(state);
      panel.ledger.render(state);
      panel.report.render(state);
      panel.ai.render(state);
    }
  };

  transport.onMessage((message: HostMessage) => {
    if (message.type === 'state') render(message.state);
    else if (message.type === 'chunk') panel?.report.chunk(message.target, message.text);
    else if (message.type === 'toast') {
      if (message.level === 'success') panel?.ledger.added();
      const toast = el('p', { className: `toast ${message.level}`, text: message.message });
      toasts.append(toast);
      setTimeout(() => toast.remove(), 7000);
    } else if (message.type === 'focus') {
      const target = document.getElementById(message.section);
      target?.scrollIntoView?.({ block: 'start' });
      target?.querySelector<HTMLElement>('input, button')?.focus();
    }
  });
  post({ type: 'ready' });
}
