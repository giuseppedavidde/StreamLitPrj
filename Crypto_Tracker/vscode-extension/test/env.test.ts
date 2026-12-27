import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { DotEnv, envPaths, parseDotEnv } from '../src/env';

const root = mkdtempSync(join(tmpdir(), 'crypto-env-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('.env', () => {
  it('has a fixed search order', () => {
    expect(envPaths('/set/.env', ['/ws'])).toEqual(['/set/.env', '/ws/Crypto_Tracker/.env', '/ws/.env', '/ws/StreamLitPrj/Crypto_Tracker/.env']);
    expect(envPaths('', ['/ws'])[0]).toBe('/ws/Crypto_Tracker/.env');
  });

  it('reads quotes and the export prefix', () => {
    expect(parseDotEnv('# c\nexport A="one"\nB=\'two\'\nC = three\n')).toEqual({ A: 'one', B: 'two', C: 'three' });
  });

  it('takes the first file that has the name', () => {
    mkdirSync(join(root, 'Crypto_Tracker'));
    writeFileSync(join(root, 'Crypto_Tracker', '.env'), 'X=first\n');
    writeFileSync(join(root, '.env'), 'X=second\nY=only\n');
    const env = new DotEnv(envPaths('', [root]));
    expect([env.get('X'), env.get('Y'), env.get('Z')]).toEqual(['first', 'only', undefined]);
  });
});
