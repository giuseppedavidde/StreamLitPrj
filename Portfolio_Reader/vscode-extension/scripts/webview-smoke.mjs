import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
  runScripts: 'outside-only',
  pretendToBeVisual: true,
  url: 'https://example.test/',
});
const { window } = dom;
const posted = [];
window.acquireVsCodeApi = () => ({
  postMessage: (message) => posted.push(message),
  getState: () => undefined,
  setState: () => {},
});
window.Plotly = { react: async () => ({}), purge: () => {} };
const errors = [];
window.addEventListener('error', (event) => errors.push(event.error ?? event.message));
window.addEventListener('unhandledrejection', (event) => errors.push(event.reason));

window.eval(readFileSync('dist/webview.js', 'utf8'));

const send = (data) => window.dispatchEvent(new window.MessageEvent('message', { data }));
const bodyText = () => window.document.body.textContent ?? '';
const expect = (condition, message) => {
  if (!condition) throw new Error(message);
};
const query = (selector) => window.document.querySelector(selector);
const button = (label) => {
  const found = [...window.document.querySelectorAll('button')].find((node) => (node.textContent ?? '').includes(label));
  expect(found, `button not found: ${label}`);
  return found;
};
const clickNav = (label) => button(label).click();
const type = (name, value) => {
  const control = query(`[name="${name}"]`);
  expect(control, `control not found: ${name}`);
  control.value = value;
  control.dispatchEvent(new window.Event('input'));
};

const evaluated = (symbol, category, invested, value) => {
  const gain = value === null ? null : value - invested;
  return {
    symbol, category, invested, value, shares: 10, priceUsd: null, priceEur: value === null ? null : value / 10,
    costUsd: null, costEur: invested / 10, gain, gainPct: gain === null ? null : (gain / invested) * 100,
  };
};
const state = {
  filePath: '/synthetic/portfolio.csv',
  error: null,
  columns: ['Symbol', 'Category'],
  rows: [['AAA', 'Stock'], ['BBB', 'ETF'], ['CCC', 'Stock']],
  tickers: ['AAA', 'BBB', 'CCC'],
  loading: false,
  analysis: {
    rows: [evaluated('AAA', 'Stock', 1000, 1500), evaluated('BBB', 'ETF', 2000, 1800), evaluated('CCC', 'Stock', 500, null)],
    usdRateMissing: false,
    updatedAt: '2026-01-02T10:00:00.000Z',
  },
};
const ai = { provider: 'opencode', model: 'deepseek-v4-pro', keySet: true, models: ['deepseek-v4-pro'], envKeyAvailable: false };

send({ type: 'init', version: '0.1.0', ai, chat: [] });
send({ type: 'portfolio', state });
const hero = query('section.hero');
expect(hero && hero.textContent.includes('Valore del portafoglio'), 'hero missing');
expect(hero.textContent.includes('Rendimento totale'), 'ring missing');
const titles = [...window.document.querySelectorAll('section.card .card-head h2')].map((node) => node.textContent);
const wanted = ['Mappa del portafoglio', 'Capitale per categoria', 'Guadagno per titolo', 'Pesi per categoria', 'DCA e guadagni'];
expect(titles.length === wanted.length && wanted.every((title, index) => titles[index].includes(title)), `cards: ${titles}`);
expect(bodyText().includes('titoli esclusi dai totali: CCC'), 'excluded alert missing');
expect(bodyText().includes('n/d'), 'n/d missing');

clickNav('Operazioni');
expect(bodyText().includes('Aggiungi transazione') && bodyText().includes('Portafoglio (CSV)'), 'operations page missing');
type('ticker', 'AAA');
type('shares', '3');
type('price', '12.5');
send({ type: 'portfolio', state: { ...state, rows: [...state.rows, ['DDD', 'ETF']], tickers: [...state.tickers, 'DDD'] } });
expect(query('[name="shares"]').value === '3' && query('[name="price"]').value === '12.5', 'form lost its values');
expect(query('[name="ticker"]').value === 'AAA', 'form lost the ticker');
button('Aggiungi / Aggiorna').click();
const transaction = posted.find((message) => message.type === 'transaction');
expect(transaction?.input.symbol === 'AAA' && transaction.input.shares === 3 && transaction.input.price === 12.5, 'transaction not posted');
expect(button('Aggiungi / Aggiorna').disabled, 'button must be disabled');
send({ type: 'transactionResult', ok: true, message: 'Aggiornato AAA (EUR)' });
expect(!button('Aggiungi / Aggiorna').disabled, 'button must be enabled');
expect(query('[name="shares"]').value === '' && query('[name="ticker"]').value === 'AAA', 'reset wrong');

clickNav('Analisi titolo');
expect(query('[name="symbol"]').value === 'AAPL' && query('[name="maPeriod"]').value === '200', 'stock defaults');
button('Analizza').click();
expect(posted.some((message) => message.type === 'loadStock'), 'loadStock not posted');
send({
  type: 'stockResult',
  result: {
    symbol: 'AAPL', start: '2026-01-01', end: '2026-01-02', maPeriod: 200, currency: 'USD', adjustedEnd: true,
    rows: [
      { date: '2026-01-01', price: 100, volume: 10, ma: null, obv: 0 },
      { date: '2026-01-02', price: 110, volume: 20, ma: null, obv: 20 },
    ],
  },
});
expect(bodyText().includes('Data finale spostata') && bodyText().includes('10.0%'), 'stock result missing');

clickNav('Assistant AI');
expect(bodyText().includes('La domanda e la tabella del portafoglio'), 'chat hint missing');
query('#chat-input').value = 'Quanto è diversificato?';
button('Invia').click();
const chat = posted.find((message) => message.type === 'chatSend');
expect(chat, 'chatSend not posted');
send({ type: 'chatChunk', requestId: chat.requestId, text: '**Ciao** dal' });
send({ type: 'chatDone', requestId: chat.requestId, text: '**Ciao** dal modello' });
expect(bodyText().includes('Ciao dal modello'), 'chat stream did not render');

send({ type: 'navigate', page: 'dashboard' });
send({ type: 'portfolio', state: { ...state, filePath: null, columns: [], rows: [], tickers: [], analysis: null } });
expect(bodyText().includes('Nessun file CSV'), 'empty state missing');
send({ type: 'toast', level: 'info', message: 'test toast' });

expect(errors.length === 0, `webview errors: ${errors.map(String).join(' | ')}`);
console.log(`webview smoke ok; posted: ${[...new Set(posted.map((message) => message.type))].sort().join(', ')}`);
