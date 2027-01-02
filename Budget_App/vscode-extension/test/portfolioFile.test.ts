import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPortfolioReader, findPortfolioSummary } from '../src/platform/portfolioFile';

let base: string;
let repo: string;
let file: string;

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'budget-portfolio-'));
  repo = join(base, 'Data_for_Analysis');
  file = join(repo, 'Portfolio', 'local', 'summary.json');
  mkdirSync(join(repo, 'Portfolio', 'local'), { recursive: true });
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

const age = (hours: number): void => {
  const time = new Date(Date.now() - hours * 3_600_000);
  utimesSync(file, time, time);
};
const reader = (refresh: () => Promise<unknown>, timeoutMs?: number) =>
  createPortfolioReader({ locate: () => findPortfolioSummary(repo, []), refresh, timeoutMs });

describe('findPortfolioSummary', () => {
  it('finds a sibling clone, a CSV inside the clone and the configured path', () => {
    writeFileSync(file, '{}');
    expect(findPortfolioSummary('', [join(base, 'project')])).toBe(file);
    expect(findPortfolioSummary('', [join(repo, 'My_Portfolio.csv')])).toBe(file);
    expect(findPortfolioSummary(repo, [])).toBe(file);
    expect(findPortfolioSummary('', [join(base, 'none', 'a', 'b', 'c', 'd', 'e', 'f')])).toBeNull();
  });
});

describe('createPortfolioReader', () => {
  it('does not refresh a new file', async () => {
    writeFileSync(file, 'new');
    const refresh = vi.fn(async () => undefined);
    expect(await reader(refresh)(true)).toBe('new');
    expect(refresh).not.toHaveBeenCalled();
  });

  it.each(['missing', 'old'])('refreshes a %s file one time in 10 minutes', async (kind) => {
    if (kind === 'old') {
      writeFileSync(file, 'old');
      age(7);
    }
    const refresh = vi.fn(async () => undefined);
    const read = reader(refresh);
    await read(true);
    await read(true);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('keeps the old text after a failed or endless refresh', async () => {
    writeFileSync(file, 'old');
    age(7);
    expect(await reader(async () => { throw new Error('x'); })(true)).toBe('old');
    expect(await reader(() => new Promise(() => undefined), 10)(true)).toBe('old');
  });

  it('ignores a file larger than 64 KB', async () => {
    writeFileSync(file, 'x'.repeat(64 * 1024 + 1));
    expect(await reader(async () => undefined)(false)).toBeNull();
  });
});
