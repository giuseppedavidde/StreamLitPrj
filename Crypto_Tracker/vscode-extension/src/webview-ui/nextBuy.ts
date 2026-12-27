/** Where the next euros go. */
import { allocate } from '../core/allocation';
import type { AppState, WebviewMessage } from '../types';
import { clear, el } from './dom';
import { eur, multiplier, price } from './format';

export function createNextBuy(post: (message: WebviewMessage) => void): { root: HTMLElement; render(state: AppState): void } {
  let state: AppState | null = null;
  let choice: { budget: number; symbols: Set<string> } | null = null;
  const budget = el('input', { attrs: { type: 'number', min: '10', step: '50', name: 'budget' } });
  const assets = el('fieldset', { className: 'assets' }, [el('legend', { text: 'Asset da acquistare' })]);
  const boxes = new Map<string, { label: HTMLElement; input: HTMLInputElement }>();
  const bar = el('div', { className: 'stack', attrs: { role: 'img' } });
  const lines = el('ul', { className: 'buys' });
  const note = el('p', { className: 'muted' });
  const root = el('section', { className: 'next-buy' }, [
    el('h2', { text: 'Prossimo acquisto' }),
    el('div', { className: 'controls' }, [el('label', { className: 'field budget' }, ['Budget in euro', budget]), assets]),
    bar, lines, note,
  ]);

  const save = (): void => {
    post({ type: 'setDca', budget: choice!.budget, symbols: [...choice!.symbols] });
    draw();
  };
  budget.addEventListener('input', () => {
    const value = Number(budget.value);
    if (!choice || !(value >= 10)) return;
    choice.budget = value;
    save();
  });

  function draw(): void {
    if (!state || !choice) return;
    const signals = new Map(state.signals.map((signal) => [signal.symbol, signal]));
    const selected = state.rows.filter((row) => choice!.symbols.has(row.symbol));
    const result = allocate(choice.budget, selected.map((row) => ({
      symbol: row.symbol,
      multiplier: signals.get(row.symbol)?.multiplier ?? 1,
      price: row.price ?? signals.get(row.symbol)?.lastClose ?? null,
      shares: row.shares,
      invested: row.invested,
    })));
    const total = result.reduce((sum, line) => sum + line.eur, 0);
    const bought = result.filter((line) => line.eur > 0);
    clear(bar);
    bar.hidden = bought.length === 0;
    bar.setAttribute('aria-label', `Ripartizione: ${bought.map((line) => `${line.symbol} ${eur(line.eur, 2)}`).join(', ')}`);
    bought.forEach((line, index) => {
      const share = line.eur / total;
      const segment = el('span', { className: 'segment', title: `${line.symbol} ${eur(line.eur, 2)}` }, [
        el('span', { className: `fill shade-${index % 3}` }),
        el('span', { className: 'segment-label', text: share >= 0.12 ? line.symbol : '' }),
      ]);
      segment.style.setProperty('flex-grow', String(share));
      bar.append(segment);
    });
    clear(lines);
    for (const line of result) {
      const signal = signals.get(line.symbol);
      lines.append(el('li', { dataset: { symbol: line.symbol } }, [
        el('strong', { className: 'symbol', text: line.symbol }),
        el('span', { className: 'euro', text: eur(line.eur, 2) }),
        el('span', { className: 'multiplier', text: multiplier(line.multiplier), title: 'Moltiplicatore Smart DCA' }),
        el('span', { className: 'signals', text: (signal?.signals ?? ['Dati insufficienti: peso neutro']).join(' · ') }),
        el('span', {
          className: 'average',
          text: line.eur > 0 && line.avgAfter !== null
            ? `Costo medio ${price(line.avgBefore)} → ${price(line.avgAfter)}`
            : line.reason ?? `Costo medio ${price(line.avgBefore)}`,
        }),
      ]));
    }
    const none = selected.length > 0 && result.every((line) => line.multiplier <= 0);
    note.textContent = selected.length === 0 ? 'Seleziona almeno un asset.'
      : none ? 'Nessun acquisto consigliato ora. Commissioni escluse.' : 'Commissioni escluse.';
  }

  return {
    root,
    render(next) {
      state = next;
      const editing = document.activeElement === budget;
      choice = { budget: editing && choice ? choice.budget : next.dca.budget, symbols: new Set(next.dca.symbols) };
      if (!editing) budget.value = String(choice.budget);
      for (const row of next.rows) {
        let box = boxes.get(row.symbol);
        if (!box) {
          const input = el('input', { attrs: { type: 'checkbox', value: row.symbol } });
          input.addEventListener('change', () => {
            if (input.checked) choice!.symbols.add(row.symbol);
            else choice!.symbols.delete(row.symbol);
            save();
          });
          box = { input, label: el('label', { className: 'check' }, [input, row.symbol]) };
          boxes.set(row.symbol, box);
          assets.append(box.label);
        }
        box.input.checked = choice.symbols.has(row.symbol);
      }
      for (const [symbol, box] of boxes) {
        if (next.rows.some((row) => row.symbol === symbol)) continue;
        box.label.remove();
        boxes.delete(symbol);
      }
      root.hidden = next.rows.length === 0;
      draw();
    },
  };
}
