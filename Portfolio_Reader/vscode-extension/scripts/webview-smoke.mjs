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
const optionRow = (underlying, contracts, expiry, days) => ({
  symbol: `${underlying}-${expiry}`, label: `${underlying} Call 30 ${expiry}`, broker: 'ibkr', underlying, right: 'C', strike: 30,
  expiry, multiplier: 100, contracts, currency: 'USD', daysToExpiry: days, expired: days < 0, price: 1.5,
  priceDate: '2026-01-02', priceSource: 'broker', invested: contracts * 100, value: contracts * 135,
  gain: contracts * 35, gainPct: contracts > 0 ? 35 : -35,
});
const options = [
  optionRow('OLD', 1, '2025-12-19', -14), optionRow('SOLD', -2, '2026-01-09', 7), optionRow('LONG', 1, '2027-01-15', 378),
];
const state = {
  filePath: '/synthetic/portfolio.csv',
  error: null,
  columns: ['Symbol', 'Category'],
  rows: [['AAA', 'Stock'], ['BBB', 'ETF'], ['CCC', 'Stock']],
  tickers: ['AAA', 'BBB', 'CCC'],
  loading: false,
  analysis: {
    rows: [evaluated('AAA', 'Stock', 1000, 1500), evaluated('BBB', 'ETF', 2000, 1800), evaluated('CCC', 'Stock', 500, null)],
    options,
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
expect(query('section.options h2')?.textContent === 'Opzioni', 'options section missing');
const expiries = [...window.document.querySelectorAll('.options-table .expiry')];
expect(expiries.length === 3 && ['2025', '9 gennaio 2026', '2027'].every((text, index) => expiries[index].textContent.includes(text)),
  `expiry order: ${expiries.map((node) => node.textContent)}`);
expect(expiries[0].classList.contains('expired') && expiries[1].classList.contains('soon'), 'expiry classes');
expect(query('section.options').textContent.includes('Venduta 2 × 100'), 'short option missing');
expect(bodyText().includes('Opzioni scadute, escluse dai totali: OLD Call 30 2025-12-19.'), 'expired alert missing');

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

// Brokers
send({ type: 'navigate', page: 'dashboard' });
send({ type: 'portfolio', state });
const card = (id, over = {}) => ({
  id, configured: false, syncing: false, stale: false, asOf: null, syncedAt: null, error: null, positions: 0, value: null,
  issues: [], skipped: [], ...over,
});
const synced = { configured: true, asOf: '2026-01-02', syncedAt: '2026-01-02T10:00:00.000Z', positions: 1, value: 900 };
const brokers = {
  view: 'live',
  brokers: [
    card('ibkr', synced), card('bitpanda', { ...synced, stale: true, value: 100 }), card('etoro'),
    card('traderepublic', { ...synced, issues: [{ instrument: 'XX1', name: '<img src=x>', text: 'Storico incompleto' }] }),
    card('flatex'),
  ],
  csvValue: 500,
  assignments: {},
  allocations: [{ symbol: 'AAA', part: 'unassigned', shares: 10, manual: [], auto: [['ibkr', 6]], free: 4, excess: 0, rest: 4 }],
  held: { AAA: { ibkr: 6 } },
  differences: [],
  git: { path: '/synthetic/Data_for_Analysis', problem: null, branch: 'main', ahead: 1, behind: 0, changes: ['Portfolio/x.csv'], otherChanges: 0 },
  found: [],
  preview: null,
};
send({ type: 'brokers', state: brokers });
expect(window.document.querySelectorAll('.strip-item').length === 6, 'strip segments');
expect(query('.strip-item[data-broker="bitpanda"]').classList.contains('stale'), 'stale segment');
expect(query('.strip-item[data-broker="etoro"]').classList.contains('empty'), 'empty segment');
expect(bodyText().includes('Contano dal CSV, perché nessun broker con dati le ha: AAA (4 quote).'), 'double count warning');
button('CSV (backup)').click();
expect(posted.some((message) => message.type === 'setView' && message.view === 'csv'), 'setView not posted');

query('.strip-item[data-broker="ibkr"]').click();
expect(window.document.querySelectorAll('.broker-row').length === 5, 'broker rows');
expect(!query('.broker-list img'), 'broker data must be text');
button('Guida').click();
expect(query('.guide ol li'), 'guide missing');
expect(query('.guide-prompt')?.textContent.startsWith('Crea una Activity Flex Query.'), 'assistant text missing');
button('Copia testo').click();
const copy = posted.find((message) => message.type === 'copyGuidePrompt');
expect(copy?.broker === 'ibkr' && Object.keys(copy).length === 2, 'copyGuidePrompt wrong');
const ownerRow = () => query('.owners tr[data-symbol="AAA"]').textContent;
expect(ownerRow().includes('Automatico: IBKR (Mexem) 6') && ownerRow().includes('Restano dal CSV: 4'), `owner row: ${ownerRow()}`);
expect(!query('.owners select'), 'the table must not ask for a broker');
const splitInput = (id) => query(`input[data-split="unassigned|AAA|${id}"]`);
const enter = (id, value) => {
  splitInput(id).value = value;
  splitInput(id).dispatchEvent(new window.Event('input'));
};
button('Correggi a mano').click();
enter('ibkr', '6,5');
enter('bitpanda', '2');
const splitStatus = () => query('.split-status').textContent;
expect(splitStatus() === 'Restano in automatico: 1,5 di 10', `split status: ${splitStatus()}`);
splitInput('ibkr').focus();
send({ type: 'brokers', state: brokers });
expect(splitInput('ibkr').value === '6,5' && splitInput('bitpanda').value === '2', 'split draft lost');
expect(window.document.activeElement === splitInput('ibkr'), 'split focus lost');
enter('ibkr', '12');
const saveSplit = () => [...query('.split-row').querySelectorAll('button')].find((node) => node.textContent === 'Salva');
expect(saveSplit().disabled, 'Salva must be disabled');
enter('ibkr', '6,5');
saveSplit().click();
const saved = posted.filter((message) => message.type === 'assignPart').at(-1);
expect(JSON.stringify(saved.split) === '{"ibkr":6.5,"bitpanda":2}', `split posted: ${JSON.stringify(saved.split)}`);
expect(!query('.split-row'), 'editor must close');
send({
  type: 'brokers',
  state: {
    ...brokers, assignments: { AAA: { unassigned: 'manual' } },
    allocations: [{ symbol: 'AAA', part: 'unassigned', shares: 10, manual: [['manual', 10]], auto: [], free: 0, excess: 0, rest: 10 }],
  },
});
expect(ownerRow().includes('Scelta manuale: Nessun broker 10'), 'manual owner missing');
button('Torna automatico').click();
expect(posted.filter((message) => message.type === 'assignPart').at(-1).split === null, 'reset not posted');
send({ type: 'brokers', state: brokers });
const inBar = (label) => [...query('.repo-bar').querySelectorAll('button')].find((node) => node.textContent === label);
for (const label of ['Aggiorna', 'Commit', 'Push', 'Pubblica per il web', 'Scegli cartella']) inBar(label).click();
for (const name of ['gitFetch', 'gitCommit', 'gitPush', 'publishWeb', 'pickDataRepo']) {
  expect(posted.some((message) => message.type === name), `${name} not posted`);
}
expect(!bodyText().includes('Ultimo aggiornamento automatico'), 'automatic time without data');
send({
  type: 'brokers',
  state: { ...brokers, auto: { checkedAt: '2026-01-02T10:00:00.000Z', pricesAt: null, problems: ['<img src=x> prova'] } },
});
expect(query('.repo-bar').textContent.includes('Ultimo aggiornamento automatico: 02/01/26'), 'automatic time missing');
expect(query('.repo-bar').textContent.includes('<img src=x> prova') && !query('.repo-bar img'), 'problems must be text');
send({ type: 'brokers', state: { ...brokers, auto: null } });
expect(!bodyText().includes('Ultimo aggiornamento automatico'), 'automatic time must go away');
button('Apri sito').click();
button('Saldo iniziale').click();
expect(posted.some((message) => message.type === 'opening' && message.instrument === 'XX1'), 'opening not posted');
send({
  type: 'brokers',
  state: {
    ...brokers,
    preview: {
      files: [{ name: 'a.csv', format: 'traderepublic/transactions', from: '2026-01-01', to: '2026-01-02', rows: 2, newRows: 2, duplicates: 0 }],
      ignored: [], issues: [], quantities: [{ broker: 'traderepublic', instrument: 'XX1', name: 'Alpha', before: 0, after: 2 }],
    },
  },
});
button('Conferma').click();
expect(posted.some((message) => message.type === 'importConfirm'), 'importConfirm not posted');

send({ type: 'brokers', state: brokers });
button('Aggiorna il CSV').click();
expect(posted.some((message) => message.type === 'csvUpdatePreview'), 'csvUpdatePreview not posted');
send({
  type: 'csvUpdate',
  preview: {
    path: '/synthetic/portfolio.csv', location: 'local', costBefore: 1000, costAfter: 1200,
    changes: [{ symbol: '<img src=x>', kind: 'new', before: 0, after: 2, costBefore: 0, costAfter: 200, brokers: [['ibkr', 2]], rest: 0, note: null }],
    kept: [{ symbol: 'BBB', reason: 'IBKR non dà il costo' }], excluded: [{ symbol: 'OPT', reason: 'opzione' }],
  },
});
const csvText = query('.csv-update').textContent;
expect(!query('.csv-update img'), 'CSV preview must be text');
for (const text of ['Nuovo', 'IBKR (Mexem) 2', 'BBB: IBKR non dà il costo.', 'OPT: opzione.', 'Bitpanda (dati del', 'Commit e Push non lo includono']) {
  expect(csvText.includes(text), `CSV preview without: ${text}`);
}
button('Scrivi nel CSV').click();
expect(posted.some((message) => message.type === 'csvUpdateConfirm'), 'csvUpdateConfirm not posted');
[...query('.csv-update').querySelectorAll('button')].find((node) => node.textContent === 'Annulla').click();
expect(posted.some((message) => message.type === 'csvUpdateCancel'), 'csvUpdateCancel not posted');
send({ type: 'csvUpdate', preview: null });
expect(!query('.csv-update'), 'CSV preview must close');

send({ type: 'navigate', page: 'dashboard' });
send({ type: 'portfolio', state: { ...state, filePath: null, columns: [], rows: [], tickers: [], analysis: null } });
expect(bodyText().includes('Nessun file CSV'), 'empty state missing');
send({ type: 'toast', level: 'info', message: 'test toast' });

expect(errors.length === 0, `webview errors: ${errors.map(String).join(' | ')}`);
console.log(`webview smoke ok; posted: ${[...new Set(posted.map((message) => message.type))].sort().join(', ')}`);
