import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { openIdbStore } from '../src/web/kv';

describe('openIdbStore', () => {
  it('stores and reads a value', async () => {
    const store = await openIdbStore('test-db', 'files', new IDBFactory());
    await store.set('a', 'hello');
    expect(await store.get('a')).toBe('hello');
    expect(await store.get('missing')).toBeUndefined();
  });

  it('stores a Uint8Array as bytes', async () => {
    const store = await openIdbStore('test-db', 'files', new IDBFactory());
    await store.set('bytes', new Uint8Array([5, 6, 7]));
    const value = (await store.get('bytes')) as ArrayBuffer;
    expect(new Uint8Array(value)).toEqual(new Uint8Array([5, 6, 7]));
  });
});
