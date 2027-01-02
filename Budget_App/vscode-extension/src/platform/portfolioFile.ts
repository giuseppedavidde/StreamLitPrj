/** Finds and reads the summary that Portfolio Reader writes. It never writes. */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

const FILE = ['Portfolio', 'local', 'summary.json'];
const MAX_BYTES = 64 * 1024;
const MAX_AGE_MS = 6 * 3_600_000;
const RETRY_MS = 10 * 60_000;

/** Same search as `findDataRepo` of Portfolio Reader. */
export function findPortfolioSummary(configured: string, starts: readonly string[]): string | null {
  const roots = configured ? [configured] : starts.flatMap((start) => {
    const found: string[] = [];
    let current = start;
    for (let level = 0; level <= 5; level += 1) {
      const parent = dirname(current);
      found.push(join(parent, 'Data_for_Analysis'));
      if (parent === current) break;
      current = parent;
    }
    return found;
  });
  return roots.map((root) => join(root, ...FILE)).find((path) => existsSync(path)) ?? null;
}

export function createPortfolioReader(options: {
  locate: () => string | null; refresh: () => PromiseLike<unknown>; now?: () => number; timeoutMs?: number;
}): (refresh: boolean) => Promise<string | null> {
  const now = options.now ?? Date.now;
  let lastTry = -Infinity;
  const modified = (): number => {
    const path = options.locate();
    return path ? statSync(path).mtimeMs : -Infinity;
  };
  return async (refresh) => {
    if (refresh && now() - modified() > MAX_AGE_MS && now() - lastTry > RETRY_MS) {
      lastTry = now();
      let timer: ReturnType<typeof setTimeout> | undefined;
      // Portfolio Reader may not be installed, or Yahoo may be slow: then the old file stays in use.
      const job = Promise.resolve().then(options.refresh).catch(() => undefined);
      await Promise.race([job, new Promise((resolve) => { timer = setTimeout(resolve, options.timeoutMs ?? 20_000); })]);
      clearTimeout(timer);
    }
    const path = options.locate();
    return path && statSync(path).size <= MAX_BYTES ? readFileSync(path, 'utf8') : null;
  };
}
