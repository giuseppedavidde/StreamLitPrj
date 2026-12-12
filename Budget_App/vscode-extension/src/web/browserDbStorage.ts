import { formatLocalDateTime, type DbStorage } from '../db';
import type { KeyValueStore } from './kv';

const MAIN = 'budget.db';
const BACKUP = 'budget.db.bak';
const BACKUP_TIME = 'budget.db.bakTime';
const CORRUPT = 'budget.db.corrupt';

function toBytes(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return new Uint8Array(value);
  if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0));
  return null;
}

/** Keeps the bytes in memory and writes them to a key-value store in the background. */
export class BrowserDbStorage implements DbStorage {
  lastError: Error | null = null;
  private pending: Promise<void> = Promise.resolve();

  private constructor(
    private readonly kv: KeyValueStore,
    readonly location: string,
    private main: Uint8Array | null,
    private backupBytes: Uint8Array | null,
    private backupTime: string | null,
  ) {}

  static async create(
    kv: KeyValueStore,
    location = 'IndexedDB (questo browser)',
  ): Promise<BrowserDbStorage> {
    const main = toBytes(await kv.get(MAIN));
    const backup = toBytes(await kv.get(BACKUP));
    const time = await kv.get(BACKUP_TIME);
    return new BrowserDbStorage(
      kv,
      location,
      main,
      backup,
      typeof time === 'string' ? time : null,
    );
  }

  async read(): Promise<Uint8Array | null> {
    return this.main ? new Uint8Array(this.main) : null;
  }

  private enqueue(key: string, value: unknown): void {
    this.pending = this.pending
      .then(() => this.kv.set(key, value))
      .catch((error: unknown) => {
        this.lastError = error instanceof Error ? error : new Error(String(error));
        console.error('[storage] scrittura non riuscita', this.lastError);
      });
  }

  write(bytes: Uint8Array): void {
    this.main = new Uint8Array(bytes);
    this.enqueue(MAIN, new Uint8Array(this.main));
  }

  backup(): void {
    if (!this.main) return;
    this.backupBytes = new Uint8Array(this.main);
    this.backupTime = formatLocalDateTime(new Date());
    this.enqueue(BACKUP, new Uint8Array(this.backupBytes));
    this.enqueue(BACKUP_TIME, this.backupTime);
  }

  quarantine(): void {
    if (this.main) this.enqueue(CORRUPT, new Uint8Array(this.main));
  }

  stats(): { sizeKb: number; backupTime: string | null } {
    return { sizeKb: (this.main?.length ?? 0) / 1024, backupTime: this.backupTime };
  }

  flush(): Promise<void> {
    return this.pending;
  }
}
