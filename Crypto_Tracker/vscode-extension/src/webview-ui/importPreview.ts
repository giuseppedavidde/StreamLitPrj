/** Preview of a Bitpanda import: nothing changes before the user confirms. */
import type { ImportChange } from '../core/bitpandaImport';
import type { AppState, WebviewMessage } from '../types';
import { clear, el } from './dom';
import { amount, eur } from './format';

const describe = (value: ImportChange['before'] | ImportChange['after']): string =>
  value === null ? 'nuovo'
    : `${value.shares === null ? 'n/d' : amount(value.shares)} · ${value.invested === null ? 'n/d' : eur(value.invested, 2)}`;

export function createImportPreview(post: (message: WebviewMessage) => void): { root: HTMLElement; render(state: AppState): void } {
  const root = el('div', { className: 'import-preview' });
  let key = '';
  return {
    root,
    render(state) {
      const plan = state.importPlan;
      root.hidden = !plan;
      const next = plan ? JSON.stringify(plan) : '';
      // The same plan keeps the check boxes of the user.
      if (next === key) return;
      key = next;
      clear(root);
      if (!plan) return;
      const boxes = plan.changes.map((change) => {
        const input = el('input', { attrs: { type: 'checkbox', value: change.symbol } });
        input.checked = change.preselected;
        return input;
      });
      const apply = el('button', { className: 'primary', text: 'Aggiungi le righe selezionate', attrs: { type: 'button' } });
      apply.addEventListener('click', () => post({ type: 'importApply', symbols: boxes.filter((box) => box.checked).map((box) => box.value) }));
      const cancel = el('button', { text: 'Annulla importazione', attrs: { type: 'button' } });
      cancel.addEventListener('click', () => post({ type: 'importCancel' }));
      root.append(
        el('h3', { text: `Anteprima di ${plan.fileName}` }),
        el('p', { className: 'muted', text: 'Quantità e investito, prima e dopo.' }),
        ...plan.warnings.map((text) => el('p', { className: 'warning', text })),
        el('ul', { className: 'changes' }, plan.changes.map((change, i) => el('li', {}, [
          el('label', { className: 'check' }, [boxes[i]!, el('strong', { text: change.symbol })]),
          el('span', { text: `${describe(change.before)} → ${describe(change.after)}` }),
          change.note ? el('span', { className: 'warning', text: change.note }) : null,
        ]))),
        el('div', { className: 'actions' }, [apply, cancel]),
      );
    },
  };
}
