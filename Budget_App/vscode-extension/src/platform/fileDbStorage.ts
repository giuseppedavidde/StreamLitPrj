import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname } from 'node:path';
import { BudgetDb, formatLocalDateTime, type DbStorage } from '../db';

export class FileDbStorage implements DbStorage {
  constructor(private readonly dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true });
  }

  get location(): string {
    return this.dbPath;
  }

  async read(): Promise<Uint8Array | null> {
    if (!existsSync(this.dbPath)) return null;
    return new Uint8Array(readFileSync(this.dbPath));
  }

  quarantine(): void {
    try {
      copyFileSync(this.dbPath, `${this.dbPath}.corrupt-${Date.now()}`);
    } catch {
      // ignore
    }
  }

  write(bytes: Uint8Array): void {
    const target = this.dbPath;
    const temp = `${target}.tmp`;
    writeFileSync(temp, bytes);
    try {
      renameSync(temp, target);
    } catch {
      try {
        unlinkSync(target);
      } catch {
        // ignore
      }
      renameSync(temp, target);
    }
  }

  backup(): void {
    if (existsSync(this.dbPath)) {
      try {
        copyFileSync(this.dbPath, `${this.dbPath}.bak`);
      } catch {
        // A failed backup must not block the write; the next one will retry.
      }
    }
  }

  stats(): { sizeKb: number; backupTime: string | null } {
    let sizeKb = 0;
    if (existsSync(this.dbPath)) {
      try {
        sizeKb = statSync(this.dbPath).size / 1024;
      } catch {
        sizeKb = 0;
      }
    }
    let backupTime: string | null = null;
    const backup = `${this.dbPath}.bak`;
    if (existsSync(backup)) {
      try {
        backupTime = formatLocalDateTime(statSync(backup).mtime);
      } catch {
        backupTime = null;
      }
    }
    return { sizeKb, backupTime };
  }
}

/** Returns undefined when the file is missing or is not valid JSON. */
export function readJsonFile(path: string): unknown | undefined {
  if (!existsSync(path)) return undefined;
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as unknown;
  } catch {
    return undefined;
  }
}

export async function openFileDb(options: {
  dbPath: string;
  seedPath: string;
  wasmPath: string;
}): Promise<BudgetDb> {
  return BudgetDb.open({
    storage: new FileDbStorage(options.dbPath),
    locateWasm: () => options.wasmPath,
    merchantSeed: readJsonFile(options.seedPath),
  });
}
