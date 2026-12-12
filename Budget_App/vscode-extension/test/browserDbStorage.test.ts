import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { BudgetDb } from '../src/db';
import { BrowserDbStorage } from '../src/web/browserDbStorage';
import { MemoryKeyValueStore, type KeyValueStore } from '../src/web/kv';
import type { MonthlyRow } from '../src/types';

const wasm = resolve('node_modules/sql.js/dist/sql-wasm.wasm');

describe('BrowserDbStorage', () => {
  it('returns null for a new storage', async () => {
    const storage = await BrowserDbStorage.create(new MemoryKeyValueStore());
    expect(await storage.read()).toBeNull();
  });

  it('persists bytes in the key-value store', async () => {
    const kv = new MemoryKeyValueStore();
    const storage = await BrowserDbStorage.create(kv);
    storage.write(new Uint8Array([1, 2, 3]));
    await storage.flush();
    const second = await BrowserDbStorage.create(kv);
    expect(await second.read()).toEqual(new Uint8Array([1, 2, 3]));
  });

  it('backs up the current bytes', async () => {
    const storage = await BrowserDbStorage.create(new MemoryKeyValueStore());
    storage.write(new Uint8Array([9]));
    storage.backup();
    await storage.flush();
    expect(typeof storage.stats().backupTime).toBe('string');
  });

  it('reports the size in KB', async () => {
    const storage = await BrowserDbStorage.create(new MemoryKeyValueStore());
    storage.write(new Uint8Array(2048));
    expect(storage.stats().sizeKb).toBe(2);
  });

  it('keeps the last error when a write fails', async () => {
    const failing: KeyValueStore = {
      get: async () => undefined,
      set: async () => {
        throw new Error('quota');
      },
    };
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const storage = await BrowserDbStorage.create(failing);
    expect(() => storage.write(new Uint8Array([1]))).not.toThrow();
    await expect(storage.flush()).resolves.toBeUndefined();
    expect(storage.lastError?.message).toBe('quota');
    spy.mockRestore();
  });

  it('reopens a database saved through BudgetDb', async () => {
    const kv = new MemoryKeyValueStore();
    const storage = await BrowserDbStorage.create(kv);
    const db = await BudgetDb.open({
      storage,
      locateWasm: () => wasm,
      merchantSeed: [{ merchant: 'BILLA', category: 'Alimentari' }],
    });
    const row = { Year: 2025, MonthNum: 1, Month: 'January', Stipendio: 100 } as unknown as MonthlyRow;
    db.saveData([row]);
    await storage.flush();

    const reopened = await BudgetDb.open({
      storage: await BrowserDbStorage.create(kv),
      locateWasm: () => wasm,
    });
    expect(reopened.loadData()).toHaveLength(1);
    expect(reopened.getMerchantCount()).toBe(1);
  });
});
