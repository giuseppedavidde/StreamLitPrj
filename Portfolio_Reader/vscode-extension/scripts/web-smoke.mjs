import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import { JSDOM, VirtualConsole } from 'jsdom';
import { installFakeGitHub } from './fake-github.mjs';

const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on('jsdomError', (error) => {
  // jsdom cannot reload a page.
  if (!/not implemented/i.test(error.message)) errors.push(error.message);
});
virtualConsole.on('error', (...values) => errors.push(values.join(' ')));
const { window } = new JSDOM('<!doctype html><html><body class="web"><div id="root"></div></body></html>', {
  runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://example.test/', virtualConsole,
});
const checkedAt = new Date().toISOString();
const { requests, files } = installFakeGitHub(window, {
  auto: JSON.stringify({
    version: 1, checkedAt, pricesAt: checkedAt, pricesError: null,
    market: { quotes: [], rates: { EUR: 1 }, tickers: [] }, brokers: {},
  }),
});
window.TextEncoder = TextEncoder;
window.TextDecoder = TextDecoder;
Object.defineProperty(window, 'crypto', { value: webcrypto });
window.Plotly = { react: async () => ({}), purge: () => {} };
window.addEventListener('error', (event) => errors.push(event.error ?? event.message));
window.addEventListener('unhandledrejection', (event) => errors.push(event.reason));
window.eval(readFileSync('dist-web/app.js', 'utf8'));

const { document } = window;
const expect = (condition, message) => {
  if (!condition) throw new Error(`${message} | errors: ${errors.map(String).join(' | ')}`);
};
const bodyText = () => document.body.textContent ?? '';
const query = (selector) => document.querySelector(selector);
const button = (label) => {
  const found = [...document.querySelectorAll('button')].find((node) => (node.textContent ?? '').includes(label));
  expect(found, `button not found: ${label}`);
  return found;
};
const idle = async () => {
  for (let count = -1; count !== requests.length;) {
    count = requests.length;
    await new Promise((done) => setTimeout(done, 150));
  }
};
const set = (name, value) => {
  const control = query(`[name="${name}"]`);
  expect(control, `control not found: ${name}`);
  control.value = value;
  control.dispatchEvent(new window.Event('input'));
};
const storedKeys = () => Object.keys(window.localStorage).filter((key) => key.startsWith('portfolioReader.'));
const connect = async (token) => {
  set('githubToken', token);
  button('Collega').click();
  await idle();
};

await idle();
expect(bodyText().includes('Collega i tuoi dati'), 'token card missing');
expect(requests.length === 0, 'request without a token');

await connect('wrong-token');
expect(bodyText().includes('Token GitHub non valido o scaduto.'), 'wrong token: no error');
expect(!window.localStorage.getItem('portfolioReader.secret.githubToken'), 'wrong token stored');

await connect('synthetic-token');
expect(query('.hero'), 'hero missing');
expect(query('.options'), 'options missing');
expect(/Azioni ed ETF: prezzi scaricati il .+\. Crypto: prezzi di adesso\./.test(bodyText()), 'price date missing');
const automatic = new window.Date(checkedAt).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' });
expect(bodyText().includes(`Aggiornamento automatico: ${automatic}`), 'automatic time missing');
expect(!bodyText().includes('Assistant AI') && !bodyText().includes('Analisi titolo'), 'nav has extension pages');
expect(!bodyText().includes('Apri CSV'), 'CSV button on the web');

button('🏦 Broker').click();
expect(bodyText().includes('Importa CSV') && !bodyText().includes('Sincronizza'), 'broker page wrong');
expect(!query('.csv-bar') && !bodyText().includes('Pubblica per il web —'), 'extension bar on the web');

button('Operazioni').click();
expect(bodyText().includes('Il salvataggio crea un commit nel repository privato.'), 'commit hint missing');
set('ticker', 'AAA');
set('currency', 'USD');
set('shares', '5');
set('price', '130');
button('Aggiungi / Aggiorna').click();
await idle();
const puts = requests.filter((request) => request.method === 'PUT');
expect(puts.length === 1 && puts[0].path.endsWith('/contents/My_Portfolio.csv'), `PUT wrong: ${JSON.stringify(puts)}`);
expect(files.get('My_Portfolio.csv').includes('AAA;Alpha Corp;15.0;110.0;'), 'file not updated');
expect([...document.querySelectorAll('.data-table td')].some((cell) => cell.textContent === '15.0'), 'table not updated');

expect(!bodyText().includes('synthetic-token'), 'the page shows the token');
expect(requests.every((request) => request.host === 'api.github.com' || request.host === 'api.bitpanda.com'), 'other host');
const ticker = requests.filter((request) => request.host === 'api.bitpanda.com');
expect(ticker.length > 0 && ticker.every((request) => request.authorization === null), 'ticker request wrong');

const remove = button('Rimuovi token');
remove.click();
remove.click();
await new Promise((done) => setTimeout(done, 100));
expect(storedKeys().length === 0, `keys left: ${storedKeys()}`);

expect(errors.length === 0, 'web errors');
console.log(`web smoke ok: requests=${requests.length}`);
