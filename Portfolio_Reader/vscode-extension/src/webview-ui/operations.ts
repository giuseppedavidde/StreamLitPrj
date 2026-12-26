import { BROKERS, CURRENCIES, type Broker, type Currency, type TransactionInput } from '../core/portfolio';
import type { UiContext } from './context';
import { card, openCsvButton, table } from './dashboard';
import { clear, el } from './dom';

const NEW_TICKER = '__new__';

// The draft stays here, so that a new render does not clear the form.
const draft = {
  ticker: '',
  newTicker: '',
  broker: BROKERS[0]! as Broker,
  currency: 'EUR' as Currency,
  mode: 'delta' as TransactionInput['mode'],
  side: 'Buy' as TransactionInput['side'],
  shares: '',
  price: '',
  date: new Date().toLocaleDateString('sv-SE'),
};
let pending = false;

export function settleTransaction(ok: boolean): void {
  pending = false;
  if (ok) {
    draft.shares = '';
    draft.price = '';
  }
}

function field(label: string, control: HTMLElement): HTMLElement {
  return el('label', { className: 'field' }, [el('span', { text: label }), control]);
}

function select(
  name: string,
  options: readonly (readonly [value: string, label: string])[],
  value: string,
  onInput: (value: string) => void,
): HTMLSelectElement {
  const node = el('select', { className: 'control', attrs: { name } });
  for (const [optionValue, label] of options) {
    const option = el('option', { text: label });
    option.value = optionValue;
    node.append(option);
  }
  node.value = value;
  node.addEventListener('input', () => onInput(node.value));
  return node;
}

function input(attrs: Record<string, string>, value: string, onInput: (value: string) => void): HTMLInputElement {
  const node = el('input', { className: 'control', attrs });
  node.value = value;
  node.addEventListener('input', () => onInput(node.value));
  return node;
}

export function renderOperations(root: HTMLElement, ctx: UiContext): void {
  clear(root);
  const { portfolio } = ctx.state;
  root.append(
    el('div', { className: 'page-head' }, [
      el('div', {}, [
        el('h1', { text: '➕ Operazioni' }),
        el('p', { className: 'muted', text: 'Acquisti, vendite e correzioni del portafoglio.' }),
      ]),
    ]),
  );
  if (portfolio.error) root.append(el('div', { className: 'alert error', text: portfolio.error }));
  if (!portfolio.filePath || portfolio.error) {
    root.append(openCsvButton(ctx));
    return;
  }

  const rerender = (): void => ctx.renderMain();
  const absolute = draft.mode === 'absolute';
  if (draft.ticker !== NEW_TICKER && !portfolio.tickers.includes(draft.ticker)) draft.ticker = '';

  const fields: HTMLElement[] = [
    field('Seleziona Ticker', select(
      'ticker',
      [['', '-- Seleziona --'], ...portfolio.tickers.map((ticker) => [ticker, ticker] as const), [NEW_TICKER, '➕ NUOVO TICKER']],
      draft.ticker,
      (value) => {
        draft.ticker = value;
        rerender();
      },
    )),
  ];
  if (draft.ticker === NEW_TICKER) {
    fields.push(field('Nuovo Ticker (es. VWCE.DE)', input({ type: 'text', name: 'newTicker' }, draft.newTicker, (value) => {
      draft.newTicker = value;
    })));
  }
  fields.push(
    field('Broker', select('broker', BROKERS.map((name) => [name, name] as const), draft.broker, (value) => {
      draft.broker = value as Broker;
    })),
    field('Valuta Transazione', select('currency', CURRENCIES.map((name) => [name, name] as const), draft.currency, (value) => {
      draft.currency = value as Currency;
      rerender();
    })),
    field('Modalità', select('mode', [['delta', 'Delta (Buy/Sell)'], ['absolute', 'Assoluto (Set)']], draft.mode, (value) => {
      draft.mode = value as TransactionInput['mode'];
      rerender();
    })),
  );
  if (!absolute) {
    fields.push(field('Tipo', select('side', [['Buy', 'Buy'], ['Sell', 'Sell']], draft.side, (value) => {
      draft.side = value as TransactionInput['side'];
    })));
  }
  fields.push(
    field(absolute ? 'Totale Shares' : 'Quote (Shares)', input({ type: 'number', name: 'shares', min: '0', step: 'any', placeholder: '0' }, draft.shares, (value) => {
      draft.shares = value;
    })),
    field(
      absolute ? `Prezzo Medio (${draft.currency})` : `Prezzo per Quota (${draft.currency})`,
      input({ type: 'number', name: 'price', min: '0', step: 'any', placeholder: '0.00' }, draft.price, (value) => {
        draft.price = value;
      }),
    ),
    field('Data Transazione', input({ type: 'date', name: 'date' }, draft.date, (value) => {
      draft.date = value;
    })),
  );

  const submit = el('button', { className: 'btn primary', text: 'Aggiungi / Aggiorna', attrs: { type: 'button' } });
  submit.disabled = pending;
  submit.addEventListener('click', () => {
    pending = true;
    submit.disabled = true;
    ctx.post({
      type: 'transaction',
      input: {
        symbol: draft.ticker === NEW_TICKER ? draft.newTicker.trim().toUpperCase() : draft.ticker,
        broker: draft.broker,
        currency: draft.currency,
        mode: draft.mode,
        side: absolute ? 'Buy' : draft.side,
        shares: Number(draft.shares),
        price: Number(draft.price),
        date: draft.date,
      },
    });
  });

  const form = card('➕ Aggiungi transazione');
  form.body.append(el('div', { className: 'form-grid' }, fields), el('div', { className: 'button-row' }, [submit]));
  if (ctx.state.platform === 'web') {
    form.body.append(el('p', { className: 'hint', text: 'Il salvataggio crea un commit nel repository privato.' }));
  }
  const raw = card('📄 Portafoglio (CSV)', 'Sola lettura.');
  raw.body.append(table(portfolio.columns, portfolio.rows));
  root.append(form.section, raw.section);
}
