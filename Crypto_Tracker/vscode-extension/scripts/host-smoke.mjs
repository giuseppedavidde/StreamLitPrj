// Runs the built extension with a fake VS Code and a fake network. The token is false.
import Module, { createRequire } from 'node:module';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const TOKEN = 'ghp_' + 'SyntheticFalseToken0123456789';
const storage = mkdtempSync(join(tmpdir(), 'crypto-host-smoke-'));
const envFile = join(storage, 'false.env');
writeFileSync(envFile, `GITHUB_TOKEN=${TOKEN}\n`);

const expect = (condition, message) => {
  if (!condition) throw new Error(message);
};
let remote = { sha: 's1', text: 'Symbol;Name;Shares;Share Cost (EUR);Invested (EUR)\nBTC;Bitcoin;1.0;100.0;100.0\n' };
const puts = [];
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
globalThis.fetch = async (input, init) => {
  const url = new URL(String(input));
  if (url.host === 'api.github.com') {
    if (init?.method === 'PUT') {
      const body = JSON.parse(init.body);
      puts.push(body);
      remote = { sha: 's2', text: Buffer.from(body.content, 'base64').toString() };
      return json({ content: { sha: 's2' } });
    }
    return json({ sha: remote.sha, encoding: 'base64', content: Buffer.from(remote.text).toString('base64') });
  }
  if (url.host === 'api.bitpanda.com') return json({ BTC: { EUR: '150.0' } });
  if (url.host.endsWith('yahoo.com')) {
    const timestamp = Array.from({ length: 60 }, (_, i) => Date.parse('2026-01-01T00:00:00Z') / 1000 + i * 86400);
    const values = timestamp.map((_, i) => 100 + i);
    return json({ chart: { result: [{ timestamp, indicators: { quote: [{ close: values, high: values, low: values, volume: values }] } }] } });
  }
  return json({}, 404);
};

const messages = [];
const logs = [];
const commands = new Map();
const settings = {
  envPath: envFile, 'github.repository': 'owner/repo', 'github.path': 'p.csv', dustPercent: 2,
  defaultProvider: 'opencode', defaultModel: 'deepseek-v4-pro',
};
let receive;
let provider;
let html = '';
const uri = (fsPath) => ({ fsPath, toString: () => `file://${fsPath}` });
const disposable = { dispose() {} };
const vscode = {
  Uri: { joinPath: (base, ...parts) => uri(join(base.fsPath, ...parts)) },
  ViewColumn: { Active: -1 },
  ConfigurationTarget: { Global: 1 },
  workspace: {
    workspaceFolders: [],
    getConfiguration: () => ({ get: (key) => settings[key], update: async () => {} }),
    onDidChangeConfiguration: () => disposable,
  },
  commands: {
    registerCommand: (name, callback) => (commands.set(name, callback), disposable),
    executeCommand: async () => {},
  },
  window: {
    createOutputChannel: () => ({ appendLine: (line) => logs.push(line), dispose() {} }),
    registerWebviewViewProvider: (_id, value) => ((provider = value), disposable),
    showWarningMessage: async (message, options, confirm) => (logs.push(message, options.detail), confirm),
    showInformationMessage: async (message) => void logs.push(message),
    showOpenDialog: async () => undefined,
  },
};
const load = Module._load;
Module._load = function (request, ...rest) {
  return request === 'vscode' ? vscode : load.call(this, request, ...rest);
};

const require = createRequire(import.meta.url);
const extension = require(resolve('dist/extension.js'));
const secrets = new Map();
const globalState = new Map();
const context = {
  subscriptions: [],
  extensionUri: uri(resolve('.')),
  globalStorageUri: uri(join(storage, 'global')),
  globalState: { get: (key) => globalState.get(key), update: async (key, value) => void globalState.set(key, value) },
  secrets: { get: async (key) => secrets.get(key), store: async (key, value) => void secrets.set(key, value), delete: async (key) => void secrets.delete(key) },
};
extension.activate(context);
for (const name of ['openDashboard', 'pull', 'push', 'addTransaction', 'importBitpanda', 'refresh', 'selectEnv']) {
  expect(commands.has(`cryptoTracker.${name}`), `command missing: ${name}`);
}
provider.resolveWebviewView({
  webview: {
    set html(value) { html = value; },
    get html() { return html; },
    options: {},
    cspSource: 'vscode-webview://smoke',
    asWebviewUri: (value) => value,
    onDidReceiveMessage: (callback) => ((receive = callback), disposable),
    postMessage: async (message) => (messages.push(structuredClone(message)), true),
  },
  onDidDispose: () => disposable,
});
expect(html.includes("default-src 'none'") && html.includes('data-surface="sidebar"'), 'HTML wrong');

const state = () => messages.filter((message) => message.type === 'state').at(-1).state;
await receive({ type: 'ready' });
expect(state().source === 'github' && state().rows[0].price === 150, 'pull or price failed');
expect(state().history.length === 60, 'history missing');
await receive({ type: 'addTransaction', symbol: 'BTC', invested: 50, quantity: 0.5, staking: false, date: '2026-02-03' });
expect(state().canPush && state().changes[0].symbol === 'BTC', 'transaction failed');
await receive({ type: 'addTransaction', symbol: 'BTC', invested: 'x' });
await receive({ type: 'push' });
expect(puts.length === 1 && puts[0].sha === 's1', 'push failed');
expect(state().operations.length === 0 && remote.text.includes('BTC;Bitcoin;1.5;100.0;150.0;2026-02-03'), 'push content wrong');

const files = readdirSync(join(storage, 'global')).map((name) => readFileSync(join(storage, 'global', name), 'utf8'));
for (const [label, text] of [['messages', JSON.stringify(messages)], ['html', html], ['logs', JSON.stringify(logs)], ['storage', files.join()]]) {
  expect(!text.includes(TOKEN), `token found in ${label}`);
}
rmSync(storage, { recursive: true, force: true });
console.log('[smoke:host] pull, transaction and push ok; the token is absent from messages, HTML, logs and storage');
