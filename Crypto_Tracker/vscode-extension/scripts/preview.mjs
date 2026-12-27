// Writes dist-preview/index.html: the UI in a plain browser with synthetic data.
// Parameters: ?theme=dark|light&surface=sidebar|panel&state=ok|error|empty
import { mkdir, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { bundle, root, sampleState } from './fixture.mjs';

const { buildHtml } = await bundle(`export { buildHtml } from './src/webview/html';`);
const sample = await sampleState();

// Runs in the browser. It must not use any value from this Node script.
function stub(sample) {
  const params = new URLSearchParams(location.search);
  const light = params.get('theme') === 'light';
  const sidebar = params.get('surface') === 'sidebar';
  const vars = light
    ? {
        'editor-background': '#ffffff', 'sideBar-background': '#f8f8f8', 'editorWidget-background': '#f3f3f3',
        'panel-border': '#d4d4d4', 'editor-foreground': '#1f1f1f', descriptionForeground: '#5a5a5a',
        'input-background': '#ffffff', 'input-border': '#cecece', focusBorder: '#005fb8', 'textLink-foreground': '#005fb8',
      }
    : {
        'editor-background': '#1f1f1f', 'sideBar-background': '#181818', 'editorWidget-background': '#252526',
        'panel-border': '#3c3c3c', 'editor-foreground': '#cccccc', descriptionForeground: '#9d9d9d',
        'input-background': '#313131', 'input-border': '#3c3c3c', focusBorder: '#0078d4', 'textLink-foreground': '#4daafc',
      };
  for (const [name, value] of Object.entries(vars)) document.documentElement.style.setProperty(`--vscode-${name}`, value);
  document.documentElement.style.setProperty('color-scheme', light ? 'light' : 'dark');
  document.body.classList.add(light ? 'vscode-light' : 'vscode-dark');
  document.body.dataset.surface = sidebar ? 'sidebar' : 'panel';

  let state = sample;
  if (params.get('state') === 'error') {
    state = { ...sample, source: 'cache', problem: { message: 'Il token GitHub è scaduto o non valido. Creane uno nuovo e aggiorna il file .env.', action: 'selectEnv' } };
  }
  if (params.get('state') === 'empty') {
    state = {
      ...sample, source: 'none', pulledAt: null, pricesAt: null, canPush: false, rows: [], signals: [], history: [], operations: [],
      changes: [], importPlan: null, report: { text: '', running: false, error: null }, chat: [],
      totals: { invested: 0, value: 0, gain: 0, gainPct: null, excluded: [] },
      problem: { message: 'Manca il token GitHub: aggiungi GITHUB_TOKEN al file .env oppure seleziona il file.', action: 'selectEnv' },
    };
  }
  window.acquireVsCodeApi = () => ({
    postMessage: (message) => {
      if (message.type === 'ready') setTimeout(() => window.dispatchEvent(new MessageEvent('message', { data: { type: 'state', state } })), 0);
    },
  });
}

const nonce = randomBytes(16).toString('hex');
const data = JSON.stringify(sample).replace(/</g, '\\u003c');
const html = buildHtml({
  cspSource: 'file:', nonce, scriptUri: '../dist/webview.js', styleUri: '../dist/media/styles.css', surface: 'panel',
}).replace(`<script nonce="${nonce}" src=`, () => `<script nonce="${nonce}">(${stub.toString()})(${data});</script>\n  <script nonce="${nonce}" src=`);

const outDir = join(root, 'dist-preview');
await mkdir(outDir, { recursive: true });
const outFile = join(outDir, 'index.html');
await writeFile(outFile, html);
for (const query of ['theme=dark', 'theme=light', 'theme=dark&surface=sidebar']) {
  console.log(`[preview] ${pathToFileURL(outFile).href}?${query}`);
}
