import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// `import type` is erased at build time: only value imports are a problem.
const FORBIDDEN = /^(?!import type ).*from ['"](vscode|node:[a-z/]+|child_process)['"]/;

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? listFiles(full) : [full];
  });
}
const relative = (dir: string): string[] => listFiles(resolve(dir)).map((file) => file.slice(resolve('.').length + 1));

const FILES = [
  ...relative('src/web'), ...relative('src/webview-ui'), ...relative('src/core'),
  'src/importers/ledger.ts', 'src/importers/index.ts', 'src/types.ts',
];

describe('shared code imports', () => {
  it.each(FILES)('%s has no Node or VS Code import', (file) => {
    expect(existsSync(resolve(file))).toBe(true);
    const lines = readFileSync(resolve(file), 'utf8').split(/\r?\n/);
    expect(lines.filter((line) => FORBIDDEN.test(line))).toEqual([]);
  });

  it('keeps AI and broker adapters out of src/web', () => {
    for (const file of listFiles(resolve('src/web'))) {
      expect(readFileSync(file, 'utf8')).not.toMatch(/ai\/|brokers\/(http|bitpanda|etoro|ibkrFlex)/);
    }
  });
});
