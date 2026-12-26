import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { installFakeGitHub } from '../scripts/fake-github.mjs';
import type { HostMessage, WebviewMessage } from '../src/types';
import { WebService } from '../src/web/webService';
import { TR_HEADER, trCsv, trRow } from './importFixtures';

const TOKEN_KEY = 'portfolioReader.secret.githubToken';

async function setup(options: {
  readOnly?: boolean; auto?: string; autoStatus?: number; before?: (files: Map<string, string>) => void;
} = {}) {
  const target: { fetch?: typeof fetch } = {};
  const fake = installFakeGitHub(target, options);
  options.before?.(fake.files);
  const store = new Map<string, string>([[TOKEN_KEY, 'synthetic-token']]);
  const hooks = { onPut: (): void => undefined };
  const messages: HostMessage[] = [];
  const reset = vi.fn();
  const service = new WebService({
    version: '0.0.0',
    storage: {
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => void store.set(key, value),
      removeItem: (key) => void store.delete(key),
      key: (index) => [...store.keys()][index] ?? null,
      get length() { return store.size; },
    },
    fetchImpl: (input, init) => {
      if (init?.method === 'PUT') hooks.onPut();
      if (options.autoStatus && String(input).includes('/git/trees/portfolio-auto')) {
        return Promise.resolve(new Response('{}', { status: options.autoStatus }));
      }
      return target.fetch!(input, init);
    },
    openUrl: () => undefined,
    reset,
    sha256: async (text) => createHash('sha256').update(text).digest('hex'),
    now: () => new Date(),
  });
  service.attach((message) => messages.push(message));
  await service.handleMessage({ type: 'ready' });
  const last = <T extends HostMessage['type']>(type: T) =>
    messages.filter((message): message is Extract<HostMessage, { type: T }> => message.type === type).at(-1)!;
  const send = (message: WebviewMessage): Promise<void> => service.handleMessage(message);
  const symbols = (): string[] => last('portfolio').state.analysis!.rows.map((row) => row.symbol);
  const puts = () => fake.requests.filter((request) => request.method === 'PUT');
  return { ...fake, store, hooks, reset, last, send, symbols, puts };
}

const buy: WebviewMessage = {
  type: 'transaction',
  input: { symbol: 'AAA', broker: 'Trade Republic', currency: 'USD', mode: 'delta', side: 'Buy', shares: 5, price: 130, date: '2026-01-02' },
};
const exportFile: WebviewMessage = {
  type: 'importFiles',
  files: [{
    name: 'tr.csv', modified: Date.parse('2026-02-03T10:00:00Z'),
    bytes: new TextEncoder().encode(trCsv(trRow({ transaction_id: 'T9', datetime: '2026-02-03T10:00:00Z' }))),
  }],
};

describe('WebService', () => {
  it('loads, changes the view and removes the token', async () => {
    const app = await setup();
    expect(app.symbols()).toContain('BTC-EUR');
    expect(app.last('cloud').state).toMatchObject({ tokenSet: true, busy: false, error: null, cryptoLive: true });
    expect(app.last('brokers').state.brokers.find((card) => card.id === 'traderepublic')?.positions).toBe(1);
    const requests = app.requests.length;
    await app.send({ type: 'setView', view: 'csv' });
    expect(app.symbols()).toEqual(['AAA', 'BBB.MI']);
    expect(app.requests).toHaveLength(requests);
    app.store.set('other', 'x');
    await app.send({ type: 'clearGithubToken' });
    expect([...app.store.keys()]).toEqual(['other']);
    expect(app.reset).toHaveBeenCalled();
  });

  it('works without a state file', async () => {
    const app = await setup({ before: (files) => files.delete('Portfolio/web/state.json') });
    expect(app.last('cloud').state.publishedAt).toBeNull();
    expect(app.symbols()).toContain('AAA');
  });

  it('writes a transaction', async () => {
    const app = await setup();
    await app.send(buy);
    expect(app.last('transactionResult').ok).toBe(true);
    expect(app.files.get('My_Portfolio.csv')).toContain('AAA;Alpha Corp;15.0;110.0;');
    expect(app.puts()).toHaveLength(1);
  });

  it('keeps the other change on a conflict', async () => {
    const app = await setup();
    const changed = `${app.files.get('My_Portfolio.csv')}CCC;Other;1.0;;;;;;;;Stock;;;;;;;;;\n`;
    app.hooks.onPut = () => void app.files.set('My_Portfolio.csv', changed);
    await app.send(buy);
    expect(app.last('transactionResult')).toMatchObject({ ok: false });
    expect(app.last('transactionResult').message).toContain('cambiato su GitHub');
    expect(app.files.get('My_Portfolio.csv')).toBe(changed);
    expect(app.puts()).toHaveLength(1);
  });

  it('cannot write with a read-only token', async () => {
    const app = await setup({ readOnly: true });
    await app.send(buy);
    expect(app.last('transactionResult').message).toContain('Read and write');
  });

  it('previews, confirms and does not import the same file twice', async () => {
    const app = await setup();
    const count = app.files.size;
    await app.send(exportFile);
    expect(app.last('brokers').state.preview?.files[0]).toMatchObject({ newRows: 1 });
    expect(app.files.size).toBe(count);
    await app.send({ type: 'importConfirm' });
    expect(app.files.size).toBe(count + 1);
    const [path] = [...app.files.keys()].filter((key) => key.includes('2026-02-03'));
    expect(path).toMatch(/^Portfolio\/trade-republic\/transactions\/2026-02-03_2026-02-03_[0-9a-f]{8}\.csv$/);
    expect(app.files.get(path!)!.split('\n')[0]).toContain(TR_HEADER.split(',')[0]);
    expect(app.last('brokers').state.preview).toBeNull();
    await app.send(exportFile);
    expect(app.last('brokers').state.preview?.files[0]).toMatchObject({ newRows: 0, duplicates: 1 });
    await app.send({ type: 'importConfirm' });
    expect(app.files.size).toBe(count + 1);
    expect(app.puts()).toHaveLength(1);
  });

  // A failed broker keeps a snapshot that is older than the check.
  const synced = (at: string): string => new Date(Date.parse(at) - 1000).toISOString();
  const auto = (at: string, price: number): string => JSON.stringify({
    version: 1, checkedAt: at, pricesAt: at, pricesError: null,
    market: { quotes: [['AAA', { price, currency: 'USD' }]], rates: { EUR: 1, USD: 0.9 }, tickers: [] },
    brokers: {
      ibkr: {
        checkedAt: at, error: 'IBKR: errore di prova',
        snapshot: {
          broker: 'ibkr', asOf: at.slice(0, 10), syncedAt: synced(at), skipped: [],
          positions: [{
            symbol: 'AUT', isin: null, name: 'Auto', category: 'Stock', shares: 1, currency: 'USD', invested: 1,
            price: null, priceSource: 'yahoo', issue: null,
          }],
        },
      },
    },
  });
  const price = (app: Awaited<ReturnType<typeof setup>>): number | null =>
    app.last('portfolio').state.analysis!.rows.find((row) => row.symbol === 'AAA')!.priceUsd;
  const ibkr = (app: Awaited<ReturnType<typeof setup>>) =>
    app.last('brokers').state.brokers.find((card) => card.id === 'ibkr')!;

  it('uses newer automatic data', async () => {
    const at = new Date(Date.now() + 60_000).toISOString();
    const app = await setup({ auto: auto(at, 160) });
    expect(price(app)).toBeCloseTo(160);
    expect(app.symbols()).toContain('AUT');
    expect(ibkr(app)).toMatchObject({ syncedAt: synced(at), error: 'IBKR: errore di prova' });
    expect(app.last('cloud').state).toMatchObject({ error: null, pricesAt: at, auto: { checkedAt: at } });
  });

  it('keeps newer published data', async () => {
    const app = await setup({ auto: auto('2020-01-01T00:00:00.000Z', 160) });
    expect(price(app)).toBeCloseTo(150);
    expect(app.symbols()).not.toContain('AUT');
    expect(ibkr(app).error).toBeNull();
    expect(app.last('cloud').state.pricesAt).toBe(app.last('cloud').state.publishedAt);
  });

  it('loads without the branch of the automatic data', async () => {
    const app = await setup();
    expect(app.last('cloud').state).toMatchObject({ error: null, auto: null });
  });

  it('loads with invalid automatic data or a server error', async () => {
    for (const options of [{ auto: '{}' }, { autoStatus: 500 }]) {
      const app = await setup(options);
      expect(app.symbols()).toContain('AAA');
      expect(app.last('cloud').state).toMatchObject({
        auto: null, error: "Dati automatici non disponibili: uso l'ultima pubblicazione.",
      });
    }
  });
});
