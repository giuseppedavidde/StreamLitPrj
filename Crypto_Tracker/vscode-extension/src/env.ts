import { existsSync, readFileSync, statSync } from 'node:fs';

interface CacheEntry {
  mtimeMs: number;
  values: Record<string, string>;
}

export class DotEnv {
  private readonly files: string[];
  private readonly cache = new Map<string, CacheEntry>();

  /** File paths, in search order. */
  constructor(files: readonly string[]) {
    this.files = [...new Set(files.filter(Boolean))];
  }

  get(name: string): string | undefined {
    for (const file of this.files) {
      const values = this.read(file);
      if (values[name]) return values[name];
    }
    return undefined;
  }

  private read(file: string): Record<string, string> {
    if (!existsSync(file)) return {};
    try {
      const mtimeMs = statSync(file).mtimeMs;
      const cached = this.cache.get(file);
      if (cached && cached.mtimeMs === mtimeMs) return cached.values;
      const values = parseDotEnv(readFileSync(file, 'utf8'));
      this.cache.set(file, { mtimeMs, values });
      return values;
    } catch {
      return {};
    }
  }
}

export function parseDotEnv(text: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    const key = match[1] ?? '';
    let value = (match[2] ?? '').trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    values[key] = value;
  }
  return values;
}

/** The `.env` search order: the setting first, then the workspace folders. */
export function envPaths(setting: string, folders: readonly string[]): string[] {
  const places = ['Crypto_Tracker/.env', '.env', 'StreamLitPrj/Crypto_Tracker/.env'];
  return [setting, ...places.flatMap((place) => folders.map((folder) => `${folder}/${place}`))].filter(Boolean);
}
