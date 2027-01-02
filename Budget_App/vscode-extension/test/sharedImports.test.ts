import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const FORBIDDEN = /from ['"](vscode|node:[a-z/]+|iconv-lite|child_process)['"]/;

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? listFiles(full) : [full];
  });
}

const FILES = [
  'src/core/budgetService.ts',
  'src/core/platform.ts',
  'src/core/portfolioContext.ts',
  'src/db.ts',
  'src/cloud.ts',
  'src/metrics.ts',
  'src/forecast.ts',
  'src/types.ts',
  'src/util/bytes.ts',
  'src/importer/pdf.ts',
  'src/importer/csv.ts',
  'src/importer/bankImporter.ts',
  'src/importer/classify.ts',
  'src/importer/merchant.ts',
  'src/ai/provider.ts',
  'src/ai/puterjs.ts',
  ...listFiles(resolve('src/web')).map((file) => file.slice(resolve('.').length + 1)),
  ...listFiles(resolve('src/webview-ui')).map((file) => file.slice(resolve('.').length + 1)),
];

describe('shared code imports', () => {
  it.each(FILES)('%s has no Node or VS Code import', (file) => {
    expect(existsSync(resolve(file))).toBe(true);
    const lines = readFileSync(resolve(file), 'utf8').split(/\r?\n/);
    expect(lines.filter((line) => FORBIDDEN.test(line))).toEqual([]);
  });

  it('keeps CLI providers out of src/web', () => {
    for (const file of listFiles(resolve('src/web'))) {
      const text = readFileSync(file, 'utf8');
      expect(text).not.toMatch(/ai\/(opencode|claudecode)/);
    }
  });
});
