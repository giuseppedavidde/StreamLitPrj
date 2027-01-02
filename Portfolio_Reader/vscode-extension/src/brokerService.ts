/** Broker sync, CSV imports, data repository and their stored settings. */
import { closeSync, existsSync, openSync, readdirSync, readSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, sep } from 'node:path';
import * as vscode from 'vscode';
import { bitpanda, operationTypes } from './brokers/bitpanda';
import { etoro } from './brokers/etoro';
import { GUIDES } from './brokers/guides';
import { ibkrFlex } from './brokers/ibkrFlex';
import {
  BROKER_IDS, type ApiAdapter, type Assignments, type BrokerDeps, type BrokerId, type BrokerSnapshot, type Openings,
} from './brokers/types';
import { AUTO_BRANCH, AUTO_PATH, autoInfo, parseAutoState, type AutoInfo } from './core/autoState';
import type { CsvTable } from './core/csv';
import type { LiveMarket } from './core/live';
import { buildPortfolioSummary } from './core/portfolioSummary';
import { groupParts, normalizeSplit } from './core/split';
import { analyse, brokersState, HOUR, withoutExcluded } from './core/view';
import { buildWebState } from './core/webState';
import { BACKUP_CSV, DataRepo, findDataRepo, MISSING_CLONE } from './git/dataRepo';
import { detect, type Format } from './importers/index';
import {
  costBasis,
  load, preview, readSnapshot, removeSnapshot, savePreview, writeSnapshot, writeSummaryFile, writeWebState, type PreviewPlan,
} from './importers/store';
import type { BrokersState, CsvLocation, HostMessage, PortfolioView, WebviewMessage } from './types';

const ADAPTERS: ApiAdapter[] = [ibkrFlex, bitpanda, etoro];
const SKIP_AGE = 6 * HOUR;
const SCAN_AGE = 30 * 24 * HOUR;

export interface BrokerHooks {
  send: (message: HostMessage) => void;
  toast: (level: 'info' | 'warn' | 'error' | 'success', message: string) => void;
  /** Evaluates the portfolio again. `reset` drops the old numbers first. */
  reload: (reset?: boolean) => Promise<void>;
  csvPath: () => string | null;
}

type Snapshots = Partial<Record<BrokerId, BrokerSnapshot>>;

export class BrokerService {
  private readonly errors = new Map<BrokerId, string>();
  private importErrors: Partial<Record<BrokerId, string>> = {};
  private readonly syncing = new Set<BrokerId>();
  private running: Promise<void> = Promise.resolve();
  private market: LiveMarket | null = null;
  private live: BrokerSnapshot[] = [];
  private pending: PreviewPlan | null = null;
  private found: { name: string; format: Format; path: string }[] = [];
  private publishSequence = 0;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly output: vscode.OutputChannel,
    private readonly hooks: BrokerHooks,
  ) {}

  // Stored settings

  view(): PortfolioView {
    return this.context.globalState.get<PortfolioView>('portfolio.view') === 'csv' ? 'csv' : 'live';
  }

  assignments(): Assignments {
    return this.context.globalState.get<Assignments>('broker.assignments') ?? {};
  }

  async setAssignments(next: Assignments): Promise<void> {
    await this.context.globalState.update('broker.assignments', next);
  }

  busy(): boolean {
    return this.syncing.size > 0;
  }

  /** Changes when the broker positions or the manual quantities change. */
  signature(): string {
    return JSON.stringify([this.assignments(), this.live.map(({ broker, positions }) => [broker, positions])]);
  }

  async csvLocation(path: string): Promise<CsvLocation> {
    const repo = await this.writableRepo();
    if (!repo) return 'local';
    const inside = relative(realpathSync(repo), realpathSync(path));
    if (inside.startsWith('..') || isAbsolute(inside)) return 'local';
    return inside.startsWith(`Portfolio${sep}`) || inside === BACKUP_CSV ? 'commit' : 'repo';
  }

  private openings(): Openings {
    return this.context.globalState.get<Openings>('broker.openings') ?? {};
  }

  private depositCosts(): Record<string, number> {
    return this.context.globalState.get<Record<string, number>>('bitpanda.depositCosts') ?? {};
  }

  private stored(): Snapshots {
    return this.context.globalState.get<Snapshots>('broker.snapshots') ?? {};
  }

  private config(): vscode.WorkspaceConfiguration {
    return vscode.workspace.getConfiguration('portfolioReader');
  }

  private async repoPath(): Promise<string | null> {
    const configured = this.config().get<string>('dataRepoPath')?.trim() ?? '';
    const folders = (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.fsPath);
    // The portfolio CSV is often inside the clone: search from it too, also without a workspace.
    const csv = this.config().get<string>('csvPath')?.trim() ?? '';
    return findDataRepo(configured, csv ? [...folders, csv] : folders);
  }

  /** The repository folder, only if it exists. */
  private async writableRepo(): Promise<string | null> {
    const path = await this.repoPath();
    return path && existsSync(path) ? path : null;
  }

  private downloads(): string {
    const configured = this.config().get<string>('downloadsPath')?.trim();
    if (configured) return configured;
    const english = join(homedir(), 'Downloads');
    return existsSync(english) ? english : join(homedir(), 'Scaricati');
  }

  private async credentials(id: BrokerId): Promise<Record<string, string> | null> {
    const stored = await this.context.secrets.get(`portfolioReader.broker.${id}`);
    if (!stored) return null;
    try {
      return JSON.parse(stored) as Record<string, string>;
    } catch {
      return null;
    }
  }

  private deps(): BrokerDeps {
    return {
      fetch: (input, init) => fetch(input, init),
      now: () => new Date(),
      wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      depositCosts: this.depositCosts(),
    };
  }

  // Data for the live view

  /** API snapshots (stored, else the file of the repository) and the imports of the repository. */
  async liveData(): Promise<BrokerSnapshot[]> {
    const repo = await this.writableRepo();
    const stored = this.stored();
    const snapshots: BrokerSnapshot[] = [];
    for (const adapter of ADAPTERS) {
      const snapshot = stored[adapter.id] ?? (repo ? readSnapshot(repo, adapter.id) : null);
      if (snapshot) snapshots.push(snapshot);
    }
    this.importErrors = {};
    if (repo) {
      try {
        const bitpandaPositions = snapshots.find((snapshot) => snapshot.broker === 'bitpanda')?.positions;
        const imports = load(repo, this.openings(), costBasis(repo, bitpandaPositions));
        snapshots.push(...imports.snapshots);
        this.importErrors = imports.errors;
      } catch (error) {
        this.importErrors = { traderepublic: (error as Error).message, flatex: (error as Error).message };
      }
    }
    this.live = withoutExcluded(snapshots, this.config().get<string[]>('excludedInstruments') ?? []);
    return this.live;
  }

  setMarket(market: LiveMarket | null): void {
    this.market = market;
  }

  async publish(): Promise<void> {
    const sequence = ++this.publishSequence;
    const snapshots = this.live;
    const repo = await this.repoPath();
    const git = await new DataRepo(repo).status();
    const configured = new Set<BrokerId>();
    for (const id of BROKER_IDS) {
      const found = GUIDES[id].kind === 'api'
        ? (await this.credentials(id)) !== null : snapshots.some((item) => item.broker === id);
      if (found) configured.add(id);
    }
    const auto = await this.autoRefresh(repo);
    if (sequence !== this.publishSequence) return;
    const state = brokersState({
      view: this.view(), snapshots, market: this.market, assignments: this.assignments(),
      configured, syncing: this.syncing,
      errors: { ...this.importErrors, ...Object.fromEntries(this.errors) },
      git, found: this.found.map(({ name, format }) => ({ name, format })),
      preview: this.pending?.preview ?? null,
      auto,
    });
    this.hooks.send({ type: 'brokers', state });
  }

  /** The summary for Budget App, always from the live view. An error goes to the log only. */
  async writeSummary(table: CsvTable, market: LiveMarket): Promise<void> {
    try {
      const repo = await this.writableRepo();
      // Without prices, the older file is better.
      if (!repo || market.quotes.size === 0) return;
      const assignments = this.assignments();
      const { rows, options } = analyse(table, market, assignments, true);
      const state = brokersState({
        view: 'live', snapshots: market.snapshots, market, assignments,
        configured: new Set(), syncing: new Set(),
        errors: { ...this.importErrors, ...Object.fromEntries(this.errors) },
        git: { path: null, problem: null, branch: null, ahead: 0, behind: 0, changes: [], otherChanges: 0 },
        found: [], preview: null, auto: null,
      });
      const dates = [...market.quotes.values()].flatMap((quote) => (quote.date ? [quote.date] : [])).sort();
      const summary = buildPortfolioSummary({
        now: new Date(), rows, options, cards: state.brokers, csvValue: state.csvValue,
        usdRateMissing: !('USD' in market.rates), pricesDate: dates.at(-1) ?? null,
      });
      if (summary) writeSummaryFile(repo, `${JSON.stringify(summary, null, 2)}\n`);
    } catch (error) {
      this.output.appendLine(`[riepilogo] ${(error as Error).message}`);
    }
  }

  /** Only for the display: the PC gets its own live data. */
  private async autoRefresh(repo: string | null): Promise<AutoInfo | null> {
    const text = await new DataRepo(repo).file(AUTO_BRANCH, AUTO_PATH);
    if (text === null) return null;
    try {
      return autoInfo(parseAutoState(text));
    } catch (error) {
      this.output.appendLine(`[auto] ${(error as Error).message}`);
      return null;
    }
  }

  // Sync

  /** One run at a time. Without `force`, a snapshot younger than 6 hours stays. */
  syncBrokers(force: boolean, only?: BrokerId): Promise<void> {
    this.running = this.running.then(() => this.runSync(force, only)).catch((error: unknown) => {
      this.output.appendLine(`[broker] ${(error as Error).message}`);
    });
    return this.running;
  }

  private async runSync(force: boolean, only?: BrokerId): Promise<void> {
    const jobs: { adapter: ApiAdapter; credentials: Record<string, string> }[] = [];
    for (const adapter of ADAPTERS) {
      if (only && adapter.id !== only) continue;
      const credentials = await this.credentials(adapter.id);
      if (!credentials) continue;
      const old = this.stored()[adapter.id];
      if (!force && old && Date.now() - Date.parse(old.syncedAt) < SKIP_AGE) continue;
      jobs.push({ adapter, credentials });
    }
    if (jobs.length === 0) return;
    for (const job of jobs) this.syncing.add(job.adapter.id);
    await this.publish();
    const results = await Promise.all(jobs.map(async ({ adapter, credentials }) => {
      try {
        const snapshot = await adapter.fetchSnapshot(credentials, this.deps());
        this.errors.delete(adapter.id);
        return snapshot;
      } catch (error) {
        const message = (error as Error).message;
        this.errors.set(adapter.id, message);
        this.output.appendLine(`[broker] ${adapter.id}: ${message}`);
        this.hooks.toast('error', `${GUIDES[adapter.id].label}: ${message}`);
        return null;
      } finally {
        this.syncing.delete(adapter.id);
      }
    }));
    const good = results.filter((result): result is BrokerSnapshot => result !== null);
    if (good.length > 0) {
      const next: Snapshots = { ...this.stored() };
      for (const snapshot of good) next[snapshot.broker] = snapshot;
      await this.context.globalState.update('broker.snapshots', next);
      const repo = await this.writableRepo();
      for (const snapshot of good) {
        try {
          if (repo) writeSnapshot(repo, snapshot);
        } catch (error) {
          this.output.appendLine(`[broker] snapshot ${snapshot.broker}: ${(error as Error).message}`);
        }
        this.hooks.toast('success', `${GUIDES[snapshot.broker].label}: sincronizzato.`);
      }
    }
    await this.hooks.reload();
  }

  /** Git pull, broker sync, then the scan of the downloads folder. Never throws. */
  async startup(): Promise<void> {
    try {
      const repo = await this.writableRepo();
      if (repo) {
        await new DataRepo(repo).sync().catch((error: Error) => this.output.appendLine(`[git] ${error.message}`));
        await this.hooks.reload();
      }
      await this.syncBrokers(false);
      await this.scanDownloads();
      await this.publish();
    } catch (error) {
      this.output.appendLine(`[avvio] ${(error as Error).message}`);
    }
  }

  // Imports

  private async scanDownloads(): Promise<void> {
    this.found = [];
    const repo = await this.writableRepo();
    const folder = this.downloads();
    if (!repo || !existsSync(folder)) return;
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (!entry.isFile() || !/\.csv$/i.test(entry.name)) continue;
      const path = join(folder, entry.name);
      try {
        if (Date.now() - statSync(path).mtimeMs > SCAN_AGE) continue;
        // Only the first line: other files of the folder are not read.
        const buffer = Buffer.alloc(4096);
        const file = openSync(path, 'r');
        let length = 0;
        try {
          length = readSync(file, buffer, 0, buffer.length, 0);
        } finally {
          closeSync(file);
        }
        const { format } = detect(buffer.subarray(0, length).toString('utf8'));
        if (preview([path], repo).writes.length > 0) this.found.push({ name: entry.name, format, path });
      } catch {
        // not a broker export
      }
    }
  }

  private async startImport(paths: string[]): Promise<void> {
    const repo = await this.writableRepo();
    if (!repo) throw new Error(MISSING_CLONE);
    this.pending = preview(paths, repo, this.openings());
    await this.publish();
  }

  async pickImport(): Promise<void> {
    if (!(await this.writableRepo())) throw new Error(MISSING_CLONE);
    const picked = await vscode.window.showOpenDialog({
      canSelectMany: true, filters: { CSV: ['csv'] }, defaultUri: vscode.Uri.file(this.downloads()),
    });
    if (!picked?.length) return;
    await this.startImport(picked.map((uri) => uri.fsPath));
  }

  private async confirmImport(): Promise<void> {
    const plan = this.pending;
    const repo = await this.writableRepo();
    if (!plan || !repo) return;
    const written = savePreview(plan, repo);
    this.pending = null;
    await this.scanDownloads();
    this.hooks.toast(written > 0 ? 'success' : 'info', written > 0 ? 'Importazione confermata.' : 'Niente di nuovo da importare.');
    await this.hooks.reload(true);
  }

  // Bitpanda diagnostics

  async showBitpandaTypes(): Promise<void> {
    const credentials = await this.credentials('bitpanda');
    if (!credentials) {
      this.output.appendLine('[bitpanda] Configura prima la API key.');
      return;
    }
    try {
      const types = await operationTypes(credentials, this.deps());
      this.output.appendLine('[bitpanda] operation_type | transaction_type | flow | wallet_type | status');
      for (const line of types) this.output.appendLine(line);
    } catch (error) {
      this.output.appendLine(`[bitpanda] ${(error as Error).message}`);
    }
  }

  // Webview messages

  async handleMessage(message: WebviewMessage): Promise<void> {
    switch (message.type) {
      case 'setView':
        if (message.view !== 'csv' && message.view !== 'live') throw new Error('Vista non valida.');
        await this.context.globalState.update('portfolio.view', message.view);
        await this.hooks.reload(true);
        break;
      case 'brokerOpen': {
        this.check(message.broker);
        const overrides = this.config().get<Record<string, string>>('brokerUrls') ?? {};
        const custom = overrides[message.broker];
        const url = typeof custom === 'string' && custom.startsWith('https://') ? custom : GUIDES[message.broker].url;
        await vscode.env.openExternal(vscode.Uri.parse(url));
        break;
      }
      case 'copyGuidePrompt': {
        this.check(message.broker);
        // The text comes from the guide, never from the webview.
        const text = GUIDES[message.broker].assistant?.prompt;
        if (!text) throw new Error('Nessun testo da copiare.');
        await vscode.env.clipboard.writeText(text);
        this.hooks.toast('success', 'Testo copiato.');
        break;
      }
      case 'brokerConfigure':
        await this.configure(message.broker);
        break;
      case 'brokerRemove':
        await this.remove(message.broker);
        break;
      case 'brokerSync':
        this.check(message.broker);
        await this.syncBrokers(true, message.broker);
        break;
      case 'depositCost':
        await this.askDepositCost();
        break;
      case 'opening':
        await this.askOpening(message.broker, message.instrument);
        break;
      case 'assignPart':
        await this.assign(message.symbol, message.part, message.split);
        break;
      case 'importPick':
        await this.pickImport();
        break;
      case 'importFound': {
        const file = this.found.find((item) => item.name === message.name);
        if (!file) throw new Error('File non più disponibile.');
        await this.startImport([file.path]);
        break;
      }
      case 'importConfirm':
        await this.confirmImport();
        break;
      case 'importCancel':
        this.pending = null;
        await this.publish();
        break;
      case 'gitFetch':
        await new DataRepo(await this.repoPath()).sync();
        this.hooks.toast('success', 'Dati aggiornati da GitHub.');
        await this.scanDownloads();
        await this.hooks.reload();
        break;
      case 'gitCommit':
        await this.commit();
        break;
      case 'gitPush':
        await this.push();
        break;
      case 'pickDataRepo':
        await this.pickRepo();
        break;
      case 'publishWeb':
        await this.publishWeb();
        break;
    }
  }

  private check(id: BrokerId): void {
    if (!BROKER_IDS.includes(id)) throw new Error('Broker non valido.');
  }

  private async configure(id: BrokerId): Promise<void> {
    const adapter = ADAPTERS.find((item) => item.id === id);
    if (!adapter) throw new Error('Broker non valido.');
    const credentials: Record<string, string> = {};
    for (const field of adapter.fields) {
      const value = await vscode.window.showInputBox({ prompt: field.prompt, password: field.secret, ignoreFocusOut: true });
      if (!value?.trim()) return;
      credentials[field.key] = value.trim();
    }
    await this.context.secrets.store(`portfolioReader.broker.${adapter.id}`, JSON.stringify(credentials));
    this.errors.delete(adapter.id);
    await this.syncBrokers(true, adapter.id);
  }

  private async remove(id: BrokerId): Promise<void> {
    if (!ADAPTERS.some((item) => item.id === id)) throw new Error('Broker non valido.');
    const answer = await vscode.window.showWarningMessage(
      `Rimuovere le chiavi e le posizioni salvate di ${GUIDES[id].label}?`, { modal: true }, 'Rimuovi',
    );
    if (answer !== 'Rimuovi') return;
    await this.context.secrets.delete(`portfolioReader.broker.${id}`);
    const next = { ...this.stored() };
    delete next[id];
    await this.context.globalState.update('broker.snapshots', next);
    const repo = await this.writableRepo();
    if (repo) removeSnapshot(repo, id);
    this.errors.delete(id);
    this.hooks.toast('success', `${GUIDES[id].label}: rimosso.`);
    await this.hooks.reload(true);
  }

  private async askNumber(prompt: string): Promise<number | null> {
    const text = await vscode.window.showInputBox({ prompt, ignoreFocusOut: true });
    if (text === undefined || !text.trim()) return null;
    const value = Number(text.trim().replace(',', '.'));
    if (!Number.isFinite(value) || value < 0) throw new Error('Numero non valido: usa solo cifre e il separatore decimale.');
    return value;
  }

  private async askDepositCost(): Promise<void> {
    const symbol = (await vscode.window.showInputBox({ prompt: 'Simbolo della crypto (es. BTC)', ignoreFocusOut: true }))
      ?.trim().toUpperCase();
    if (!symbol) return;
    const cost = await this.askNumber(`Costo di 1 ${symbol} depositato, in EUR`);
    if (cost === null) return;
    await this.context.globalState.update('bitpanda.depositCosts', { ...this.depositCosts(), [symbol]: cost });
    await this.hooks.reload(true);
    await this.syncBrokers(true, 'bitpanda');
  }

  private async askOpening(broker: BrokerId, instrument: string): Promise<void> {
    const known = this.live.find((item) => item.broker === broker);
    const valid = (broker === 'traderepublic' || broker === 'flatex') && known !== undefined && [
      ...known.positions.filter((position) => position.issue).map((position) => position.isin ?? position.symbol),
      ...known.skipped.map((item) => item.instrument),
    ].includes(instrument);
    if (!valid) throw new Error('Strumento non valido.');
    const shares = await this.askNumber(`${instrument}: quantità posseduta prima del primo movimento importato`);
    if (shares === null) return;
    const invested = await this.askNumber(`${instrument}: costo totale di quella quantità, in EUR`);
    if (invested === null) return;
    await this.context.globalState.update('broker.openings', {
      ...this.openings(), [`${broker}|${instrument}`]: { shares, invested },
    });
    await this.hooks.reload(true);
  }

  private async assign(symbol: string, part: 'Others' | 'unassigned', split: unknown): Promise<void> {
    if (part !== 'Others' && part !== 'unassigned') throw new Error('Parte non valida.');
    const own = groupParts(this.market?.parts ?? []).find((item) => item.symbol === symbol && item.part === part);
    if (!own) throw new Error('Titolo non valido.');
    const value = normalizeSplit(split, own.shares);
    const next: Assignments = { ...this.assignments() };
    const entry = { ...next[symbol] };
    if (value) entry[part] = value;
    else delete entry[part];
    if (Object.keys(entry).length > 0) next[symbol] = entry;
    else delete next[symbol];
    await this.context.globalState.update('broker.assignments', next);
    await this.hooks.reload(true);
  }

  private async commit(): Promise<void> {
    const message = await vscode.window.showInputBox({
      prompt: 'Messaggio del commit', value: `Portfolio: aggiorna dati broker ${new Date().toLocaleDateString('sv-SE')}`,
      ignoreFocusOut: true,
    });
    if (!message?.trim()) return;
    const result = await new DataRepo(await this.repoPath()).commit(message.trim());
    this.hooks.toast('success', result);
    await this.publish();
  }

  private async push(): Promise<void> {
    const repo = new DataRepo(await this.repoPath());
    const { ahead } = await repo.status();
    if (ahead > 0) {
      const answer = await vscode.window.showWarningMessage(
        `Push di ${ahead} commit: sono inclusi anche i commit fatti fuori dall'estensione.`, { modal: true }, 'Push',
      );
      if (answer !== 'Push') return;
    }
    this.hooks.toast('success', await repo.push());
    await this.publish();
  }

  /** Writes the data of the web app into the repository, then commits and pushes. */
  private async publishWeb(): Promise<void> {
    if (this.busy()) throw new Error('Sincronizzazione in corso: riprova quando è finita.');
    const repo = await this.writableRepo();
    if (!repo) throw new Error(MISSING_CLONE);
    const data = new DataRepo(repo);
    const status = await data.status();
    if (status.problem) throw new Error(status.problem);
    const csv = this.hooks.csvPath();
    const inRepo = csv !== null && existsSync(csv) && realpathSync(csv) === join(realpathSync(repo), 'My_Portfolio.csv');
    const detail = [
      'Posizioni, prezzi e impostazioni vanno nel repository privato, senza chiavi.',
      inRepo
        ? 'La pubblicazione include My_Portfolio.csv.'
        : 'La web app usa il My_Portfolio.csv del repository. Il CSV di questo PC è un file diverso.',
      ...(status.ahead > 0 ? [`Il push include anche ${status.ahead} commit precedenti.`] : []),
    ].join('\n');
    const answer = await vscode.window.showWarningMessage(
      'Pubblicare i dati per la web app?', { modal: true, detail }, 'Pubblica',
    );
    if (answer !== 'Pubblica') return;
    await data.sync();
    await this.hooks.reload(); // the pull can change the files
    if (!this.market || this.market.quotes.size === 0) {
      throw new Error('Prezzi non disponibili: premi Aggiorna dati e riprova.');
    }
    try {
      for (const snapshot of Object.values(this.stored())) writeSnapshot(repo, snapshot, true);
      const state = buildWebState({
        now: new Date(), openings: this.openings(), assignments: this.assignments(),
        excluded: this.config().get<string[]>('excludedInstruments') ?? [], market: this.market,
        depositCosts: this.depositCosts(),
      });
      writeWebState(repo, `${JSON.stringify(state, null, 2)}\n`);
      await data.commit('Portfolio: pubblica per la web app', inRepo ? ['My_Portfolio.csv'] : []);
      await data.push();
      this.hooks.toast('success', 'Dati pubblicati per la web app.');
    } finally {
      await this.publish();
    }
  }

  private async pickRepo(): Promise<void> {
    const picked = await vscode.window.showOpenDialog({ canSelectFiles: false, canSelectFolders: true, canSelectMany: false });
    const folder = picked?.[0];
    if (!folder) return;
    await this.config().update('dataRepoPath', folder.fsPath, vscode.ConfigurationTarget.Global);
    await this.hooks.reload(true);
  }
}
