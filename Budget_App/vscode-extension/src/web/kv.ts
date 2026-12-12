export interface KeyValueStore {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
}

export class MemoryKeyValueStore implements KeyValueStore {
  private readonly map = new Map<string, unknown>();

  async get(key: string): Promise<unknown> {
    return this.map.get(key);
  }

  async set(key: string, value: unknown): Promise<void> {
    this.map.set(key, value);
  }
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB: errore'));
  });
}

export async function openIdbStore(
  dbName = 'budget-app',
  storeName = 'files',
  factory: IDBFactory = indexedDB,
): Promise<KeyValueStore> {
  const open = factory.open(dbName, 1);
  open.onupgradeneeded = () => {
    if (!open.result.objectStoreNames.contains(storeName)) {
      open.result.createObjectStore(storeName);
    }
  };
  const db = await requestResult(open);
  return {
    async get(key: string): Promise<unknown> {
      const transaction = db.transaction(storeName, 'readonly');
      return requestResult(transaction.objectStore(storeName).get(key));
    },
    set(key: string, value: unknown): Promise<void> {
      return new Promise((resolve, reject) => {
        const transaction = db.transaction(storeName, 'readwrite');
        const stored = value instanceof Uint8Array ? value.slice().buffer : value;
        transaction.objectStore(storeName).put(stored, key);
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB: errore'));
        transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB: interrotto'));
      });
    },
  };
}
