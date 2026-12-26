import Module from 'node:module';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// Synthetic data only. Keep the fixture in step with test/fixture.ts.
const fixtureSource = readFileSync('test/fixture.ts', 'utf8');
const header = /HEADER = '([^']*)'/.exec(fixtureSource)[1];
const fixtureCsv = /CSV = `([^`]*)`/.exec(fixtureSource)[1].replace('${HEADER}', header);

// Synthetic Yahoo answers: the script needs no network.
const prices = { AAA: [150, 'USD'], 'BBB.MI': [120, 'EUR'], 'USDEUR=X': [0.9, 'EUR'] };
globalThis.fetch = async (input) => {
  const symbol = decodeURIComponent(new URL(String(input)).pathname.split('/').at(-1));
  const found = prices[symbol];
  if (!found) return new Response('{}', { status: 404 });
  const [close, currency] = found;
  const timestamp = [Date.parse('2026-01-02T15:00:00Z') / 1000, Date.parse('2026-01-05T15:00:00Z') / 1000];
  const result = { meta: { currency }, timestamp, indicators: { quote: [{ close: [close, close], volume: [1, 2] }] } };
  return new Response(JSON.stringify({ chart: { result: [result] } }), { status: 200 });
};

const projectRoot = resolve('.');
const storage = mkdtempSync(join(tmpdir(), 'portfolio-host-smoke-'));
const workspace = mkdtempSync(join(tmpdir(), 'portfolio-host-ws-'));
const messages = [];
const commands = new Map();
let webviewReceive = null;
let disposed = false;
const csvPath = join(storage, 'portfolio.csv');
writeFileSync(csvPath, fixtureCsv);

function uri(fsPath) {
  return {
    fsPath,
    scheme: 'file',
    path: fsPath,
    toString: () => `file://${fsPath}`,
  };
}

const config = {
  get(key) {
    const values = { csvPath, defaultProvider: 'opencode', defaultModel: 'deepseek-v4-pro', 'claudeCode.path': 'claude' };
    return values[key];
  },
  async update() {},
};

const view = {
  title: 'Portfolio',
  description: undefined,
  badge: undefined,
  visible: true,
  webview: {
    html: '',
    options: {},
    cspSource: 'vscode-webview://smoke',
    asWebviewUri: (value) => value,
    onDidReceiveMessage(callback) {
      webviewReceive = callback;
      return { dispose() {} };
    },
    async postMessage(message) {
      messages.push(message);
      return true;
    },
  },
  onDidDispose(callback) {
    view.disposeCallback = callback;
    return { dispose() {} };
  },
  onDidChangeVisibility() {
    return { dispose() {} };
  },
  show() {
    view.visible = true;
  },
  dispose() {
    disposed = true;
    view.disposeCallback?.();
  },
};

let viewProvider = null;
let viewResolved = false;

function resolveView() {
  if (viewResolved) return;
  viewResolved = true;
  viewProvider?.resolveWebviewView(view, { subscriptions: [] }, {});
}

const vscodeMock = {
  ViewColumn: { One: 1 },
  ConfigurationTarget: { Global: 1 },
  Uri: {
    file: (value) => uri(value),
    joinPath: (base, ...parts) => uri(join(base.fsPath ?? String(base), ...parts)),
    parse: (value) => uri(value),
  },
  window: {
    createOutputChannel: () => ({ appendLine() {}, dispose() {} }),
    registerWebviewViewProvider: (id, provider) => {
      if (id !== 'portfolioReader.dashboardView') throw new Error(`unexpected view id: ${id}`);
      viewProvider = provider;
      return { dispose() {} };
    },
    showOpenDialog: async () => undefined,
    showSaveDialog: async () => undefined,
    showErrorMessage: async () => undefined,
    showWarningMessage: async () => undefined,
    showInformationMessage: async () => undefined,
  },
  workspace: {
    workspaceFolders: [{ uri: uri(workspace) }],
    getConfiguration: () => config,
    onDidChangeConfiguration: () => ({ dispose() {} }),
  },
  commands: {
    registerCommand(name, callback) {
      commands.set(name, callback);
      return { dispose() {} };
    },
    async executeCommand(name) {
      if (name === 'portfolioReader.dashboardView.focus') resolveView();
      return undefined;
    },
  },
};

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'vscode') return vscodeMock;
  return originalLoad.call(this, request, parent, isMain);
};

const context = {
  extensionUri: uri(projectRoot),
  extensionPath: projectRoot,
  globalStorageUri: uri(storage),
  subscriptions: [],
  extension: { packageJSON: { version: '0.1.0' } },
  globalState: {
    values: new Map(),
    get(key) {
      return this.values.get(key);
    },
    async update(key, value) {
      this.values.set(key, value);
    },
  },
  secrets: {
    values: new Map(),
    async get(key) {
      return this.values.get(key);
    },
    async store(key, value) {
      this.values.set(key, value);
    },
    async delete(key) {
      this.values.delete(key);
    },
  },
};

try {
  const extension = await import('../dist/extension.js');
  extension.activate(context);

  for (const name of ['openDashboard', 'addTransaction', 'openChat']) {
    if (!commands.has(`portfolioReader.${name}`)) throw new Error(`${name} command missing`);
  }
  if (!viewProvider) throw new Error('webview view provider missing');

  await commands.get('portfolioReader.openDashboard')();
  if (!view.webview.html.includes('webview.js')) throw new Error('webview HTML missing script');
  if (!view.webview.html.includes('nonce-')) throw new Error('CSP nonce missing');
  if (!view.webview.html.includes('plotly.min.js')) throw new Error('plotly missing');
  if (typeof webviewReceive !== 'function') throw new Error('message handler missing');

  await webviewReceive({ type: 'ready' });
  const last = (type) => messages.filter((message) => message.type === type).at(-1);
  if (!last('init')) throw new Error(`init not sent; messages=${messages.map((m) => m.type)}`);
  const portfolio = last('portfolio').state;
  if (portfolio.loading || portfolio.analysis?.rows.length !== 2) {
    throw new Error(`final portfolio wrong: ${JSON.stringify(portfolio)}`);
  }
  if (portfolio.analysis.rows[0].value !== 1350) throw new Error(`value: ${portfolio.analysis.rows[0].value}`);

  await webviewReceive({
    type: 'transaction',
    input: { symbol: 'AAA', broker: 'Trade Republic', currency: 'USD', mode: 'delta', side: 'Buy', shares: 5, price: 130, date: '2026-01-02' },
  });
  if (!last('transactionResult')?.ok) throw new Error(`transaction failed: ${last('transactionResult')?.message}`);
  const saved = readFileSync(csvPath, 'utf8');
  if (!saved.includes('AAA;Alpha Corp;15.0;110.0;')) throw new Error(`file not updated: ${saved}`);
  if (saved.split('\n')[2] !== fixtureCsv.split('\n')[2]) {
    throw new Error('the other row changed');
  }

  await webviewReceive({ type: 'loadStock', request: { symbol: ' aaa ', start: '2026-01-01', end: '2026-01-06', maPeriod: 2 } });
  const stock = last('stockResult')?.result;
  if (!stock || stock.symbol !== 'AAA' || stock.rows.length !== 6) {
    throw new Error(`stock wrong: ${JSON.stringify(last('stockError') ?? stock)}`);
  }

  view.dispose();
  if (!disposed) throw new Error('view dispose failed');
  extension.deactivate();
  console.log(`host smoke ok: rows=${portfolio.analysis.rows.length}, messages=${messages.length}`);
} finally {
  Module._load = originalLoad;
  rmSync(storage, { recursive: true, force: true });
  rmSync(workspace, { recursive: true, force: true });
}
