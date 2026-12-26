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
      'html,body,#root,.app{height:auto!important}.main{overflow:visible!important}@media (max-width:760px){.sidebar{max-height:220px!important}}';
    document.head.append(style);
  }

  let seed = 42;
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  // Synthetic positions: symbol, category, shares, invested EUR, price EUR (null = no price).
  const positions = [
    ['WORLD.DE', 'ETF', 120, 9800, 104.2],
    ['EMRG.MI', 'ETF', 200, 5200, 24.1],
    ['BOND.DE', 'ETF', 90, 4300, 45.3],
    ['ALFA', 'Stock', 15, 2600, 221.5],
    ['BRAVO.MI', 'Stock', 300, 3100, 8.9],
    ['CHARLIE', 'Stock', 8, 1900, 312.4],
    ['DELTA.PA', 'Stock', 40, 2200, 49.7],
    ['COIN-A', 'Crypto', 0.08, 2500, 58000],
    ['COIN-B', 'Crypto', 1.2, 2100, 1420],
    ['NOPRICE', 'Stock', 10, 900, null],
  ];
  const usd = 0.9;
  const rows = positions.map(([symbol, category, shares, invested, price]) => {
    const value = price === null ? null : shares * price;
    const gain = value === null ? null : value - invested;
    return {
      symbol, category, shares, invested, value,
      priceUsd: price === null ? null : price / usd, priceEur: price,
      costUsd: invested / shares / usd, costEur: invested / shares,
      gain, gainPct: gain === null ? null : (gain / invested) * 100,
    };
  });
  const columns = ['Symbol', 'Category', 'Shares', 'Invested (EUR)'];
  // Synthetic options: underlying, right, strike, contracts, days to expiry, premium USD, price USD.
  const options = [
    ['ALFA', 'P', 200, 1, -12, 3.1, 0.4],
    ['CHARLIE', 'C', 320, -2, 5, 4.2, 6.8],
    ['ALFA', 'C', 250, 2, 40, 5.5, 8.15],
    ['BRAVO', 'P', 7.5, -5, 40, 0.62, 0.21],
    ['DELTA', 'C', 60, 1, 210, 2.3, 1.85],
  ].map(([underlying, right, strike, contracts, days, premium, price]) => {
    const expiry = new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
    const invested = contracts * 100 * premium * usd;
    const value = contracts * 100 * price * usd;
    return {
      symbol: `${underlying}-${expiry}-${right}`, label: `${underlying} ${right === 'C' ? 'Call' : 'Put'} ${strike} ${expiry}`,
      broker: 'ibkr', underlying, right, strike, expiry, multiplier: 100, contracts, currency: 'USD', daysToExpiry: days,
      expired: days < 0, price, priceDate: '2026-03-09', priceSource: days === 40 ? 'yahoo' : 'broker', invested, value,
      gain: value - invested, gainPct: ((value - invested) / Math.abs(invested)) * 100,
    };
  });
  const portfolio = {
    filePath: '/synthetic/My_Portfolio.csv',
    error: null,
    columns,
    rows: positions.map(([symbol, category, shares, invested]) => [symbol, category, String(shares), String(invested)]),
    tickers: positions.map(([symbol]) => symbol).sort(),
    loading: false,
    analysis: { rows, options, usdRateMissing: false, updatedAt: new Date().toISOString() },
  };

  // Synthetic broker state: current, stale, not configured and CSV only.
  const card = (id, over = {}) => ({
    id, configured: false, syncing: false, stale: false, asOf: null, syncedAt: null, error: null, positions: 0, value: null,
    issues: [], skipped: [], ...over,
  });
  const synced = (value, positions, over = {}) =>
    ({ configured: true, asOf: '2026-03-09', syncedAt: '2026-03-10T08:30:00Z', positions, value, ...over });
  const brokers = {
    view: 'live',
    brokers: [
      card('ibkr', synced(18400, 6)),
      card('bitpanda', synced(5200, 2, { stale: true, asOf: '2026-03-01' })),
      card('etoro'),
      card('traderepublic', synced(9100, 4, {
        issues: [{ instrument: 'XX0000000001', name: 'Alfa', text: 'Storico incompleto' }],
      })),
      card('flatex', synced(3900, 2)),
    ],
    csvValue: 2400,
    assignments: { CHARLIE: { unassigned: { manual: 2 } } },
    allocations: [
      { symbol: 'ALFA', part: 'Others', shares: 15, manual: [], auto: [['ibkr', 10]], free: 5, excess: 0, rest: 5 },
      { symbol: 'CHARLIE', part: 'unassigned', shares: 8, manual: [['manual', 2]], auto: [['ibkr', 4], ['traderepublic', 2]], free: 0, excess: 0, rest: 2 },
      { symbol: 'COIN-A', part: 'unassigned', shares: 0.08, manual: [], auto: [['bitpanda', 0.08]], free: 0, excess: 0, rest: 0 },
      { symbol: 'DELTA.PA', part: 'Others', shares: 40, manual: [], auto: [], free: 40, excess: 0, rest: 40 },
    ],
    held: { ALFA: { ibkr: 10 }, CHARLIE: { ibkr: 4, traderepublic: 3 }, 'COIN-A': { bitpanda: 0.08 }, 'DELTA.PA': {} },
    differences: [{ broker: 'flatex', symbol: 'BRAVO.MI', csv: 300, imported: 280 }],
    git: { path: '/synthetic/Data_for_Analysis', problem: null, branch: 'main', ahead: 1, behind: 0, changes: ['Portfolio/flatex/x.csv'], otherChanges: 0 },
    found: [{ name: 'export.csv', format: 'flatex/transactions' }],
    preview: null,
  };

  const csvUpdate = {
    path: '/synthetic/My_Portfolio.csv', location: 'local', costBefore: 34600, costAfter: 36850,
    changes: [
      { symbol: 'ALFA', kind: 'changed', before: 15, after: 15, costBefore: 2600, costAfter: 2710, brokers: [['ibkr', 10]], rest: 5, note: null },
      { symbol: 'COIN-A', kind: 'changed', before: 0.08, after: 0.080002, costBefore: 2500, costAfter: 2540, brokers: [['bitpanda', 0.080002]], rest: 0, note: null },
      { symbol: 'ECHO.DE', kind: 'new', before: 0, after: 12, costBefore: 0, costAfter: 2100, brokers: [['traderepublic', 12]], rest: 0, note: null },
      { symbol: 'FOXTROT', kind: 'sold', before: 4, after: 0, costBefore: 380, costAfter: 0, brokers: [], rest: 0, note: null },
    ],
    kept: [{ symbol: 'GOLF', reason: 'IBKR non dà il costo' }],
    excluded: [{ symbol: 'CHARLIE270115C00320000', reason: 'opzione' }],
  };

  const stockResult = (request) => {
    let price = 150;
    let obv = 0;
    const history = [];
    const start = Date.UTC(2024, 7, 1);
    for (let day = 0; day < 500; day += 1) {
      const step = (random() - 0.47) * 4;
      price = Math.max(20, price + step);
      const volume = Math.round(1e6 + random() * 2e6);
      obv += Math.sign(step) * volume;
      history.push({ date: new Date(start + day * 86400000).toISOString().slice(0, 10), price: Math.round(price * 100) / 100, volume, obv, ma: null });
    }
    history.forEach((row, index) => {
      if (index + 1 >= request.maPeriod) {
        const window = history.slice(index + 1 - request.maPeriod, index + 1);
        row.ma = window.reduce((sum, item) => sum + item.price, 0) / request.maPeriod;
      }
    });
    return { ...request, start: history[0].date, end: history[history.length - 1].date, currency: 'USD', adjustedEnd: false, rows: history };
  };

  const ai = { provider: 'opencode', model: 'deepseek-v4-pro', keySet: true, models: ['deepseek-v4-pro'], envKeyAvailable: false };
  const send = (data) => setTimeout(() => window.dispatchEvent(new MessageEvent('message', { data })), 0);
  window.acquireVsCodeApi = () => ({
    postMessage: (message) => {
      if (message.type === 'ready') {
        send({ type: 'init', version: 'preview', ai, chat: [] });
        send({ type: 'portfolio', state: portfolio });
        send({ type: 'brokers', state: brokers });
        send({ type: 'csvUpdate', preview: csvUpdate });
        if (params.get('page') === 'stock') {
          send({ type: 'stockResult', result: stockResult({ symbol: 'AAPL', start: '', end: '', maPeriod: 200 }) });
        }
      }
      if (message.type === 'loadStock') send({ type: 'stockResult', result: stockResult(message.request) });
    },
    getState: () => ({ page: params.get('page') ?? 'dashboard' }),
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
  <title>Portfolio Reader (anteprima)</title>
</head>
<body>
  <div id="root"><div class="boot">Caricamento Portfolio Reader…</div></div>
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
