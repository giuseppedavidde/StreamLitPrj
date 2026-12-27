/** AI report and follow-up questions. */
import type { AppState, WebviewMessage } from '../types';
import { clear, el, markdownToHtml } from './dom';

export function createReport(post: (message: WebviewMessage) => void): {
  root: HTMLElement; render(state: AppState): void; chunk(target: 'report' | 'chat', text: string): void;
} {
  let report = '';
  let answer = '';
  let lastAnswer: HTMLElement | null = null;
  const generate = el('button', { className: 'primary', text: 'Genera report', attrs: { type: 'button' } });
  generate.addEventListener('click', () => post({ type: 'report' }));
  const status = el('p', { className: 'muted', attrs: { 'aria-live': 'polite' } });
  const output = el('div', { className: 'markdown report-text' });
  const chat = el('div', { className: 'chat' });
  const question = el('input', { attrs: { name: 'question', autocomplete: 'off' } });
  const reset = el('button', { text: 'Pulisci domande', attrs: { type: 'button' } });
  reset.addEventListener('click', () => post({ type: 'chatClear' }));
  const form = el('form', { className: 'ask' }, [
    el('label', { className: 'field' }, ['Domanda sul report', question]),
    el('button', { text: 'Chiedi', attrs: { type: 'submit' } }), reset,
  ]);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const text = question.value.trim();
    if (!text) return;
    post({ type: 'ask', text });
    question.value = '';
  });
  const root = el('section', { className: 'report' }, [
    el('h2', { text: 'Report AI' }),
    el('p', { text: 'Il report invia al provider AI selezionato quantità, costi, metriche tecniche degli asset scelti e budget.' }),
    el('div', { className: 'actions' }, [generate]), status, output, chat, form,
  ]);

  return {
    root,
    chunk(target, text) {
      if (target === 'report') {
        report += text;
        output.innerHTML = markdownToHtml(report);
      } else if (lastAnswer) {
        answer += text;
        lastAnswer.innerHTML = markdownToHtml(answer);
      }
    },
    render(state) {
      report = state.report.text;
      output.innerHTML = markdownToHtml(report);
      status.textContent = state.report.error ? `Errore: ${state.report.error}` : state.report.running ? 'Sto scrivendo il report…' : '';
      generate.disabled = state.report.running || state.rows.length === 0;
      clear(chat);
      lastAnswer = null;
      answer = '';
      for (const message of state.chat) {
        const body = el('div', { className: 'markdown', html: markdownToHtml(message.content) });
        chat.append(el('div', { className: `message ${message.role}` }, [el('strong', { text: message.role === 'user' ? 'Tu' : 'Assistente' }), body]));
        if (message.role === 'assistant') {
          lastAnswer = body;
          answer = message.content;
        }
      }
      form.hidden = !state.report.text || state.report.running;
    },
  };
}
