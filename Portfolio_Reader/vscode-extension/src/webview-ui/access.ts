/** First page of the web app: the GitHub token of this device. */
import type { UiContext } from './context';
import { card } from './dashboard';
import { clear, el } from './dom';

const TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new';

export function renderAccess(root: HTMLElement, ctx: UiContext): void {
  clear(root);
  const input = el('input', {
    className: 'control', attrs: { type: 'password', name: 'githubToken', autocomplete: 'off', placeholder: 'Token GitHub' },
  });
  const submit = el('button', { className: 'btn primary', text: 'Collega', attrs: { type: 'button' } });
  const connect = (): void => {
    const token = input.value.trim();
    if (!token) {
      ctx.toast('warn', 'Inserisci il token.');
      return;
    }
    submit.disabled = true;
    ctx.post({ type: 'setGithubToken', token });
  };
  submit.addEventListener('click', connect);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') connect();
  });

  const { section, body } = card('Collega i tuoi dati', 'I dati restano nel tuo repository privato su GitHub.');
  const error = ctx.state.cloud?.error;
  body.append(
    el('div', { className: 'inline-form' }, [input, submit]),
    ...(error ? [el('div', { className: 'alert error', text: error })] : []),
    el('ol', {}, [
      el('li', {}, ['Apri ', el('a', { text: TOKEN_URL, attrs: { href: TOKEN_URL, target: '_blank', rel: 'noreferrer' } })]),
      el('li', { text: 'Seleziona solo il repository Data_for_Analysis.' }),
      el('li', { text: 'Imposta Contents su Read and write, oppure su Read-only per un dispositivo che guarda soltanto.' }),
      el('li', { text: 'Imposta una data di scadenza.' }),
    ]),
    el('div', {
      className: 'alert warn',
      text: 'Il token resta in questo browser: chiunque usi questo profilo del browser può leggerlo.',
    }),
  );
  root.append(section);
}
