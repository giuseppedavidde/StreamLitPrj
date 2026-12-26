// Runs the built job of the GitHub Action with synthetic data and keys.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = mkdtempSync(join(tmpdir(), 'portfolio-cloud-smoke-'));
const output = join(root, 'auto.json');
const stateFile = join(root, 'Portfolio', 'web', 'state.json');
const env = {
  IBKR_FLEX_TOKEN: 'synthetic-flex-token', IBKR_FLEX_QUERY_ID: '424242', BITPANDA_API_KEY: 'synthetic-bitpanda-key',
  ETORO_API_KEY: 'synthetic-etoro-key', ETORO_USER_KEY: 'synthetic-user-key',
};
// Keys, symbols, names and amounts of the synthetic data.
const PRIVATE = [...Object.values(env), 'SMOKE', 'Smoke Alpha', 'Bitcoin', 'BTC', '98765', '40000'];

const expect = (condition, message) => {
  if (!condition) throw new Error(message);
};
const run = () => {
  const result = spawnSync(process.execPath, [
    '--import', pathToFileURL(resolve('scripts/cloud-fake-fetch.mjs')).href,
    resolve('dist-cloud/refresh.cjs'), root, output, output,
  ], { env: { ...env, TZ: 'Europe/Rome' }, encoding: 'utf8', timeout: 60_000 });
  const log = `${result.stdout}${result.stderr}`;
  for (const word of PRIVATE) expect(!log.includes(word), `the log contains private data: ${word}`);
  return { status: result.status, log };
};

try {
  mkdirSync(join(root, 'Portfolio', 'web'), { recursive: true });
  writeFileSync(join(root, 'My_Portfolio.csv'), 'Symbol;Name;Shares;Category\nSMOKEB.MI;Smoke Beta;1;ETF\n');
  writeFileSync(stateFile, JSON.stringify({
    version: 1, publishedAt: '2026-01-01T00:00:00.000Z', openings: {}, assignments: {}, excluded: [], aliases: {},
    market: { quotes: [], rates: { EUR: 1 }, tickers: [] }, depositCosts: {},
  }));
  // The second run reads the file of the first run.
  for (let pass = 0; pass < 2; pass += 1) {
    const { status, log } = run();
    expect(status === 0, `exit code ${status}: ${log}`);
    for (const line of ['ibkr: ok', 'bitpanda: ok', 'etoro: errore', 'prezzi: ok']) expect(log.includes(line), `log: ${log}`);
    expect(!log.includes('dati precedenti'), `previous data rejected: ${log}`);
  }
  expect(existsSync(output), 'no output file');
  const text = readFileSync(output, 'utf8');
  const state = JSON.parse(text);
  expect(state.version === 1 && state.pricesAt && state.brokers.ibkr.snapshot.positions.length === 1, 'output wrong');
  for (const key of Object.values(env).filter((item) => item !== env.IBKR_FLEX_QUERY_ID)) {
    expect(!text.includes(key), 'the output contains a key');
  }
  rmSync(stateFile);
  const missing = run();
  expect(missing.status === 1 && missing.log.includes('Pubblica per il web'), `missing state: ${missing.status} ${missing.log}`);
  console.log('cloud smoke ok');
} finally {
  rmSync(root, { recursive: true, force: true });
}
