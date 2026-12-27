/** Host of the web app: reads the data repository, evaluates and writes transactions and imports. */
import { GUIDES } from '../brokers/guides';
import { BROKER_IDS, type BrokerId, type BrokerSnapshot } from '../brokers/types';
import {
  AUTO_BRANCH, AUTO_PATH, autoInfo, mergeMarket, newestSnapshot, parseAutoState, type AutoState,
} from '../core/autoState';
import { decodeCsv, serializeCsv, type CsvTable } from '../core/csv';
import type { LiveMarket } from '../core/live';
import { today } from '../core/options';
import { applyTransaction, csvParts, symbolColumn, validateTransaction, type TransactionInput } from '../core/portfolio';
import { analyse, brokersState, withoutExcluded } from '../core/view';
import { parseWebState, WEB_STATE_PATH, type WebState } from '../core/webState';
import { decode, type Format } from '../importers/index';
import {
  brokerOf, COSTS_FILE, costsFromText, endOf, FOLDERS, inspect, loadImports, parseSnapshot, planImport, ROOT,
  TRANSFER_COSTS, transferCostsFromText,
  type TransferCosts,
  type ImportBroker, type PreviewPlan, type StoredFile,
} from '../importers/ledger';
import type { HostMessage, PortfolioState, PortfolioView, UploadedFile, WebviewMessage } from '../types';
import { fetchCryptoPrices, withCryptoPrices } from './cryptoPrices';
import { BRANCH, GitHubError, GitHubRepo, REPO } from './githubRepo';

const PREFIX = 'portfolioReader.';
const TOKEN_KEY = `${PREFIX}secret.githubToken`;
const VIEW_KEY = `${PREFIX}view`;
const CSV_PATH = 'My_Portfolio.csv';
const API_BROKERS = ['ibkr', 'bitpanda', 'etoro'] as const;
const PARALLEL = 6;
const BUSY = 'Salvataggio in corso: attendi.';

export interface WebServiceOptions {
  version: string;
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;
  fetchImpl: typeof fetch;
  openUrl: (url: string) => void;
  reset: () => void;
  sha256: (text: string) => Promise<string>;
  now: () => Date;
}

/** The result of one read of the repository. */
interface Data {
  table: CsvTable | null;
  tableError: string | null;
  files: { path: string; bytes: Uint8Array }[]; // import files
  published: WebState | null;
  market: LiveMarket;
  importErrors: Partial<Record<ImportBroker, string>>;
  transfers: TransferCosts;
  auto: AutoState | null;
  autoErrors: Partial<Record<BrokerId, string>>;
  pricesAt: string | null;
}

const formats = Object.keys(FOLDERS) as Format[];
const folderOf = (format: Format): string => `${ROOT}/${FOLDERS[format]}/`;
/** A CSV file directly inside an import folder. */
const formatOf = (path: string): Format | undefined => formats.find((format) =>
  path.startsWith(folderOf(format)) && path.endsWith('.csv') && !path.slice(folderOf(format).length).includes('/'));

function storedFiles(files: Data['files'], broker: ImportBroker): StoredFile[] {
  return formats.filter((format) => brokerOf(format) === broker).flatMap((format) => files
    .filter((file) => formatOf(file.path) === format)
    .sort((a, b) => a.path.localeCompare(b.path))
    .map((file) => {
      const name = file.path.slice(folderOf(format).length);
      const end = endOf(format, name);
      // Git gives no import time.
      return { format, name, end, text: decode(file.bytes), modified: `${end}T00:00:00.000Z` };
    }));
}

const emptyState = (filePath: string | null): PortfolioState =>
  ({ filePath, error: null, columns: [], rows: [], tickers: [], loading: false, analysis: null });

export class WebService {
  private post: (message: HostMessage) => void = () => undefined;
  private data: Data | null = null;
  private pending: PreviewPlan | null = null;
  private readonly blobs = new Map<string, Uint8Array>(); // by SHA
  private sequence = 0;
  private loading = false;
  private writing = false;
  private error: string | null = null;
  private cryptoLive = false;

  constructor(private readonly options: WebServiceOptions) {}

  attach(post: (message: HostMessage) => void): void {
    this.post = post;
  }

  async handleMessage(message: WebviewMessage): Promise<void> {
    try {
      switch (message.type) {
        case 'ready':
          this.post({
            type: 'init', version: this.options.version, chat: [],
            ai: { provider: 'gemini', model: '', keySet: false, models: [], envKeyAvailable: false },
          });
          this.sendCloud();
          if (this.token()) await this.load();
          break;
        case 'setGithubToken':
          await this.setToken(message.token);
          break;
        case 'clearGithubToken':
          this.clearToken();
          break;
        case 'refreshAll':
        case 'gitFetch':
          await this.load();
          break;
        case 'setView':
          if (message.view !== 'csv' && message.view !== 'live') throw new Error('Vista non valida.');
          this.options.storage.setItem(VIEW_KEY, message.view);
          this.render(this.loading);
          break;
        case 'transaction':
          await this.transaction(message.input);
          break;
        case 'importFiles':
          await this.importFiles(message.files);
          break;
        case 'importConfirm':
          await this.confirmImport();
          break;
        case 'importCancel':
          this.pending = null;
          this.render(this.loading);
          break;
        case 'brokerOpen':
          if (!BROKER_IDS.includes(message.broker)) throw new Error('Broker non valido.');
          this.options.openUrl(GUIDES[message.broker].url);
          break;
        default:
          this.toast('info', 'Funzione disponibile solo nell\'estensione VS Code.');
      }
    } catch (error) {
      this.toast('error', (error as Error).message);
    }
  }

  private token(): string | null {
    return this.options.storage.getItem(TOKEN_KEY);
  }

  private view(): PortfolioView {
    return this.options.storage.getItem(VIEW_KEY) === 'csv' ? 'csv' : 'live';
  }

  private repo(): GitHubRepo {
    const token = this.token();
    if (!token) throw new Error('Token GitHub mancante.');
    return new GitHubRepo(token, this.options.fetchImpl);
  }

  private async setToken(value: string): Promise<void> {
    const token = value.trim();
    try {
      if (!token) throw new Error('Inserisci il token.');
      await new GitHubRepo(token, this.options.fetchImpl).tree();
    } catch (error) {
      this.error = (error as Error).message;
      this.sendCloud();
      throw error;
    }
    this.options.storage.setItem(TOKEN_KEY, token);
    await this.load();
  }

  private clearToken(): void {
    const { storage } = this.options;
    const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index));
    for (const key of keys) if (key?.startsWith(PREFIX)) storage.removeItem(key);
    this.sequence += 1; // a running load must not show data again
    this.data = null;
    this.pending = null;
    this.blobs.clear();
    this.options.reset();
  }

  /** Reads the repository. A newer load wins over an older one. */
  private async load(ref: string = BRANCH): Promise<void> {
    const sequence = ++this.sequence;
    this.loading = true;
    this.error = null;
    this.sendCloud();
    try {
      const data = await this.read(this.repo(), ref);
      if (sequence !== this.sequence) return;
      this.data = data;
      this.cryptoLive = false;
      if (data.table) this.post({ type: 'portfolio', state: { ...this.tableState(data.table), loading: true } });
      this.sendCloud();
      this.render(true);
      const prices = await fetchCryptoPrices(this.options.fetchImpl);
      if (sequence !== this.sequence) return;
      if (prices) {
        this.data = { ...data, market: withCryptoPrices(data.market, prices, today()) };
        this.cryptoLive = true;
      }
    } catch (error) {
      if (sequence !== this.sequence) return;
      this.error = (error as Error).message;
      this.toast('error', this.error);
      if (!this.data) this.post({ type: 'portfolio', state: { ...emptyState(null), error: this.error } });
    }
    this.loading = false;
    this.sendCloud();
    this.render(false);
  }

  private async read(repo: GitHubRepo, ref: string): Promise<Data> {
    const tree = await repo.tree(ref);
    const snapshotPaths = API_BROKERS.map((broker) => `${ROOT}/${broker}/snapshot.json`);
    const transfersPath = [ROOT, ...TRANSFER_COSTS].join('/');
    const wanted = [CSV_PATH, COSTS_FILE, transfersPath, WEB_STATE_PATH, ...snapshotPaths].filter((path) => tree.has(path))
      .concat([...tree.keys()].filter((path) => formatOf(path)));
    const contents = new Map<string, Uint8Array>();
    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < wanted.length) {
        const path = wanted[next++]!;
        const sha = tree.get(path)!;
        const bytes = this.blobs.get(sha) ?? await repo.bytes(sha);
        this.blobs.set(sha, bytes);
        contents.set(path, bytes);
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));

    const auto = await this.readAuto(repo);
    let published: WebState | null = null;
    const state = contents.get(WEB_STATE_PATH);
    if (state) {
      try {
        published = parseWebState(new TextDecoder().decode(state));
      } catch (error) {
        this.error = (error as Error).message;
      }
    }
    let table: CsvTable | null = null;
    let tableError: string | null = null;
    const csv = contents.get(CSV_PATH);
    if (csv) {
      try {
        table = decodeCsv(csv);
        for (const name of ['Symbol', 'Category']) {
          if (!table.columns.includes(name)) throw new Error(`Colonna '${name}' mancante nel portafoglio.`);
        }
      } catch (error) {
        table = null;
        tableError = (error as Error).message;
      }
    }
    // Same order as the extension: API snapshots, costs, imports, excluded instruments.
    const snapshots: BrokerSnapshot[] = [];
    for (const broker of API_BROKERS) {
      const bytes = contents.get(`${ROOT}/${broker}/snapshot.json`);
      const stored = bytes ? parseSnapshot(new TextDecoder().decode(bytes), broker) : null;
      const snapshot = newestSnapshot(stored, auto?.brokers[broker]);
      if (snapshot) snapshots.push(snapshot);
    }
    const autoErrors: Data['autoErrors'] = {};
    for (const broker of API_BROKERS) {
      const entry = auto?.brokers[broker];
      const used = snapshots.find((snapshot) => snapshot.broker === broker);
      // A newer snapshot of the PC makes the error obsolete.
      if (entry?.error && (!used || Date.parse(entry.checkedAt) > Date.parse(used.syncedAt))) autoErrors[broker] = entry.error;
    }
    const files = [...contents].filter(([path]) => formatOf(path)).map(([path, bytes]) => ({ path, bytes }));
    const transfersBytes = contents.get(transfersPath);
    const transfers = transfersBytes ? transferCostsFromText(decode(transfersBytes)) : {};
    let importErrors: Data['importErrors'] = {};
    try {
      const bitpanda = snapshots.find((snapshot) => snapshot.broker === 'bitpanda')?.positions;
      const costs = contents.get(COSTS_FILE);
      const imports = loadImports(
        (broker) => storedFiles(files, broker), published?.openings ?? {},
        costs ? costsFromText(decode(costs), bitpanda) : {},
        transfers,
      );
      snapshots.push(...imports.snapshots);
      importErrors = imports.errors;
    } catch (error) {
      importErrors = { traderepublic: (error as Error).message, flatex: (error as Error).message };
    }
    const { quotes, rates, tickers, at } = mergeMarket(published, auto);
    const market: LiveMarket = {
      parts: table ? csvParts(table) : [],
      snapshots: withoutExcluded(snapshots, published?.excluded ?? []),
      aliases: published?.aliases ?? {},
      tickers,
      quotes,
      rates,
    };
    return { table, tableError, files, published, market, importErrors, transfers, auto, autoErrors, pricesAt: at };
  }

  /** The branch of the GitHub Action is optional. A failure does not stop the load. */
  private async readAuto(repo: GitHubRepo): Promise<AutoState | null> {
    try {
      const sha = (await repo.tree(AUTO_BRANCH)).get(AUTO_PATH);
      if (!sha) throw new Error('File mancante.');
      const bytes = this.blobs.get(sha) ?? await repo.bytes(sha);
      this.blobs.set(sha, bytes);
      return parseAutoState(new TextDecoder().decode(bytes));
    } catch (error) {
      if (!(error instanceof GitHubError && error.status === 404)) {
        this.error = 'Dati automatici non disponibili: uso l\'ultima pubblicazione.';
      }
      return null;
    }
  }

  private tableState(table: CsvTable | null): PortfolioState {
    if (!table) return emptyState(null);
    const index = symbolColumn(table);
    return {
      ...emptyState(CSV_PATH),
      columns: table.columns,
      rows: table.rows,
      tickers: [...new Set(table.rows.map((row) => row[index] ?? '').filter((symbol) => symbol.trim()))].sort(),
    };
  }

  /** Posts the portfolio and the broker page from the data in memory. */
  private render(loading: boolean): void {
    const data = this.data;
    if (!data) return;
    const view = this.view();
    const { market } = data;
    const assignments = data.published?.assignments ?? {};
    let state = this.tableState(data.table);
    let valid: LiveMarket | null = market;
    if (data.tableError) {
      state = { ...emptyState(CSV_PATH), error: data.tableError };
      valid = null;
    } else if (data.table || (view === 'live' && market.snapshots.length > 0)) {
      try {
        const table = data.table ?? { columns: ['Symbol', 'Category'], rows: [], eol: '\n', bom: false };
        const { rows, options } = analyse(table, market, assignments, view === 'live');
        state.analysis = {
          rows, options, usdRateMissing: !('USD' in market.rates),
          updatedAt: data.pricesAt ?? this.options.now().toISOString(),
        };
      } catch (error) {
        state.error = (error as Error).message;
        valid = null;
      }
    }
    this.post({ type: 'portfolio', state: { ...state, loading } });
    this.post({
      type: 'brokers',
      state: brokersState({
        view, snapshots: market.snapshots, market: valid, assignments,
        configured: new Set(market.snapshots.map((snapshot) => snapshot.broker)),
        syncing: new Set(), errors: { ...data.importErrors, ...data.autoErrors },
        git: { path: null, problem: null, branch: BRANCH, ahead: 0, behind: 0, changes: [], otherChanges: 0 },
        found: [], preview: this.pending?.preview ?? null,
        auto: data.auto ? autoInfo(data.auto) : null,
      }),
    });
  }

  private async transaction(input: TransactionInput): Promise<void> {
    const reply = (ok: boolean, message: string): void => this.post({ type: 'transactionResult', ok, message });
    const invalid = this.writing ? BUSY : validateTransaction(input);
    if (invalid) {
      reply(false, invalid);
      return;
    }
    this.writing = true;
    let saved: string;
    try {
      this.sendCloud();
      const repo = this.repo();
      // The SHA and the content come from the same tree: GitHub rejects the write if the file changed.
      const sha = (await repo.tree()).get(CSV_PATH);
      if (!sha) throw new Error('Nessun file CSV.');
      const table = applyTransaction(decodeCsv(await repo.bytes(sha)), input);
      const bytes = new TextEncoder().encode(serializeCsv(table));
      saved = await repo.put(CSV_PATH, bytes, 'Portfolio web: aggiorna My_Portfolio.csv', sha);
    } catch (error) {
      reply(false, (error as Error).message);
      return;
    } finally {
      this.writing = false;
      this.sendCloud();
    }
    reply(true, `Aggiornato ${input.symbol} (${input.currency})`);
    await this.load(saved);
  }

  private async importFiles(files: UploadedFile[]): Promise<void> {
    const data = this.data;
    if (!data) throw new Error('Dati non ancora letti: premi Aggiorna e riprova.');
    const items = [];
    for (const file of files) {
      const item = inspect(file.name, new Date(file.modified), file.bytes);
      items.push({ ...item, hash: (await this.options.sha256(item.text)).slice(0, 8) });
    }
    this.pending = planImport(items, {
      traderepublic: storedFiles(data.files, 'traderepublic'), flatex: storedFiles(data.files, 'flatex'),
    }, data.published?.openings ?? {}, data.transfers);
    this.render(this.loading);
  }

  private async confirmImport(): Promise<void> {
    if (this.writing) throw new Error(BUSY);
    const plan = this.pending;
    if (!plan) return;
    this.writing = true;
    this.pending = null;
    let written = 0;
    let saved: string | undefined;
    try {
      this.sendCloud();
      const repo = this.repo();
      const tree = await repo.tree();
      // One after the other: GitHub rejects parallel writes.
      for (const item of plan.writes) {
        const path = [ROOT, ...item.parts].join('/');
        if (tree.has(path)) continue;
        saved = await repo.put(path, new TextEncoder().encode(item.text), 'Portfolio web: importa un export del broker');
        written += 1;
      }
      this.toast(written > 0 ? 'success' : 'info', written > 0 ? 'Importazione confermata.' : 'Niente di nuovo da importare.');
    } catch (error) {
      this.toast('error', `${(error as Error).message} File salvati: ${written}.`);
    } finally {
      this.writing = false;
    }
    await this.load(saved);
  }

  private sendCloud(): void {
    this.post({
      type: 'cloud',
      state: {
        tokenSet: this.token() !== null, busy: this.loading || this.writing, repo: REPO, error: this.error,
        publishedAt: this.data?.published?.publishedAt ?? null, cryptoLive: this.cryptoLive,
        auto: this.data?.auto ? autoInfo(this.data.auto) : null, pricesAt: this.data?.pricesAt ?? null,
      },
    });
  }

  private toast(level: 'info' | 'warn' | 'error' | 'success', message: string): void {
    this.post({ type: 'toast', level, message });
  }
}
