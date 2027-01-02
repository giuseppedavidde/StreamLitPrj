import { execFileSync } from 'node:child_process';
import Module from 'node:module';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// Synthetic data only. Keep the fixture in step with test/fixture.ts.
const fixtureSource = readFileSync('test/fixture.ts', 'utf8');
const header = /HEADER = '([^']*)'/.exec(fixtureSource)[1];
const fixtureCsv = /CSV = `([^`]*)`/.exec(fixtureSource)[1].replace('${HEADER}', header);

// Synthetic Yahoo answers: the script needs no network.
const prices = { AAA: [150, 'USD'], 'BBB.MI': [120, 'EUR'], 'USDEUR=X': [0.9, 'EUR'] };
const BITPANDA_KEY = 'synthetic-bitpanda-key';
const bitpandaCalls = [];
// Synthetic Bitpanda answers.
function bitpandaAnswer(url) {
  const value = (amount) => ({ value: String(amount) });
  if (url.pathname.endsWith('/portfolio')) {
    return { data: [{ asset_id: 'btc', balance: value(0.5), currency_balance: value(20000), invested_amount: value(10000) }] };
  }
  if (url.pathname.endsWith('/assets')) {
    return { data: [{ id: 'btc', symbol: 'BTC', name: 'Bitcoin', type: 'CRYPTOCOIN' }], has_next_page: false };
  }
  return { data: [], has_next_page: false };
}
// Synthetic Flex answers: one short call.
const FLEX_STATEMENT = '<FlexQueryResponse><FlexStatements><FlexStatement toDate="2026-01-02"><OpenPositions>'
  + '<OpenPosition symbol="ZZZ   990115C00030000" description="Zeta call" assetCategory="OPT" currency="USD" '
  + 'position="-2" costBasisMoney="-500" markPrice="1.5" multiplier="100" levelOfDetail="SUMMARY" />'
  + '<OpenPosition symbol="AAA" description="Alpha Corp" assetCategory="STK" listingExchange="NASDAQ" currency="USD" '
  + 'position="4" costBasisMoney="500" markPrice="150" levelOfDetail="SUMMARY" />'
  + '</OpenPositions></FlexStatement></FlexStatements></FlexQueryResponse>';
const FLEX_SEND = '<FlexStatementResponse><Status>Success</Status><ReferenceCode>1</ReferenceCode></FlexStatementResponse>';
globalThis.fetch = async (input, init) => {
  const url = new URL(String(input));
  if (url.host === 'ndcdyn.interactivebrokers.com') {
    return new Response(url.pathname.endsWith('SendRequest') ? FLEX_SEND : FLEX_STATEMENT, { status: 200 });
  }
  if (url.host === 'api.public.bitpanda.com') {
    bitpandaCalls.push(init?.method);
    return new Response(JSON.stringify(bitpandaAnswer(url)), { status: 200 });
  }
  const symbol = decodeURIComponent(new URL(String(input)).pathname.split('/').at(-1));
  const found = prices[symbol];
  if (!found) return new Response('{}', { status: 404 });
  const [close, currency] = found;
  const timestamp = [Date.parse('2026-01-02T15:00:00Z') / 1000, Date.parse('2026-01-05T15:00:00Z') / 1000];
  const result = { meta: { currency }, timestamp, indicators: { quote: [{ close: [close, close], volume: [1, 2] }] } };
  return new Response(JSON.stringify({ chart: { result: [result] } }), { status: 200 });
};

// Git must not read the settings of the user.
process.env.GIT_CONFIG_GLOBAL = '/dev/null';
process.env.GIT_CONFIG_NOSYSTEM = '1';
const projectRoot = resolve('.');
const storage = mkdtempSync(join(tmpdir(), 'portfolio-host-smoke-'));
const workspace = mkdtempSync(join(tmpdir(), 'portfolio-host-ws-'));
const messages = [];
const commands = new Map();
let webviewReceive = null;
let disposed = false;
const csvPath = join(storage, 'portfolio.csv');
writeFileSync(csvPath, fixtureCsv);
// Temporary data repository and downloads folder: the smoke never touches real data.
const dataRepo = mkdtempSync(join(tmpdir(), 'portfolio-host-data-'));
const downloads = mkdtempSync(join(tmpdir(), 'portfolio-host-dl-'));
const remote = mkdtempSync(join(tmpdir(), 'portfolio-host-remote-'));
execFileSync('git', ['init', '-b', 'main', dataRepo], { stdio: 'pipe' });
const trPath = join(downloads, 'trade-republic.csv');
writeFileSync(trPath, [
  'datetime,account_type,category,type,asset_class,symbol,shares,amount,fee,tax,currency,transaction_id',
  '2026-01-02T10:00:00Z,DEFAULT,TRADING,BUY,STOCK,XX0000000001,3,-300,-1,,EUR,T1',
  '',
].join('\n'));
const inputs = [];
const opened = [];
const copied = [];
let dialog = [];
const aliases = {};
let warningAnswer;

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
    const values = { csvPath, dataRepoPath: dataRepo, downloadsPath: downloads, defaultProvider: 'opencode', defaultModel: 'deepseek-v4-pro', 'claudeCode.path': 'claude', instrumentAliases: aliases };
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
let sidebarClosed = false;
let panelsCreated = 0;

function resolveView() {
  viewProvider?.resolveWebviewView(view, { subscriptions: [] }, {});
}

const panel = {
  webview: view.webview,
  reveal() {},
  onDidDispose(callback) {
    panel.disposeCallback = callback;
    return { dispose() {} };
  },
  dispose() {
    disposed = true;
    panel.disposeCallback?.();
  },
};

const vscodeMock = {
  ViewColumn: { Active: -1, One: 1 },
  ConfigurationTarget: { Global: 1 },
  Uri: {
    file: (value) => uri(value),
    joinPath: (base, ...parts) => uri(join(base.fsPath ?? String(base), ...parts)),
    parse: (value) => uri(value),
  },
  window: {
    createWebviewPanel: () => {
      panelsCreated += 1;
      return panel;
    },
    createOutputChannel: () => ({ appendLine() {}, dispose() {} }),
    registerWebviewViewProvider: (id, provider) => {
      if (id !== 'portfolioReader.dashboardView') throw new Error(`unexpected view id: ${id}`);
      viewProvider = provider;
      return { dispose() {} };
    },
    showOpenDialog: async () => dialog,
    showInputBox: async () => inputs.shift(),
    showSaveDialog: async () => undefined,
    showErrorMessage: async () => undefined,
    showWarningMessage: async () => warningAnswer,
    showInformationMessage: async () => undefined,
  },
  env: {
    clipboard: { writeText: async (text) => { copied.push(text); } },
    openExternal: async (target) => {
      opened.push(target.fsPath);
      return true;
    },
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
      if (name === 'workbench.action.closeSidebar') sidebarClosed = true;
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

  for (const name of ['openDashboard', 'addTransaction', 'openChat', 'refreshSummary']) {
    if (!commands.has(`portfolioReader.${name}`)) throw new Error(`${name} command missing`);
  }
  if (!viewProvider) throw new Error('webview view provider missing');

  // A click on the Activity Bar icon resolves the view.
  resolveView();
  if (!sidebarClosed) throw new Error('sidebar not closed');
  await commands.get('portfolioReader.openDashboard')();
  if (panelsCreated !== 1) throw new Error(`expected one tab, got ${panelsCreated}`);
  if (!view.webview.html.includes('webview.js')) throw new Error('webview HTML missing script');
  if (!view.webview.html.includes('nonce-')) throw new Error('CSP nonce missing');
  if (!view.webview.html.includes('plotly.min.js')) throw new Error('plotly missing');
  if (typeof webviewReceive !== 'function') throw new Error('message handler missing');

  await webviewReceive({ type: 'ready' });
  const last = (type) => messages.filter((message) => message.type === type).at(-1);
  if (!last('init')) throw new Error(`init not sent; messages=${messages.map((m) => m.type)}`);
  // The start-up (git, sync, scan) runs in the background: wait until it is quiet.
  const idle = async () => {
    for (let count = -1; count !== messages.length;) {
      count = messages.length;
      await new Promise((done) => setTimeout(done, 400));
    }
  };
  await idle();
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

  const before = readFileSync(csvPath, 'utf8');
  const symbols = () => last('portfolio').state.analysis.rows.map((row) => row.symbol);
  inputs.push(BITPANDA_KEY);
  await webviewReceive({ type: 'brokerConfigure', broker: 'bitpanda' });
  await idle();
  if (!symbols().includes('BTC-EUR')) throw new Error(`no BTC-EUR: ${symbols()} ${last('toast')?.message}`);
  if (bitpandaCalls.length === 0 || bitpandaCalls.some((method) => method !== 'GET')) throw new Error('bitpanda calls wrong');

  inputs.push('synthetic-flex-token', '1');
  await webviewReceive({ type: 'brokerConfigure', broker: 'ibkr' });
  await idle();
  const [option] = last('portfolio').state.analysis.options;
  if (!option || Math.abs(option.value + 270) > 0.01) throw new Error(`option wrong: ${JSON.stringify(option)} ${last('toast')?.message}`);
  if (!readFileSync(join(dataRepo, 'Portfolio', 'ibkr', 'snapshot.json'), 'utf8').includes('ZZZ990115C00030000')) {
    throw new Error('option not in the snapshot');
  }
  // CSV 15 = Trade Republic 5 + 10 without a broker. IBKR holds 4 of them: no selection, no double count.
  const alpha = last('portfolio').state.analysis.rows.find((row) => row.symbol === 'AAA');
  const [allocation] = last('brokers').state.allocations;
  if (Math.abs(alpha.shares - 15) > 1e-9) throw new Error(`AAA counted wrong: ${alpha.shares}`);
  if (JSON.stringify(allocation.auto) !== '[["ibkr",4]]' || Math.abs(allocation.rest - 6) > 1e-9) {
    throw new Error(`allocation wrong: ${JSON.stringify(allocation)}`);
  }

  await webviewReceive({ type: 'copyGuidePrompt', broker: 'ibkr', text: 'from the webview' });
  if (copied.length !== 1 || !copied[0].startsWith('Crea una Activity Flex Query.')) throw new Error(`copied: ${copied}`);
  await webviewReceive({ type: 'copyGuidePrompt', broker: 'https://evil.example' });
  await webviewReceive({ type: 'copyGuidePrompt', broker: 'flatex' });
  if (copied.length !== 1) throw new Error('unexpected copy');

  dialog = [uri(trPath)];
  await webviewReceive({ type: 'importPick' });
  if (last('brokers').state.preview?.files[0]?.newRows !== 1) throw new Error(`preview wrong: ${last('toast')?.message}`);
  if (existsSync(join(dataRepo, 'Portfolio', 'trade-republic'))) throw new Error('preview wrote a file');
  await webviewReceive({ type: 'importConfirm' });
  await idle();
  if (!symbols().includes('XX0000000001')) throw new Error(`import missing: ${symbols()}`);
  if (!existsSync(join(dataRepo, 'Portfolio', 'bitpanda', 'snapshot.json'))) throw new Error('snapshot missing');

  await webviewReceive({ type: 'brokerOpen', broker: 'flatex' });
  if (opened[0] !== 'https://www.flatex.de/login') throw new Error(`opened: ${opened}`);
  await webviewReceive({ type: 'brokerOpen', broker: 'https://evil.example' });
  if (opened.length !== 1) throw new Error('unknown broker opened');
  await webviewReceive({ type: 'setView', view: 'csv' });
  if (symbols().join() !== 'AAA,BBB.MI') throw new Error(`csv view wrong: ${symbols()}`);
  if (last('portfolio').state.analysis.options.length !== 0) throw new Error('option in the CSV view');

  if (JSON.stringify(messages).includes(BITPANDA_KEY)) throw new Error('a message contains the key');
  if (readFileSync(join(dataRepo, 'Portfolio', 'bitpanda', 'snapshot.json'), 'utf8').includes(BITPANDA_KEY)) {
    throw new Error('the snapshot contains the key');
  }
  if (readFileSync(csvPath, 'utf8') !== before) throw new Error('sync or import changed the portfolio CSV');

  // Update of the CSV: preview, refusal, write, backup, and equal numbers in both views.
  aliases.NEW = 'XX0000000001';
  const preview = () => last('csvUpdate')?.preview;
  await webviewReceive({ type: 'csvUpdatePreview' });
  const planned = preview()?.changes.map((item) => `${item.symbol}:${item.kind}:${item.after}`).sort().join();
  if (planned !== 'AAA:changed:10,BBB.MI:changed:20,BTC-EUR:new:0.5,NEW:new:3') {
    throw new Error(`plan wrong: ${planned} ${JSON.stringify(preview()?.kept)} ${last('toast')?.message}`);
  }
  await webviewReceive({ type: 'csvUpdateConfirm' });
  if (readFileSync(csvPath, 'utf8') !== before) throw new Error('write without the answer of the user');
  warningAnswer = 'Scrivi';
  await webviewReceive({ type: 'csvUpdateConfirm' });
  await idle();
  const folder = readdirSync(storage).find((name) => name.startsWith('backup_'));
  if (!folder || readFileSync(join(storage, folder, 'portfolio.csv'), 'utf8') !== before) throw new Error('backup wrong');
  const held = () => last('portfolio').state.analysis.rows.filter((row) => row.shares)
    .map((row) => `${row.symbol}:${row.shares.toFixed(6)}`).sort().join();
  const csvHeld = held();
  await webviewReceive({ type: 'setView', view: 'live' });
  if (held() !== csvHeld || !csvHeld.includes('NEW:3.000000')) throw new Error(`views differ: ${csvHeld} / ${held()}`);
  await webviewReceive({ type: 'csvUpdatePreview' });
  if (preview()?.changes.length !== 0) throw new Error(`second write not empty: ${JSON.stringify(preview()?.changes)}`);
  if (execFileSync('git', ['-C', dataRepo, 'rev-list', '--all', '--count']).toString().trim() !== '0') {
    throw new Error('the extension made a commit');
  }

  // Publication for the web app: a temporary bare repository is the remote.
  const git = (...args) => execFileSync('git', ['-C', dataRepo, ...args], { stdio: 'pipe' }).toString().trim();
  execFileSync('git', ['init', '--bare', '-b', 'main', remote], { stdio: 'pipe' });
  git('config', 'user.name', 'Smoke');
  git('config', 'user.email', 'smoke@example.test');
  git('commit', '--allow-empty', '-m', 'init');
  git('remote', 'add', 'origin', remote);
  git('push', '-u', 'origin', 'main');
  warningAnswer = undefined;
  await webviewReceive({ type: 'publishWeb' });
  if (git('rev-list', '--all', '--count') !== '1') throw new Error('publication without the answer of the user');
  warningAnswer = 'Pubblica';
  await webviewReceive({ type: 'publishWeb' });
  await idle();
  const published = execFileSync('git', ['-C', remote, 'ls-tree', '-r', '--name-only', 'main']).toString();
  for (const path of ['Portfolio/web/state.json', 'Portfolio/ibkr/snapshot.json']) {
    if (!published.includes(path)) throw new Error(`not published: ${path} ${last('toast')?.message}`);
  }
  // Summary for Budget App: the internal command writes it, git never publishes it.
  const summaryPath = join(dataRepo, 'Portfolio', 'local', 'summary.json');
  rmSync(summaryPath, { force: true });
  await commands.get('portfolioReader.refreshSummary')();
  if (!existsSync(summaryPath)) throw new Error('summary not written');
  const summaryText = readFileSync(summaryPath, 'utf8');
  const summary = JSON.parse(summaryText);
  if (summary.schema !== 'portfolio-summary' || summary.options.length !== 1) throw new Error(`summary wrong: ${summaryText}`);
  for (const secret of [BITPANDA_KEY, 'synthetic-flex-token', storage]) {
    if (summaryText.includes(secret)) throw new Error(`the summary contains: ${secret}`);
  }
  if (published.includes('Portfolio/local')) throw new Error('the summary is published');
  const state = execFileSync('git', ['-C', remote, 'show', 'main:Portfolio/web/state.json']).toString();
  if (typeof JSON.parse(state).depositCosts !== 'object') throw new Error('the state file has no depositCosts');
  for (const secret of [BITPANDA_KEY, 'synthetic-flex-token', storage]) {
    if (state.includes(secret)) throw new Error(`the state file contains: ${secret}`);
  }

  panel.dispose();
  if (!disposed) throw new Error('panel dispose failed');
  extension.deactivate();
  console.log(`host smoke ok: rows=${portfolio.analysis.rows.length}, messages=${messages.length}`);
} finally {
  Module._load = originalLoad;
  rmSync(storage, { recursive: true, force: true });
  rmSync(workspace, { recursive: true, force: true });
  rmSync(dataRepo, { recursive: true, force: true });
  rmSync(downloads, { recursive: true, force: true });
  rmSync(remote, { recursive: true, force: true });
}
