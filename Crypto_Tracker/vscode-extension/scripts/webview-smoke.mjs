// Runs the built webview in jsdom on both surfaces. Synthetic data only.
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { bundle, sampleState } from './fixture.mjs';

const script = readFileSync('dist/webview.js', 'utf8');
const { buildHtml } = await bundle(`export { buildHtml } from './src/webview/html';`);
const state = await sampleState();
const expect = (condition, message) => {
  if (!condition) throw new Error(message);
};

function open(surface) {
  const html = buildHtml({ cspSource: 'test:', nonce: 'n', scriptUri: 'w.js', styleUri: 's.css', surface });
  expect(!/\sstyle=/.test(html), 'inline style attribute in the HTML source');
  const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://example.test/' });
  const { window } = dom;
  const posted = [];
  const errors = [];
  window.acquireVsCodeApi = () => ({ postMessage: (message) => posted.push(message) });
  window.addEventListener('error', (event) => errors.push(event.error ?? event.message));
  window.eval(script);
  const send = (data) => window.dispatchEvent(new window.MessageEvent('message', { data }));
  const query = (selector) => window.document.querySelector(selector);
  const all = (selector) => [...window.document.querySelectorAll(selector)];
  return { window, posted, errors, send, query, all };
}

for (const surface of ['sidebar', 'panel']) {
  const ui = open(surface);
  expect(ui.posted[0]?.type === 'ready', 'ready not posted');
  ui.send({ type: 'state', state });
  const text = () => ui.window.document.body.textContent;
  expect(text().includes('Hai investito'), 'summary missing');
  expect(text().includes('Senza prezzo o importo, fuori dal totale: NEWC.'), 'excluded assets missing');
  expect(ui.all('.ruler-row').length === state.rows.length, `ruler rows: ${ui.all('.ruler-row').length}`);
  expect(ui.query('details.dust').open === (surface === 'panel'), 'dust section state');
  expect(ui.query('.ruler-row[data-symbol="XRP"] .marker').classList.contains('right'), 'edge arrow missing');
  expect(ui.all('.ruler-row').every((node) => node.getAttribute('aria-label')), 'aria-label missing');

  if (surface === 'sidebar') {
    expect(text().includes('1 modifica da inviare.'), 'pending count missing');
    ui.all('button').find((node) => node.textContent === 'Apri dashboard').click();
    expect(ui.posted.at(-1).type === 'openPanel', 'openPanel not posted');
    expect(!ui.query('.next-buy'), 'sidebar must not have the next buy section');
  } else {
    const budget = ui.query('[name="budget"]');
    const euros = () => ui.all('.buys .euro').map((node) => node.textContent);
    const before = euros();
    budget.focus();
    budget.value = '1000';
    budget.dispatchEvent(new ui.window.Event('input'));
    expect(ui.posted.at(-1).type === 'setDca' && ui.posted.at(-1).budget === 1000, 'setDca not posted');
    expect(euros().join() !== before.join() && euros().length === 3, `budget change: ${before} / ${euros()}`);

    const question = ui.query('[name="question"]');
    ui.query('[name="symbol"]').value = 'BTC';
    ui.query('[name="quantity"]').value = '0.5';
    question.value = 'bozza';
    question.focus();
    ui.send({ type: 'state', state: { ...state, pricesAt: '2026-03-10T09:00:00Z' } });
    expect(ui.query('[name="symbol"]').value === 'BTC' && ui.query('[name="quantity"]').value === '0.5', 'transaction form lost its text');
    expect(question.value === 'bozza' && ui.window.document.activeElement === question, 'question lost its text or focus');

    const boxes = () => ui.all('.import-preview input[type="checkbox"]');
    expect(boxes().map((box) => box.checked).join() === 'true,false', 'preselection wrong');
    boxes()[1].checked = true;
    ui.send({ type: 'state', state });
    ui.all('button').find((node) => node.textContent === 'Aggiungi le righe selezionate').click();
    expect(ui.posted.at(-1).symbols.join() === 'BTC,SOL', `importApply: ${ui.posted.at(-1).symbols}`);

    ui.send({ type: 'chunk', target: 'chat', text: ' Altro.' });
    expect(text().includes('moltiplicatore più alto. Altro.'), 'chat chunk missing');
  }
  expect(ui.errors.length === 0, `errors: ${ui.errors}`);
  ui.window.close();
  console.log(`[smoke:webview] ${surface} ok`);
}
