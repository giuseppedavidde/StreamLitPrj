/** Transactions, Bitpanda import and pending changes. */
import type { AppState, WebviewMessage } from '../types';
import { clear, el } from './dom';
import { createImportPreview } from './importPreview';

const today = (): string => new Date().toLocaleDateString('sv-SE');
const button = (text: string, onClick: () => void, className = ''): HTMLButtonElement => {
  const node = el('button', { text, className, attrs: { type: 'button' } });
  node.addEventListener('click', onClick);
  return node;
};

export function createLedger(post: (message: WebviewMessage) => void): {
  root: HTMLElement; render(state: AppState): void; added(): void;
} {
  const symbols = el('datalist', { attrs: { id: 'symbols' } });
  const symbol = el('input', { attrs: { name: 'symbol', list: 'symbols', required: '', maxlength: '15', autocomplete: 'off' } });
  const kind = el('select', { attrs: { name: 'kind' } }, [
    el('option', { text: 'Acquisto', attrs: { value: 'buy' } }),
    el('option', { text: 'Vendita', attrs: { value: 'sell' } }),
    el('option', { text: 'Ricompensa di staking', attrs: { value: 'staking' } }),
  ]);
  const invested = el('input', { attrs: { name: 'invested', type: 'number', min: '0', step: 'any' } });
  const quantity = el('input', { attrs: { name: 'quantity', type: 'number', min: '0', step: 'any', required: '' } });
  const date = el('input', { attrs: { name: 'date', type: 'date' } });
  date.value = today();
  const field = (label: string, control: HTMLElement): HTMLElement => el('label', { className: 'field' }, [label, control]);
  const form = el('form', { className: 'transaction' }, [
    field('Simbolo', symbol), field('Tipo', kind), field('Importo in euro', invested), field('Quantità', quantity), field('Data', date),
    el('button', { text: 'Aggiungi alle modifiche', attrs: { type: 'submit' } }), symbols,
  ]);
  let submitted = false;
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const sign = kind.value === 'sell' ? -1 : 1;
    submitted = true;
    post({
      type: 'addTransaction', symbol: symbol.value.trim().toUpperCase(), invested: sign * Number(invested.value),
      quantity: sign * Number(quantity.value), staking: kind.value === 'staking', date: date.value,
    });
  });

  const preview = createImportPreview(post);
  const list = el('ul', { className: 'operations' });
  const diff = el('ul', { className: 'changes' });
  const push = button('Invia a GitHub', () => post({ type: 'push' }), 'primary');
  const hint = el('p', { className: 'muted' });
  const pending = el('div', { className: 'pending' }, [
    el('h3', { text: 'Modifiche da inviare' }), list, el('h3', { text: 'Righe che cambiano' }), diff,
    el('div', { className: 'actions' }, [push]), hint,
  ]);
  const root = el('section', { className: 'ledger', attrs: { id: 'transaction' } }, [
    el('h2', { text: 'Transazioni' }),
    form,
    el('div', { className: 'actions', attrs: { id: 'import' } }, [button('Importa CSV Bitpanda', () => post({ type: 'importPick' }))]),
    preview.root,
    pending,
  ]);

  return {
    root,
    added() {
      if (!submitted) return;
      submitted = false;
      invested.value = '';
      quantity.value = '';
    },
    render(state) {
      clear(symbols);
      symbols.append(...state.rows.map((row) => el('option', { attrs: { value: row.symbol } })));
      preview.render(state);
      clear(list);
      list.append(...state.operations.map((operation) => el('li', {}, [
        el('span', { text: operation.label }),
        button('Annulla', () => post({ type: 'undoOperation', id: operation.id }), 'link'),
        operation.error ? el('span', { className: 'warning', text: operation.error }) : null,
      ])));
      clear(diff);
      diff.append(...state.changes.map((change) => el('li', {}, [
        el('strong', { text: change.isNew ? `${change.symbol} (nuovo)` : change.symbol }),
        ...change.cells.map((cell) => el('span', { text: `${cell.column}: ${cell.before || '—'} → ${cell.after}` })),
      ])));
      pending.hidden = state.operations.length === 0;
      push.disabled = !state.canPush;
      hint.textContent = state.source === 'local' ? 'Per inviare, scarica prima il file da GitHub.' : '';
    },
  };
}
