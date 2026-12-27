/** One JSON file in the extension storage. It never holds the token. */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Operation } from './core/ledger';

export interface Saved {
  repository: string;
  path: string;
  /** null: the base is a local file. */
  sha: string | null;
  text: string;
  pulledAt: string | null;
  operations: Operation[];
  uncertainPush: boolean;
}

export class Store {
  private readonly file: string;

  constructor(private readonly directory: string) {
    this.file = join(directory, 'portfolio.json');
  }

  async load(repository: string, path: string): Promise<Saved | null> {
    try {
      const saved = JSON.parse(await readFile(this.file, 'utf8')) as Saved;
      if (saved.repository !== repository || saved.path !== path) return null;
      return typeof saved.text === 'string' && Array.isArray(saved.operations) ? saved : null;
    } catch {
      return null;
    }
  }

  async save(saved: Saved): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    const temporary = `${this.file}.tmp`;
    await writeFile(temporary, JSON.stringify(saved), { mode: 0o600 });
    await rename(temporary, this.file);
  }
}
