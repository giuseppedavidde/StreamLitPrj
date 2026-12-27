/** The automatic refresh: prices and broker positions, from the data repository and the keys in `env`. */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bitpanda } from '../brokers/bitpanda';
import { etoro } from '../brokers/etoro';
import { ibkrFlex } from '../brokers/ibkrFlex';
import type { ApiAdapter, BrokerSnapshot } from '../brokers/types';
import {
  mergeMarket, newestSnapshot, parseAutoState, type ApiBroker, type AutoBroker, type AutoState,
} from '../core/autoState';
import type { CsvTable } from '../core/csv';
import type { Quote } from '../core/portfolio';
import { withoutExcluded } from '../core/view';
import { parseWebState, WEB_STATE_PATH, type WebState } from '../core/webState';
import { readPortfolio } from '../csvFile';
import { costBasis, load, readSnapshot } from '../importers/store';
import { fetchMarket } from '../market/liveMarket';
import { YahooClient } from '../market/yahoo';

const ADAPTERS: ApiAdapter[] = [ibkrFlex, bitpanda, etoro];
const CSV_PATH = 'My_Portfolio.csv';

export const SECRETS: Record<ApiBroker, Record<string, string>> = {
  ibkr: { token: 'IBKR_FLEX_TOKEN', queryId: 'IBKR_FLEX_QUERY_ID' },
  bitpanda: { apiKey: 'BITPANDA_API_KEY' },
  etoro: { apiKey: 'ETORO_API_KEY', userKey: 'ETORO_USER_KEY' },
};
export interface CloudDeps { fetch: typeof fetch; now: () => Date; wait: (ms: number) => Promise<void> }

/** The data repository has no usable settings. The text has no private data. */
export class SetupError extends Error {
  constructor() {
    super('Apri VS Code con Portfolio Reader 0.4.0 o successivo e premi "Pubblica per il web".');
  }
}

type Env = Readonly<Record<string, string | undefined>>;
type Settings = WebState & { depositCosts: Record<string, number> };

function readSettings(root: string): Settings {
  let state: WebState;
  try {
    state = parseWebState(readFileSync(join(root, WEB_STATE_PATH), 'utf8'));
  } catch {
    throw new SetupError();
  }
  if (!state.depositCosts) throw new SetupError();
  return state as Settings;
}

async function refreshBroker(
  adapter: ApiAdapter, previous: BrokerSnapshot | null, env: Env, deps: CloudDeps,
  depositCosts: Record<string, number>,
): Promise<AutoBroker | null> {
  const names = SECRETS[adapter.id];
  const credentials = Object.fromEntries(adapter.fields.map(({ key }) => [key, env[names[key]!]?.trim() ?? '']));
  if (Object.values(credentials).every((value) => !value)) return null;
  const checkedAt = deps.now().toISOString();
  try {
    const missing = adapter.fields.find(({ key }) => !credentials[key]);
    if (missing) throw new Error(`Secret mancante: ${names[missing.key]}`);
    const snapshot = await adapter.fetchSnapshot(credentials, { ...deps, depositCosts });
    return { checkedAt, error: null, snapshot };
  } catch (error) {
    return { checkedAt, error: (error as Error).message, snapshot: previous };
  }
}

/** `report` has fixed words only: no symbol, amount or error text. */
export async function refresh(
  root: string, previous: string | null, env: Env, deps: CloudDeps,
): Promise<{ text: string; report: string[] }> {
  const state = readSettings(root);
  const report: string[] = [];
  let last: AutoState | null = null;
  if (previous !== null) {
    try {
      last = parseAutoState(previous);
    } catch {
      report.push('dati precedenti: non validi');
    }
  }

  const results = await Promise.all(ADAPTERS.map((adapter) =>
    refreshBroker(adapter, last?.brokers[adapter.id]?.snapshot ?? null, env, deps, state.depositCosts)));
  const brokers: AutoState['brokers'] = {};
  ADAPTERS.forEach((adapter, index) => {
    const entry = results[index]!;
    if (entry) brokers[adapter.id] = entry;
    report.push(`${adapter.id}: ${!entry ? 'non configurato' : entry.error === null ? 'ok' : 'errore'}`);
  });

  // Same order as `BrokerService.liveData`.
  const snapshots: BrokerSnapshot[] = [];
  for (const { id } of ADAPTERS) {
    const snapshot = newestSnapshot(readSnapshot(root, id), brokers[id]);
    if (snapshot) snapshots.push(snapshot);
  }
  try {
    const positions = snapshots.find((snapshot) => snapshot.broker === 'bitpanda')?.positions;
    snapshots.push(...load(root, state.openings, costBasis(root, positions)).snapshots);
  } catch {
    // As in the extension: the imports stay out, the other data is still useful.
  }

  const csv = join(root, CSV_PATH);
  const table: CsvTable = existsSync(csv)
    ? readPortfolio(csv) : { columns: ['Symbol', 'Category'], rows: [], eol: '\n', bom: false };
  const old = mergeMarket(state, last);
  const { market, symbols } = await fetchMarket({
    table, snapshots: withoutExcluded(snapshots, state.excluded), aliases: state.aliases,
    yahoo: new YahooClient(deps.fetch, () => deps.now().getTime()), known: old.tickers, log: () => undefined,
  });

  const quotes: [string, Quote][] = [];
  const stale: string[] = [];
  let fresh = 0;
  for (const symbol of symbols) {
    const quote = market.quotes.get(symbol);
    if (quote) fresh += 1;
    const used = quote ?? old.quotes.get(symbol);
    if (!used) continue;
    if (!quote) stale.push(symbol);
    quotes.push([symbol, { price: used.price, currency: used.currency, date: used.date, type: used.type }]);
  }
  if (fresh === 0 && !results.some((entry) => entry !== null && entry.error === null)) {
    throw new Error('Nessun dato aggiornato.');
  }
  const failed = fresh === 0 && symbols.length > 0;
  const checkedAt = deps.now().toISOString();
  const output: AutoState = {
    version: 1,
    checkedAt,
    pricesAt: fresh > 0 ? checkedAt : old.at,
    pricesError: failed ? 'Yahoo Finance non risponde: restano i prezzi precedenti.'
      : stale.length > 0 ? `Prezzi non aggiornati: ${stale.join(', ')}.` : null,
    market: { quotes, rates: { ...old.rates, ...market.rates }, tickers: [...market.tickers] },
    brokers: Object.fromEntries(Object.entries(brokers).map(([id, { checkedAt: at, error, snapshot }]) => [id, {
      checkedAt: at,
      error,
      snapshot: snapshot && {
        broker: snapshot.broker, asOf: snapshot.asOf, syncedAt: snapshot.syncedAt,
        positions: snapshot.positions, skipped: snapshot.skipped,
      },
    }])),
  };
  const text = `${JSON.stringify(output, null, 2)}\n`;
  for (const adapter of ADAPTERS) {
    for (const { key, secret } of adapter.fields) {
      const value = env[SECRETS[adapter.id][key]!]?.trim();
      if (secret && value && text.includes(value)) throw new Error('Controllo delle chiavi non superato.');
    }
  }
  report.push(`prezzi: ${failed ? 'errore' : stale.length > 0 ? 'parziali' : 'ok'}`);
  return { text, report };
}
