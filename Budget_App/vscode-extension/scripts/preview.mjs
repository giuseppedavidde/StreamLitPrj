// Writes dist-preview/index.html: the dashboard in a plain browser with synthetic data.
// Open it with ?theme=dark or ?theme=light. Add &full=1 to show the whole page without inner scroll.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'dist-preview');

// Same CSP as src/webview/panel.ts, so that CSP errors also show outside VS Code.
const panel = await readFile(join(root, 'src', 'webview', 'panel.ts'), 'utf8');
const nonce = randomBytes(16).toString('hex');
const cspBlock = /const csp = \[([\s\S]*?)\]\.join/.exec(panel)?.[1];
if (!cspBlock) throw new Error('CSP not found in panel.ts');
const csp = [...cspBlock.matchAll(/^\s*(["`])(.*)\1,\s*$/gm)]
  .map((match) =>
    match[2].replaceAll('${webview.cspSource}', 'file:').replaceAll('${nonce}', nonce),
  )
  .join('; ');

// Runs in the browser. It must not use any value from this Node script.
function stub() {
  const params = new URLSearchParams(location.search);
  const light = params.get('theme') === 'light';
  const vars = light
    ? {
        'editor-background': '#ffffff',
        'sideBar-background': '#f8f8f8',
        'editorWidget-background': '#f3f3f3',
        'panel-border': '#d4d4d4',
        'editor-foreground': '#1f1f1f',
        'input-background': '#ffffff',
        focusBorder: '#005fb8',
      }
    : {
        'editor-background': '#1f1f1f',
        'sideBar-background': '#181818',
        'editorWidget-background': '#252526',
        'panel-border': '#3c3c3c',
        'editor-foreground': '#cccccc',
        'input-background': '#313131',
        focusBorder: '#0078d4',
      };
  for (const [name, value] of Object.entries(vars)) {
    document.documentElement.style.setProperty(`--vscode-${name}`, value);
  }
  document.body.classList.add(light ? 'vscode-light' : 'vscode-dark');
  if (params.get('full') === '1') {
    const style = document.createElement('style');
    style.textContent =
      'html,body,#root,.app{height:auto!important}.main{overflow:visible!important}.sidebar{max-height:220px!important}';
    document.head.append(style);
  }

  let seed = 42;
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const around = (base, spread) => Math.round((base + (random() - 0.5) * spread) * 100) / 100;
  const names = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const rows = [];
  for (let index = 0; index < 60; index += 1) {
    const year = 2021 + Math.floor((index + 11) / 12);
    const month = (index + 11) % 12;
    rows.push({
      Year: year,
      MonthNum: month + 1,
      Month: names[month],
      Stipendio: around(month === 11 ? 4600 : 2700 + index * 6, 200),
      'Reddito aggiuntivo': random() > 0.75 ? around(400, 300) : 0,
      Alimentari: around(330, 120),
      Bancomat: around(100, 80),
      Carburante: around(90, 50),
      'Cene, Pranzo': around(160, 120),
      'Immobili (affitto, mutuo, tasse, assicurazione)': around(900, 60),
      Investimenti: around(450, 200),
      Medicinali: around(35, 40),
      'PayPal + Abbonamenti': around(55, 20),
      'Spese Straordinarie': random() > 0.85 ? around(700, 600) : 0,
      'Acquisto Auto': index === 30 ? 6000 : 0,
      Trasporti: around(45, 30),
      'Viaggi, Divertimento': index === 59 ? 890 : around(month === 7 ? 700 : 160, 100),
    });
  }
  rows.reverse();
  const newest = rows[0];
  const transactionsFor = (monthRef) =>
    ['Supermercato', 'Distributore', 'Ristorante', 'Treno'].map((description, index) => ({
      date: `${newest.Year}-${String(newest.MonthNum).padStart(2, '0')}-0${index + 2}`,
      description: `${description} (dato sintetico)`,
      category: ['Alimentari', 'Carburante', 'Cene, Pranzo', 'Trasporti'][index],
      amount: -(20 + index * 13.5),
      month_ref: monthRef,
    }));
  const payload = {
    rows,
    targets: { Alimentari: 320, 'Cene, Pranzo': 150, 'Viaggi, Divertimento': 250, Carburante: 100 },
    dbInfo: { dbPath: 'synthetic.db', dbSizeKb: 12, rowCount: rows.length, lastBackupTime: null, transactionCount: 4, merchantCount: 0 },
    transactions: [],
    ai: { provider: 'opencode', model: 'deepseek-v4-pro', keySet: true, models: ['deepseek-v4-pro'], envKeyAvailable: false },
    cloud: { enabled: false, repo: '', branch: 'main', path: 'budget.db', csvPath: 'budget_database.csv', tokenSet: false },
    defaultTimeWindow: '12',
    chat: [],
    extensionVersion: 'preview',
  };
  const send = (data) => setTimeout(() => window.dispatchEvent(new MessageEvent('message', { data })), 0);
  window.acquireVsCodeApi = () => ({
    postMessage: (message) => {
      if (message.type === 'ready') send({ type: 'init', payload });
      if (message.type === 'loadTransactions') {
        send({ type: 'transactions', monthRef: message.monthRef, rows: transactionsFor(message.monthRef) });
      }
    },
    getState: () => undefined,
    setState: () => {},
  });
}

const html = `<!DOCTYPE html>
<html lang="it">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="${csp}" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link rel="stylesheet" href="../dist/media/styles.css" />
  <title>Budget App (anteprima)</title>
</head>
<body>
  <div id="root"><div class="boot">Caricamento Budget App…</div></div>
  <script nonce="${nonce}">(${stub.toString()})();</script>
  <script nonce="${nonce}" src="../dist/media/plotly.min.js"></script>
  <script nonce="${nonce}" src="../dist/webview.js"></script>
</body>
</html>
`;

await mkdir(outDir, { recursive: true });
const outFile = join(outDir, 'index.html');
await writeFile(outFile, html);
console.log(`[preview] ${pathToFileURL(outFile).href}?theme=dark`);
console.log(`[preview] ${pathToFileURL(outFile).href}?theme=light`);
