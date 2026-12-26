/** `Portfolio/` in the private data repository: the only store for imports. */
import { createHash } from 'node:crypto';
import {
  existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import type { BrokerId, BrokerPosition, BrokerSnapshot, Openings } from '../brokers/types';
import { parseCsv } from '../core/csv';
import { buildPositions, type Movement } from '../core/positions';
import type { Parsed } from './common';
import { parseFlatexHoldings, parseFlatexTransactions, type Holding } from './flatex';
import { decode, detect, sanitize, type Format } from './index';
import { parseTradeRepublic } from './tradeRepublic';

const ROOT = 'Portfolio';
const FOLDERS: Record<Format, string> = {
  'traderepublic/transactions': 'trade-republic/transactions',
  'flatex/transactions': 'flatex/transactions',
  'flatex/holdings': 'flatex/holdings',
};
// Kept by the user in the root of the data repository: the true average cost of each crypto.
const COSTS_FILE = 'Crypto_Portfolio_csv.csv';
/** One crypto of the cost file without its Bitpanda part, at the dates of the file. */
interface Basis { unit: number; total: number | null; quantity: number; since: string; staking: string }
type Costs = Readonly<Record<string, Basis>>;

/**
 * The cost file holds all brokers at its dates; the Bitpanda history gives the Bitpanda part at those dates.
 * The rest is Trade Republic. `total` is null if the rest is not known, then `unit` is the file average.
 */
export function costBasis(root: string, bitpanda: readonly BrokerPosition[] = []): Costs {
  const path = join(root, COSTS_FILE);
  if (!existsSync(path)) return {};
  const { columns, rows } = parseCsv(decode(readFileSync(path)), ';');
  const [symbol, shares, average, invested, bought, staked] = [
    'Symbol', 'Shares', 'Share Cost (EUR)', 'Invested (EUR)', 'Last Update (Buy/Sell)', 'Last Update (Staking)',
  ].map((name) => columns.indexOf(name)) as [number, number, number, number, number, number];
  if (symbol < 0 || average < 0) return {};
  const costs: Record<string, Basis> = {};
  for (const row of rows) {
    const instrument = `${(row[symbol] ?? '').trim().toUpperCase()}-EUR`;
    const since = (row[bought] ?? '').trim();
    const staking = (row[staked] ?? '').trim() || since;
    const basis: Basis = {
      unit: Number(row[average]), total: Number(row[invested]), quantity: Number(row[shares]), since, staking,
    };
    const other = bitpanda.find((position) => position.symbol === instrument);
    if (other) {
      const later = other.history?.filter((item) => item.date > (item.shares > 0 && item.cost === 0 ? staking : since));
      // A later sale changes the Bitpanda average cost: the past cost is then unknown.
      if (since && later && other.invested !== null && later.every((item) => item.shares > 0)) {
        basis.quantity -= other.shares - later.reduce((sum, item) => sum + item.shares, 0);
        basis.total! -= other.invested - later.reduce((sum, item) => sum + item.cost, 0);
      } else basis.total = null;
    }
    if (basis.total !== null && basis.total > 0 && basis.quantity > 0) basis.unit = basis.total / basis.quantity;
    else basis.total = null;
    if (basis.unit > 0) costs[instrument] = basis;
  }
  return costs;
}

/**
 * The exact cost of a crypto: the rest of the cost file plus the later buys. Only if the quantity of the rest
 * agrees with the export at the dates of the file (1%), and nothing was sold later.
 */
function exactCost(position: BrokerPosition, movements: readonly Movement[], basis: Basis | undefined): BrokerPosition {
  if (!basis || basis.total === null || position.invested === null) return position;
  const last = basis.since || '9999';
  const lastReward = basis.staking || '9999';
  let then = 0;
  let later = 0;
  for (const item of movements) {
    if (item.instrument !== position.symbol) continue;
    const after = item.date.slice(0, 10) > (item.kind === 'reward' ? lastReward : last);
    if (!after) then += item.shares;
    else if (item.shares < 0) return position;
    else later += item.cost ?? 0;
  }
  return Math.abs(then - basis.quantity) <= then * 0.01 ? { ...position, invested: basis.total + later } : position;
}

const README = `# Portfolio

File gestiti dall'estensione Portfolio Reader.

- \`trade-republic/transactions/\`: export delle transazioni di Trade Republic, senza dati personali.
- \`flatex/transactions/\` e \`flatex/holdings/\`: export Depotumsätze e Depotbestand di Flatex, senza numeri di conto.
- \`ibkr/\`, \`bitpanda/\`, \`etoro/\`: ultima fotografia delle posizioni (\`snapshot.json\`).
`;

type ImportBroker = 'traderepublic' | 'flatex';
const brokerOf = (format: Format): ImportBroker => (format.startsWith('flatex') ? 'flatex' : 'traderepublic');

/** Path under Portfolio/. A symbolic link or a path outside of Portfolio/ is an error. */
export function safePath(root: string, ...parts: string[]): string {
  const base = join(realpathSync(root), ROOT);
  const target = join(base, ...parts);
  const inside = relative(base, target);
  if (inside === '..' || inside.startsWith(`..${sep}`)) throw new Error('Percorso fuori dalla cartella Portfolio.');
  let current = base;
  for (const part of ['', ...inside.split(sep).filter(Boolean)]) {
    current = part ? join(current, part) : current;
    let link = false;
    try {
      link = lstatSync(current).isSymbolicLink();
    } catch {
      break; // it does not exist yet
    }
    if (link) throw new Error('La cartella Portfolio contiene un collegamento simbolico: non lo uso.');
  }
  return target;
}

function writeAtomic(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.tmp`;
  try {
    writeFileSync(temporary, text, { encoding: 'utf8', flag: 'wx' });
    renameSync(temporary, path);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

interface StoredFile { format: Format; text: string; name: string; end: string; modified: string }

function storedFiles(root: string, format: Format): StoredFile[] {
  const folder = safePath(root, ...FOLDERS[format].split('/'));
  if (!existsSync(folder)) return [];
  return readdirSync(folder).filter((name) => name.endsWith('.csv')).sort().map((name) => {
    const path = safePath(root, ...FOLDERS[format].split('/'), name);
    const parts = name.replace(/\.csv$/, '').split('_');
    return {
      format, name, text: decode(readFileSync(path)), modified: statSync(path).mtime.toISOString(),
      end: (format === 'flatex/holdings' ? parts[0] : parts[1]) ?? '',
    };
  });
}

function parseText(format: Format, text: string, costs: Costs = {}): Parsed {
  const table = parseCsv(text, detect(text).delimiter);
  return format === 'traderepublic/transactions' ? parseTradeRepublic(table, Object.fromEntries(Object.entries(costs).map(([key, basis]) => [key, basis.unit])))
    : parseFlatexTransactions(table);
}

const content = (movement: Movement): string =>
  JSON.stringify([movement.date, movement.instrument, movement.shares, movement.kind, movement.cost, movement.currency]);

/** Merges the files by movement key. A newer file wins. */
function merge(files: readonly StoredFile[], costs: Costs = {}): { movements: Movement[]; skipped: { label: string; reason: string }[] } {
  const movements = new Map<string, Movement>();
  const skipped = new Map<string, { label: string; reason: string }>();
  const conflicts = new Set<string>();
  for (const file of [...files].sort((a, b) => a.end.localeCompare(b.end))) {
    const parsed = parseText(file.format, file.text, costs);
    for (const item of parsed.skipped) skipped.set(item.label, item);
    for (const movement of parsed.movements) {
      const old = movements.get(movement.key);
      if (old && content(old) !== content(movement)) conflicts.add(movement.key);
      movements.set(movement.key, movement);
    }
  }
  const list = [...movements.entries()].map(([key, movement]) => (conflicts.has(key)
    ? { ...movement, issue: 'Due file hanno dati diversi per la stessa operazione: uso il più recente' }
    : movement));
  return { movements: list, skipped: [...skipped.values()] };
}

/** Newest holdings file: its quantities replace the ledger if it is not older than the last transaction. */
function withHoldings(positions: readonly BrokerPosition[], holdings: readonly Holding[]): BrokerPosition[] {
  return holdings.filter((holding) => holding.shares > 0).map((holding) => {
    const known = positions.find((position) => (position.isin ?? position.symbol) === holding.instrument);
    const agrees = known !== undefined && Math.abs(known.shares - holding.shares) <= 1e-4;
    const invested = holding.invested ?? (agrees ? known.invested : null);
    return {
      symbol: holding.symbol, isin: holding.isin, name: holding.name,
      category: holding.category, shares: holding.shares,
      currency: holding.invested === null && agrees ? known.currency : holding.currency,
      invested, price: null, priceSource: 'yahoo' as const,
      issue: invested === null ? 'Costo non disponibile: importa i Depotumsätze completi' : agrees ? known.issue : null,
    };
  });
}

function snapshotOf(broker: ImportBroker, files: readonly StoredFile[], openings: Openings, costs: Costs = {}): BrokerSnapshot | null {
  if (files.length === 0) return null;
  const own = Object.fromEntries(Object.entries(openings)
    .filter(([key]) => key.startsWith(`${broker}|`))
    .map(([key, value]) => [key.slice(broker.length + 1), value]));
  const merged = merge(files.filter((file) => file.format !== 'flatex/holdings'), costs);
  const built = buildPositions(merged.movements, own);
  let positions = broker === 'traderepublic'
    ? built.positions.map((position) => exactCost(position, merged.movements, costs[position.symbol]))
    : built.positions;
  let skipped = [...merged.skipped, ...built.skipped];
  const newest = merged.movements.map((movement) => movement.date.slice(0, 10)).sort().at(-1) ?? '';
  const holding = files.filter((file) => file.format === 'flatex/holdings').sort((a, b) => a.end.localeCompare(b.end)).at(-1);
  if (holding && holding.end >= newest) {
    const table = parseCsv(holding.text, detect(holding.text).delimiter);
    positions = withHoldings(positions, parseFlatexHoldings(table));
    skipped = merged.skipped;
  }
  return {
    broker,
    asOf: files.map((file) => file.end).sort().at(-1) || null,
    syncedAt: files.map((file) => file.modified).sort().at(-1)!,
    positions,
    skipped,
  };
}

const filesOf = (root: string, broker: ImportBroker): StoredFile[] =>
  (Object.keys(FOLDERS) as Format[]).filter((format) => brokerOf(format) === broker)
    .flatMap((format) => storedFiles(root, format));

/** One snapshot for each imported broker. An error of one broker does not stop the other. */
export function load(root: string, openings: Openings = {}, costs: Costs = costBasis(root)): {
  snapshots: BrokerSnapshot[]; errors: Partial<Record<BrokerId, string>>;
} {
  const snapshots: BrokerSnapshot[] = [];
  const errors: Partial<Record<BrokerId, string>> = {};
  for (const broker of ['traderepublic', 'flatex'] as const) {
    try {
      const snapshot = snapshotOf(broker, filesOf(root, broker), openings, costs);
      if (snapshot) snapshots.push(snapshot);
    } catch (error) {
      errors[broker] = `Import non leggibile: ${(error as Error).message}`;
    }
  }
  return { snapshots, errors };
}

export interface PreviewFile {
  name: string; format: Format; from: string | null; to: string | null; rows: number; newRows: number; duplicates: number;
}
export interface Preview {
  files: PreviewFile[];
  ignored: { type: string; count: number }[];
  issues: string[];
  quantities: { broker: ImportBroker; instrument: string; name: string; before: number; after: number }[];
}
export interface PreviewPlan {
  preview: Preview;
  writes: { parts: string[]; text: string }[];
}

/** Reads and checks the files. It writes nothing. */
export function preview(files: readonly string[], root: string, openings: Openings = {}): PreviewPlan {
  const before: Record<ImportBroker, StoredFile[]> = {
    traderepublic: filesOf(root, 'traderepublic'), flatex: filesOf(root, 'flatex'),
  };
  const stored = { ...before };
  const result: PreviewFile[] = [];
  const writes: PreviewPlan['writes'] = [];
  const ignored: Record<string, number> = {};
  for (const path of files) {
    const name = basename(path);
    const { mtime } = statSync(path);
    const source = decode(readFileSync(path));
    const { format, delimiter } = detect(source);
    const table = parseCsv(source, delimiter);
    const broker = brokerOf(format);
    const text = sanitize({ format, table });
    const hash = createHash('sha256').update(text).digest('hex').slice(0, 8);
    const known = stored[broker];
    let info: { from: string | null; to: string | null; rows: number; newRows: number };
    let fileName: string;
    if (format === 'flatex/holdings') {
      const date = mtime.toLocaleDateString('sv-SE');
      const rows = parseFlatexHoldings(table).length;
      const duplicate = known.some((file) => file.format === format && file.name.endsWith(`_${hash}.csv`));
      info = { from: date, to: date, rows, newRows: duplicate ? 0 : rows };
      fileName = `${date}_${hash}.csv`;
    } else {
      // Parse the original first: it has the checks for more than one account.
      const original = format === 'traderepublic/transactions' ? parseTradeRepublic(table) : parseFlatexTransactions(table);
      for (const [type, count] of Object.entries(original.ignored)) ignored[type] = (ignored[type] ?? 0) + count;
      const parsed = parseText(format, text);
      const keys = new Set(merge(known.filter((file) => file.format === format)).movements.map((item) => item.key));
      info = {
        from: parsed.from, to: parsed.to, rows: parsed.movements.length,
        newRows: parsed.movements.filter((movement) => !keys.has(movement.key)).length,
      };
      fileName = `${parsed.from}_${parsed.to}_${hash}.csv`;
    }
    result.push({ name, format, ...info, duplicates: info.rows - info.newRows });
    if (info.newRows > 0) {
      writes.push({ parts: [...FOLDERS[format].split('/'), fileName], text });
      stored[broker] = [...known, { format, text, name: fileName, end: info.to ?? '', modified: mtime.toISOString() }];
    }
  }
  const quantities: Preview['quantities'] = [];
  const issues = new Set<string>();
  for (const broker of ['traderepublic', 'flatex'] as const) {
    if (stored[broker] === before[broker]) continue;
    const old = snapshotOf(broker, before[broker], openings)?.positions ?? [];
    const next = snapshotOf(broker, stored[broker], openings);
    const id = (position: BrokerPosition): string => position.isin ?? position.symbol;
    const all = new Map([...old, ...(next?.positions ?? [])].map((position) => [id(position), position.name]));
    for (const [instrument, name] of all) {
      quantities.push({
        broker, instrument, name,
        before: old.find((position) => id(position) === instrument)?.shares ?? 0,
        after: next?.positions.find((position) => id(position) === instrument)?.shares ?? 0,
      });
    }
    for (const position of next?.positions ?? []) if (position.issue) issues.add(`${position.name}: ${position.issue}`);
    for (const item of next?.skipped ?? []) issues.add(`${item.label}: ${item.reason}`);
  }
  return {
    writes,
    preview: {
      files: result, quantities, issues: [...issues],
      ignored: Object.entries(ignored).map(([type, count]) => ({ type, count })),
    },
  };
}

function ensureReadme(root: string): void {
  const readme = safePath(root, 'README.md');
  if (!existsSync(readme)) writeAtomic(readme, README);
}

/** Never overwrites a file and never changes the original download. */
export function savePreview(plan: PreviewPlan, root: string): number {
  let written = 0;
  for (const item of plan.writes) {
    const target = safePath(root, ...item.parts);
    if (existsSync(target)) continue;
    ensureReadme(root);
    writeAtomic(target, item.text);
    written += 1;
  }
  return written;
}

const holdingsKey = (snapshot: BrokerSnapshot): string => JSON.stringify(snapshot.positions
  .map((position) => [position.symbol, position.isin, position.shares, position.invested, position.currency])
  .sort((a, b) => String(a[0]).localeCompare(String(b[0]))));

export function readSnapshot(root: string, broker: BrokerId): BrokerSnapshot | null {
  try {
    const data = JSON.parse(readFileSync(safePath(root, broker, 'snapshot.json'), 'utf8')) as BrokerSnapshot;
    return data.broker === broker && Array.isArray(data.positions) && Array.isArray(data.skipped) ? data : null;
  } catch {
    return null;
  }
}

/** Writes only if instruments, shares or cost changed, so that git does not show noise. */
export function writeSnapshot(root: string, snapshot: BrokerSnapshot): boolean {
  const old = readSnapshot(root, snapshot.broker);
  if (old && holdingsKey(old) === holdingsKey(snapshot)) return false;
  ensureReadme(root);
  writeAtomic(safePath(root, snapshot.broker, 'snapshot.json'), `${JSON.stringify(snapshot, null, 2)}\n`);
  return true;
}

export function removeSnapshot(root: string, broker: BrokerId): void {
  rmSync(safePath(root, broker, 'snapshot.json'), { force: true });
}
