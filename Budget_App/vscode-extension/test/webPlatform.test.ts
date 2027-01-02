import { describe, expect, it } from 'vitest';
import type { DbStorage } from '../src/db';
import { PuterJsProvider, type PuterLike } from '../src/ai/puterjs';
import { createWebPlatform } from '../src/web/webPlatform';

function memoryStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
}

const fakeDb: DbStorage = {
  location: 'fake',
  read: async () => null,
  write: () => undefined,
  backup: () => undefined,
  quarantine: () => undefined,
  stats: () => ({ sizeKb: 0, backupTime: null }),
};

function platform(extra: Partial<Parameters<typeof createWebPlatform>[0]> = {}) {
  return createWebPlatform({
    baseUrl: 'https://x.test/app/',
    storage: memoryStorage(),
    dbStorage: fakeDb,
    version: '1.0.0',
    ...extra,
  });
}

function puter(signedIn: boolean): PuterLike {
  return { ai: { chat: async () => '' }, auth: { isSignedIn: () => signedIn } };
}

describe('createWebPlatform', () => {
  it('reads defaults and stored config', async () => {
    const web = platform();
    expect(web.getConfig('cloud.repo')).toBe('giuseppedavidde/Data_for_Analysis');
    expect(web.getConfig('cloud.path')).toBe('Budget_App/budget.db');
    expect(web.getConfig('cloud.csvPath')).toBe('Budget_App/budget_database.csv');
    await web.updateConfig('cloud.repo', 'a/b');
    expect(web.getConfig('cloud.repo')).toBe('a/b');
  });

  it('round-trips secrets', async () => {
    const web = platform();
    await web.storeSecret('k', 'v');
    expect(await web.getSecret('k')).toBe('v');
    await web.deleteSecret('k');
    expect(await web.getSecret('k')).toBeUndefined();
  });

  it('lists only browser providers', () => {
    expect(platform().ai.providers).toEqual(['puterjs', 'gemini', 'groq', 'openrouter']);
  });

  it('reports the Puter session as credential', async () => {
    expect(await platform({ getPuter: () => puter(false) }).ai.credential('puterjs')).toBe('');
    expect(await platform({ getPuter: () => puter(true) }).ai.credential('puterjs')).toBe(
      'puter-session',
    );
  });

  it('creates a Puter client only after sign-in', async () => {
    const web = platform({ getPuter: () => puter(true) });
    await expect(web.ai.createClient({ provider: 'puterjs', model: 'm' }, '')).rejects.toThrow(
      'Accedi a Puter',
    );
    const client = await web.ai.createClient({ provider: 'puterjs', model: 'm' }, 'puter-session');
    expect(client).toBeInstanceOf(PuterJsProvider);
  });

  it('downloads a file with the given MIME type', async () => {
    const calls: Array<{ name: string; blob: Blob }> = [];
    const web = platform({ download: (name, blob) => void calls.push({ name, blob }) });
    const target = await web.saveFile('a.csv', 'x', {
      label: 'CSV',
      extensions: ['csv'],
      saveLabel: 'Export',
      mime: 'text/csv;charset=utf-8',
    });
    expect(target).toBe('a.csv');
    expect(calls[0]?.name).toBe('a.csv');
    expect(calls[0]?.blob.type).toBe('text/csv;charset=utf-8');
  });

  it('builds PDF asset URLs from the base URL', () => {
    expect(platform().resolvePdfAssets().workerSrc).toBe('https://x.test/app/pdf.worker.mjs');
  });

  it('has no chat and no User-Agent', () => {
    const web = platform();
    expect(web.features.chat).toBe(false);
    expect(web.cloudUserAgent).toBe('');
  });
});

describe('web platform portfolio', () => {
  it('has no portfolio summary', async () => {
    expect(await platform().readPortfolioSummary(true)).toBeNull();
  });
});
