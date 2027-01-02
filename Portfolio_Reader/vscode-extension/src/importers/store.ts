/** `Portfolio/` in the private data repository: the only store for imports. */
import { createHash } from 'node:crypto';
import {
  existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import type { BrokerId, BrokerPosition, BrokerSnapshot, Openings } from '../brokers/types';
import { decode, type Format } from './index';
import {
  brokerOf, COSTS_FILE, costsFromText, endOf, FOLDERS, inspect, loadImports, parseSnapshot, planImport, ROOT,
  TRANSFER_COSTS, transferCostsFromText,
  type Costs, type ImportBroker, type TransferCosts, type Preview, type PreviewPlan, type StoredFile,
} from './ledger';

export type { Preview, PreviewPlan };

export function costBasis(root: string, bitpanda: readonly BrokerPosition[] = []): Costs {
  const path = join(root, COSTS_FILE);
  if (!existsSync(path)) return {};
  return costsFromText(decode(readFileSync(path)), bitpanda);
}

function transferCosts(root: string): TransferCosts {
  const path = join(root, ROOT, ...TRANSFER_COSTS);
  return existsSync(path) ? transferCostsFromText(decode(readFileSync(path))) : {};
}

const README = `# Portfolio

File gestiti dall'estensione Portfolio Reader.

- \`trade-republic/transactions/\`: export delle transazioni di Trade Republic, senza dati personali.
- \`flatex/transactions/\` e \`flatex/holdings/\`: export Depotumsätze e Depotbestand di Flatex, senza numeri di conto.
- \`flatex/transfer-costs.csv\` (facoltativo, scritto a mano): costo in EUR dei titoli arrivati da un'altra banca. Colonne \`ISIN;Shares;Invested (EUR)\`, punto decimale.
- \`ibkr/\`, \`bitpanda/\`, \`etoro/\`: ultima fotografia delle posizioni (\`snapshot.json\`).
- \`web/state.json\`: prezzi e impostazioni per la web app, senza chiavi.
- \`local/summary.json\`: riepilogo per l'assistente AI di Budget App. Resta su questo PC, fuori da git.
`;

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

function storedFiles(root: string, format: Format): StoredFile[] {
  const folder = safePath(root, ...FOLDERS[format].split('/'));
  if (!existsSync(folder)) return [];
  return readdirSync(folder).filter((name) => name.endsWith('.csv')).sort().map((name) => {
    const path = safePath(root, ...FOLDERS[format].split('/'), name);
    return {
      format, name, text: decode(readFileSync(path)), modified: statSync(path).mtime.toISOString(),
      end: endOf(format, name),
    };
  });
}

const filesOf = (root: string, broker: ImportBroker): StoredFile[] =>
  (Object.keys(FOLDERS) as Format[]).filter((format) => brokerOf(format) === broker)
    .flatMap((format) => storedFiles(root, format));

/** One snapshot for each imported broker. An error of one broker does not stop the other. */
export function load(root: string, openings: Openings = {}, costs: Costs = costBasis(root)): {
  snapshots: BrokerSnapshot[]; errors: Partial<Record<BrokerId, string>>;
} {
  return loadImports((broker) => filesOf(root, broker), openings, costs, transferCosts(root));
}

/** Reads and checks the files. It writes nothing. */
export function preview(files: readonly string[], root: string, openings: Openings = {}): PreviewPlan {
  const before: Record<ImportBroker, StoredFile[]> = {
    traderepublic: filesOf(root, 'traderepublic'), flatex: filesOf(root, 'flatex'),
  };
  const items = files.map((path) => {
    const item = inspect(basename(path), statSync(path).mtime, readFileSync(path));
    const { text } = item;
    const hash = createHash('sha256').update(text).digest('hex').slice(0, 8);
    return { ...item, hash };
  });
  return planImport(items, before, openings, transferCosts(root));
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
    return parseSnapshot(readFileSync(safePath(root, broker, 'snapshot.json'), 'utf8'), broker);
  } catch {
    return null;
  }
}

/**
 * Writes only if instruments, shares or cost changed, so that git does not show noise.
 * `refresh` also writes new prices and dates, but never replaces a newer snapshot.
 */
export function writeSnapshot(root: string, snapshot: BrokerSnapshot, refresh = false): boolean {
  const old = readSnapshot(root, snapshot.broker);
  if (old && (refresh ? old.syncedAt >= snapshot.syncedAt : holdingsKey(old) === holdingsKey(snapshot))) return false;
  ensureReadme(root);
  writeAtomic(safePath(root, snapshot.broker, 'snapshot.json'), `${JSON.stringify(snapshot, null, 2)}\n`);
  return true;
}

export function writeWebState(root: string, text: string): void {
  ensureReadme(root);
  writeAtomic(safePath(root, 'web', 'state.json'), text);
}

/** `Portfolio/local/` ignores itself in git: the summary stays on this PC and makes no git noise. */
export function writeSummaryFile(root: string, text: string): void {
  const ignore = safePath(root, 'local', '.gitignore');
  if (!existsSync(ignore)) writeAtomic(ignore, '*\n');
  writeAtomic(safePath(root, 'local', 'summary.json'), text);
}

export function removeSnapshot(root: string, broker: BrokerId): void {
  rmSync(safePath(root, broker, 'snapshot.json'), { force: true });
}
