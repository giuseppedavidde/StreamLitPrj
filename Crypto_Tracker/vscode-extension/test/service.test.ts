import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ui = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, answers: [] as (string | undefined)[], modals: [] as string[] }));
vi.mock('vscode', () => ({
  workspace: {
    workspaceFolders: [],
    getConfiguration: () => ({ get: (key: string) => ui.settings[key], update: async () => undefined }),
  },
  window: {
    showWarningMessage: async (message: string) => { ui.modals.push(message); return ui.answers.shift(); },
    showInformationMessage: async () => undefined,
    showOpenDialog: async () => undefined,
  },
  commands: { executeCommand: async () => undefined },
  ConfigurationTarget: { Global: 1 },
}));

import { CryptoService } from '../src/service';
import type { AppState, HostMessage } from '../src/types';

const TOKEN = 'synthetic-token-value';
const CSV = 'Symbol;Name;Shares;Share Cost (EUR);Invested (EUR)\nBTC;Bitcoin;1.0;100.0;100.0\n';

let directory: string;
let remote: { text: string; sha: string };
let puts: { sha: string; text: string }[];
let online: boolean;
let onPut: (body: { sha: string; text: string }) => Response | 'lost' | undefined;
let getFails: boolean;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'crypto-service-'));
  writeFileSync(join(directory, '.env'), `GITHUB_TOKEN=${TOKEN}\n`);
  ui.settings = { envPath: join(directory, '.env'), 'github.repository': 'o/r', 'github.path': 'p.csv', dustPercent: 2 };
  ui.answers = [];
  ui.modals = [];
  remote = { text: CSV, sha: 's1' };
  puts = [];
  online = true;
  getFails = false;
  onPut = () => undefined;
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    if (!online) throw new Error('offline');
    const url = new URL(String(input));
    if (url.host !== 'api.github.com') return json({}, 404);
    if (init?.method !== 'PUT') {
      if (getFails) throw new Error('offline');
      return json({ sha: remote.sha, encoding: 'base64', content: Buffer.from(remote.text).toString('base64') });
    }
    const body = JSON.parse(init.body as string);
    const sent = { sha: body.sha as string, text: Buffer.from(body.content, 'base64').toString() };
    puts.push(sent);
    const special = onPut(sent);
    if (special === 'lost') throw new Error('socket closed');
    if (special) return special;
    remote = { text: sent.text, sha: `s${puts.length + 1}` };
    return json({ content: { sha: remote.sha } });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(directory, { recursive: true, force: true });
});

function create() {
  const state = new Map<string, unknown>();
  const messages: HostMessage[] = [];
  const log: string[] = [];
  const service = new CryptoService(
    {
      globalStorageUri: { fsPath: join(directory, 'storage') },
      extensionUri: { fsPath: directory },
      globalState: { get: (key: string) => state.get(key), update: async (key: string, value: unknown) => { state.set(key, value); } },
      secrets: { get: async () => undefined, store: async () => undefined, delete: async () => undefined },
    } as never,
    { appendLine: (line: string) => log.push(line) } as never,
    () => undefined,
  );
  service.attach((message) => messages.push(message));
  return { service, messages, log };
}

const buy = (service: CryptoService) => service.handle(
  { type: 'addTransaction', symbol: 'BTC', invested: 50, quantity: 0.5, staking: false, date: '' }, () => undefined,
);
const state = (service: CryptoService): AppState => service.state();

describe('CryptoService', () => {
  it('pulls, adds a transaction and pushes with the sha of the pull', async () => {
    const { service, messages, log } = create();
    await service.pull();
    await buy(service);
    expect(state(service).canPush).toBe(true);
    ui.answers = ['Invia a GitHub'];
    await service.push();
    expect(puts).toHaveLength(1);
    expect(puts[0]!.sha).toBe('s1');
    expect(puts[0]!.text).toContain('BTC;Bitcoin;1.5;100.0;150.0');
    expect(state(service).operations).toEqual([]);
    expect(JSON.stringify([messages, log])).not.toContain(TOKEN);
    expect(readFileSync(join(directory, 'storage', 'portfolio.json'), 'utf8')).not.toContain(TOKEN);
  });

  it('does nothing when the user cancels the modal', async () => {
    const { service } = create();
    await service.pull();
    await buy(service);
    await service.push();
    expect(ui.modals).toHaveLength(1);
    expect(puts).toHaveLength(0);
    expect(state(service).operations).toHaveLength(1);
  });

  it('keeps the changes after a conflict and never sends a second PUT', async () => {
    const { service } = create();
    await service.pull();
    await buy(service);
    onPut = () => {
      remote = { text: CSV.replace('1.0', '2.0'), sha: 'other' };
      return json({}, 409);
    };
    ui.answers = ['Invia a GitHub'];
    await service.push();
    expect(puts).toHaveLength(1);
    expect(state(service).operations).toHaveLength(1);
    expect(state(service).problem?.message).toMatch(/cambiato su GitHub/);
    // The next pull applies the transaction to the new text.
    await service.pull();
    expect(state(service).rows[0]!.shares).toBe(2.5);
    expect(ui.modals).toHaveLength(1);
  });

  it('counts a lost response as a success', async () => {
    const { service } = create();
    await service.pull();
    await buy(service);
    onPut = (sent) => {
      remote = { text: sent.text, sha: 's9' };
      return 'lost';
    };
    ui.answers = ['Invia a GitHub'];
    await service.push();
    expect(state(service).operations).toEqual([]);
    expect(state(service).rows[0]!.shares).toBe(1.5);
  });

  it('asks before a second apply after an uncertain push', async () => {
    const { service } = create();
    await service.pull();
    await buy(service);
    onPut = (sent) => {
      remote = { text: `${sent.text}ADA;Cardano;1;1;1\n`, sha: 's9' };
      getFails = true;
      return 'lost';
    };
    ui.answers = ['Invia a GitHub'];
    await service.push();
    expect(state(service).operations).toHaveLength(1);
    getFails = false;
    ui.answers = ['Scarta le modifiche'];
    await service.pull();
    expect(ui.modals.at(-1)).toMatch(/può essere riuscito/);
    expect(state(service).operations).toEqual([]);
    expect(state(service).rows[0]!.shares).toBe(1.5);
  });

  it('drops the operations when the remote text already has them', async () => {
    const { service } = create();
    await service.pull();
    await buy(service);
    remote = { text: CSV.replace('1.0;100.0;100.0', '1.5;100.0;150.0'), sha: 's5' };
    await service.pull();
    expect(state(service).operations).toEqual([]);
  });

  it('shows the cache without a network', async () => {
    const first = create();
    await first.service.pull();
    await buy(first.service);
    online = false;
    const second = create();
    await second.service.start();
    const shown = state(second.service);
    expect([shown.source, shown.rows[0]!.shares, shown.operations.length]).toEqual(['cache', 1.5, 1]);
    expect(shown.problem?.message).toMatch(/copia salvata/);
  });
});
