import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { inspect, planImport } from '../src/importers/ledger';
import { preview } from '../src/importers/store';
import { FLATEX_A, flatexA, trCsv, trRow } from './importFixtures';

let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'ledger-')); });
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('ledger', () => {
  it('gives the same plan as the file preview', () => {
    const sources = {
      'tr.csv': trCsv(trRow({})),
      'flatex.csv': `${FLATEX_A}\n${flatexA('02.02.2026', 'XX0000000003', '2', 'ORDER Kauf', '1')}\n`,
    };
    for (const [name, source] of Object.entries(sources)) {
      const path = join(root, name);
      writeFileSync(path, source);
      const item = inspect(name, statSync(path).mtime, new TextEncoder().encode(source));
      const hash = createHash('sha256').update(item.text).digest('hex').slice(0, 8);
      const plan = planImport([{ ...item, hash }], { traderepublic: [], flatex: [] }, {});
      expect(plan.writes).toHaveLength(1);
      expect(plan).toEqual(preview([path], root));
    }
  });
});
