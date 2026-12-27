/** Host logic. One service serves the sidebar and the dashboard. */
import { readFile, stat } from 'node:fs/promises';
import { basename } from 'node:path';
import * as vscode from 'vscode';
import { ClaudeCodeCliAgent } from './ai/claudecode';
import type { StreamingLlmClient } from './ai/client';
import { loadKnowledge } from './ai/knowledge';
import { OpenCodeCliAgent } from './ai/opencode';
import { followUpPrompt, reportPrompt, type PromptAsset } from './ai/prompts';
import { AiProvider, envKeyFor, listProviderModels } from './ai/provider';
import { importWarnings, filterRows, aggregate, parseBitpanda, planImport } from './core/bitpandaImport';
import { parseCsv, serializeCsv, type CsvTable } from './core/csv';
import { portfolioHistory } from './core/history';
import { evaluate, readHoldings, totals, type Row } from './core/holdings';
import { applyOperations, diffTables, type Operation } from './core/ledger';
import { analyze, DEFAULT_PARAMS, volumeInfo, type Bar, type DcaParams } from './core/ta';
import { DotEnv, envPaths } from './env';
import { GitHubError, GitHubFile } from './github';
import { BitpandaTicker } from './market/bitpandaTicker';
import { coinVolume } from './market/coingecko';
import { YahooClient } from './market/yahoo';
import { redact } from './redact';
import { Store, type Saved } from './store';
import {
  PROVIDER_MODELS, PROVIDER_TYPES,
  type AiConfig, type AiConfigState, type AppState, type ChatMessage, type DcaChoice, type HostMessage,
  type ImportPlanView, type Problem, type ProviderType, type ReportState, type Source, type ToastLevel, type WebviewMessage,
} from './types';

const LLM_TIMEOUT_MS = 300_000;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const COMMIT_MESSAGE = 'Update from Crypto Tracker (VS Code)';
const SECRET_PREFIX = 'cryptoTracker.apiKey.';

type Post = (message: HostMessage) => void;

export class CryptoService implements vscode.Disposable {
  private readonly store: Store;
  private dotenv: DotEnv;
  private readonly ticker: BitpandaTicker;
  private readonly yahoo: YahooClient;
  private readonly posts = new Set<Post>();
  private readonly secrets = new Set<string>();

  private saved: Saved | null = null;
  private loading: Promise<void> | null = null;
  private starting: Promise<void> | null = null;
  private pulled = false;
  private busy: string | null = null;
  private pullProblem: Problem | null = null;
  private marketProblem: Problem | null = null;
  private prices = new Map<string, number>();
  private pricesAt: string | null = null;
  private readonly bars = new Map<string, Bar[]>();
  private importPlan: ImportPlanView | null = null;
  private report: ReportState = { text: '', running: false, error: null };
  private chat: ChatMessage[] = [];
  private chatRunning = false;
  private ai: AiConfigState;
  private cachedLlm: { signature: string; client: StreamingLlmClient } | null = null;
  private readonly models: Partial<Record<ProviderType, string[]>> = {};

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly output: vscode.OutputChannel,
    private readonly openPanel: () => void,
  ) {
    this.store = new Store(context.globalStorageUri.fsPath);
    this.dotenv = this.createDotEnv();
    this.ticker = new BitpandaTicker();
    this.yahoo = new YahooClient();
    const config = this.aiConfig();
    this.ai = { ...config, keySet: false, envKeyAvailable: false, models: PROVIDER_MODELS[config.provider] };
  }

  dispose(): void {
    this.posts.clear();
  }

  attach(post: Post): () => void {
    this.posts.add(post);
    return () => this.posts.delete(post);
  }

  /** Shows the cache immediately, then pulls, then gets the market data. Runs once. */
  start(): Promise<void> {
    this.starting ??= (async () => {
      await this.load();
      await this.refreshAi();
      await this.pull();
    })().catch((error) => this.fail(error));
    return this.starting;
  }

  async handle(message: WebviewMessage, reply: Post): Promise<void> {
    try {
      await this.dispatch(message, reply);
    } catch (error) {
      this.fail(error);
    }
  }

  private async dispatch(message: WebviewMessage, reply: Post): Promise<void> {
    const text = (value: unknown): value is string => typeof value === 'string';
    const names = (value: unknown): value is string[] => Array.isArray(value) && value.every(text);
    const provider = (value: unknown): value is ProviderType => (PROVIDER_TYPES as unknown[]).includes(value);
    switch (message?.type) {
      case 'ready':
        await this.load();
        reply({ type: 'state', state: this.state() });
        await this.start();
        break;
      case 'openPanel': this.openPanel(); break;
      case 'pull': await this.pull(); break;
      case 'push': await this.push(); break;
      case 'refresh': await this.refresh(); break;
      case 'selectEnv': await this.selectEnv(); break;
      case 'openLocal': await this.openLocal(); break;
      case 'openSettings': await vscode.commands.executeCommand('workbench.action.openSettings', 'cryptoTracker'); break;
      case 'addTransaction': {
        const { symbol, invested, quantity, staking, date } = message;
        if (!text(symbol) || typeof invested !== 'number' || typeof quantity !== 'number' || typeof staking !== 'boolean'
          || !text(date) || !/^(\d{4}-\d{2}-\d{2})?$/.test(date) || !/^[A-Za-z0-9]{0,15}$/.test(symbol.trim())) {
          throw new Error('Transazione non valida.');
        }
        await this.addTransaction({ symbol: symbol.trim().toUpperCase(), invested, quantity, staking, date });
        break;
      }
      case 'undoOperation': if (text(message.id)) await this.undo(message.id); break;
      case 'importPick': await this.importPick(); break;
      case 'importApply': if (names(message.symbols)) await this.importApply(message.symbols); break;
      case 'importCancel': this.importPlan = null; this.send(); break;
      case 'setDca':
        if (Number.isFinite(message.budget) && names(message.symbols)) {
          await this.context.globalState.update('dca', { budget: message.budget, symbols: message.symbols });
          this.send();
        }
        break;
      case 'report': await this.runReport(); break;
      case 'ask': if (text(message.text)) await this.ask(message.text.trim()); break;
      case 'chatClear': this.chat = []; this.send(); break;
      case 'setAiConfig':
        if (provider(message.provider) && text(message.model) && message.model.trim()) {
          await this.context.globalState.update('ai.provider', message.provider);
          await this.context.globalState.update(`ai.model.${message.provider}`, message.model.trim());
          await this.refreshAi(true);
          this.toast('success', `AI configurata: ${message.provider} / ${message.model.trim()}`);
        }
        break;
      case 'setApiKey':
        if (provider(message.provider) && text(message.apiKey) && message.apiKey.trim()) {
          this.secrets.add(message.apiKey.trim());
          await this.context.secrets.store(SECRET_PREFIX + message.provider, message.apiKey.trim());
          await this.refreshAi(true);
          this.toast('success', `Chiave API salvata per ${message.provider}.`);
        }
        break;
      case 'clearApiKey':
        if (provider(message.provider)) {
          await this.context.secrets.delete(SECRET_PREFIX + message.provider);
          await this.refreshAi();
          this.toast('info', `Chiave API rimossa per ${message.provider}.`);
        }
        break;
      default: break;
    }
  }

  // Settings, cache and files

  private config(): vscode.WorkspaceConfiguration {
    return vscode.workspace.getConfiguration('cryptoTracker');
  }

  private folders(): string[] {
    return (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.fsPath);
  }

  private createDotEnv(): DotEnv {
    return new DotEnv(envPaths(this.config().get<string>('envPath')?.trim() ?? '', this.folders()));
  }

  private envValue(name: string): string {
    const value = this.dotenv.get(name) ?? process.env[name] ?? '';
    if (value && /TOKEN|KEY/.test(name)) this.secrets.add(value);
    return value;
  }

  private target(): { repository: string; path: string } {
    return {
      repository: this.config().get<string>('github.repository')?.trim() ?? '',
      path: this.config().get<string>('github.path')?.trim() ?? '',
    };
  }

  private github(): GitHubFile {
    return new GitHubFile({ ...this.target(), token: () => this.envValue('GITHUB_TOKEN') });
  }

  private load(): Promise<void> {
    this.loading ??= (async () => {
      const { repository, path } = this.target();
      this.saved = await this.store.load(repository, path);
      this.send();
    })();
    return this.loading;
  }

  async reconfigure(sourceChanged: boolean): Promise<void> {
    this.dotenv = this.createDotEnv();
    this.cachedLlm = null;
    await this.refreshAi();
    if (sourceChanged && this.starting) {
      // The cache belongs to one repository and path.
      this.loading = null;
      this.saved = null;
      this.pulled = false;
      this.importPlan = null;
      this.pullProblem = null;
      await this.load();
      await this.pull();
    } else this.send();
  }

  private async save(): Promise<void> {
    if (this.saved) await this.store.save(this.saved);
  }

  /** The base table, and the table with the pending operations. */
  private tables(): { base: CsvTable; table: CsvTable; errors: Map<string, string> } | null {
    if (!this.saved) return null;
    const base = parseCsv(this.saved.text);
    let table = base;
    const errors = new Map<string, string>();
    for (const operation of this.saved.operations) {
      try {
        table = applyOperations(table, [operation]);
      } catch (error) {
        errors.set(operation.id, (error as Error).message);
      }
    }
    return { base, table, errors };
  }

  // Lock

  private async locked(label: string, task: () => Promise<void>): Promise<void> {
    if (this.busy) {
      this.toast('warn', 'Un’altra operazione è in corso. Attendi che finisca.');
      return;
    }
    this.busy = label;
    this.send();
    try {
      await task();
    } catch (error) {
      this.fail(error);
    } finally {
      this.busy = null;
      this.send();
    }
  }

  // GitHub

  async pull(): Promise<void> {
    await this.load();
    await this.locked('Scarico da GitHub…', () => this.pullNow());
    await this.market();
  }

  private async pullNow(): Promise<void> {
    let remote: { sha: string; text: string };
    try {
      remote = await this.github().get();
      readHoldings(parseCsv(remote.text));
    } catch (error) {
      this.problemFrom(error);
      return;
    }
    const saved = this.saved;
    let operations: Operation[] = saved?.operations ?? [];
    let dropped = false;
    if (saved && operations.length > 0) {
      const tables = this.tables()!;
      if (tables.errors.size === 0 && serializeCsv(tables.table) === remote.text) operations = [];
      else if (remote.sha !== saved.sha) {
        if (saved.uncertainPush) {
          const keep = 'Mantieni le modifiche';
          const discard = 'Scarta le modifiche';
          const choice = await vscode.window.showWarningMessage(
            'L’ultimo invio a GitHub può essere riuscito. Cosa faccio delle modifiche locali?',
            { modal: true, detail: 'Il file remoto è cambiato. Se le mantieni e l’invio era riuscito, le transazioni contano due volte.' },
            keep, discard,
          );
          if (choice !== keep && choice !== discard) return;
          if (choice === discard) operations = [];
        }
        dropped = operations.some((operation) => operation.kind === 'import');
        operations = operations.filter((operation) => operation.kind === 'transaction');
      }
    }
    this.saved = {
      ...this.target(), sha: remote.sha, text: remote.text, pulledAt: new Date().toISOString(), operations, uncertainPush: false,
    };
    this.pulled = true;
    this.pullProblem = null;
    this.importPlan = null;
    await this.save();
    if (dropped) this.toast('warn', 'Il file è cambiato su GitHub: l’importazione è stata annullata. Importa di nuovo il CSV.');
  }

  async push(): Promise<void> {
    await this.load();
    await this.locked('Invio a GitHub…', () => this.pushNow());
  }

  private async pushNow(): Promise<void> {
    const saved = this.saved;
    if (!saved || saved.operations.length === 0) return this.toast('info', 'Non ci sono modifiche da inviare.');
    if (!saved.sha) return this.toast('warn', 'Scarica il file da GitHub prima di inviare.');
    const tables = this.tables()!;
    if (tables.errors.size > 0) return this.toast('error', 'Annulla le modifiche in errore prima di inviare.');
    const text = serializeCsv(tables.table);
    const changes = diffTables(tables.base, tables.table);
    const lines = changes.slice(0, 10).map((change) =>
      `${change.symbol}${change.isNew ? ' (nuovo)' : ''}: ${change.cells.map((cell) => `${cell.column} ${cell.before || '—'} → ${cell.after}`).join('; ')}`);
    if (changes.length > 10) lines.push(`Altre righe: ${changes.length - 10}.`);
    const confirm = 'Invia a GitHub';
    const choice = await vscode.window.showWarningMessage(
      `Inviare le modifiche a ${saved.repository}/${saved.path}?`, { modal: true, detail: lines.join('\n') }, confirm,
    );
    if (choice !== confirm) return;

    const github = this.github();
    let sha: string;
    // Saved before the PUT: if VS Code closes or the response is lost, the next pull asks before it applies the changes again.
    saved.uncertainPush = true;
    await this.save();
    try {
      sha = await github.put(text, saved.sha, COMMIT_MESSAGE);
    } catch (error) {
      if (!(error instanceof GitHubError) || (error.kind !== 'conflict' && error.kind !== 'network')) {
        saved.uncertainPush = false;
        await this.save();
        this.problemFrom(error);
        return;
      }
      // The response can be lost after a successful write: read the file one time.
      let remote: { sha: string; text: string };
      try {
        remote = await github.get();
      } catch {
        this.problemFrom(error);
        return;
      }
      if (remote.text !== text) {
        // A 409 or an unchanged sha proves that nothing was written. Otherwise the doubt stays.
        if (error.kind === 'conflict' || remote.sha === saved.sha) {
          saved.uncertainPush = false;
          await this.save();
        }
        this.problemFrom(remote.sha === saved.sha ? error : new GitHubError('conflict'));
        return;
      }
      sha = remote.sha;
    }
    this.saved = { ...saved, sha, text, pulledAt: new Date().toISOString(), operations: [], uncertainPush: false };
    this.pulled = true;
    this.pullProblem = null;
    this.importPlan = null;
    await this.save();
    this.toast('success', 'Modifiche inviate a GitHub.');
  }

  // Local files and changes

  async openLocal(): Promise<void> {
    await this.load();
    const file = await this.pickFile('Apri un CSV locale', { CSV: ['csv'] });
    if (!file) return;
    await this.locked('Apro il file…', async () => {
      const content = await this.readText(file);
      readHoldings(parseCsv(content));
      const pending = this.saved?.operations ?? [];
      const operations = pending.filter((operation) => operation.kind === 'transaction');
      if (operations.length < pending.length) this.toast('warn', 'L’importazione in sospeso è stata annullata. Importa di nuovo il CSV.');
      this.saved = { ...this.target(), sha: null, text: content, pulledAt: null, operations, uncertainPush: false };
      this.pulled = false;
      this.importPlan = null;
      await this.save();
      this.toast('success', `Aperto ${basename(file)}. L’invio a GitHub richiede prima uno scaricamento.`);
    });
    void this.market();
  }

  async selectEnv(): Promise<void> {
    const file = await this.pickFile('Seleziona il file .env');
    if (!file) return;
    // The configuration listener reloads the data.
    await this.config().update('envPath', file, vscode.ConfigurationTarget.Global);
  }

  private async pickFile(title: string, filters?: Record<string, string[]>): Promise<string | undefined> {
    const picked = await vscode.window.showOpenDialog({ title, canSelectMany: false, openLabel: 'Apri', ...(filters ? { filters } : {}) });
    return picked?.[0]?.fsPath;
  }

  private async readText(file: string): Promise<string> {
    if ((await stat(file)).size > MAX_FILE_BYTES) throw new Error('Il file è troppo grande (massimo 10 MB).');
    try {
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await readFile(file));
    } catch {
      throw new Error('Il file non è un testo UTF-8 leggibile.');
    }
  }

  private nextId(): string {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }

  private async addTransaction(input: { symbol: string; invested: number; quantity: number; staking: boolean; date: string }): Promise<void> {
    await this.load();
    let added = false;
    await this.locked('Salvo la transazione…', async () => {
      const tables = this.tables();
      if (!tables) throw new Error('Scarica il file da GitHub o apri un CSV locale prima di aggiungere transazioni.');
      const operation: Operation = { kind: 'transaction', id: this.nextId(), ...input };
      applyOperations(tables.table, [operation]);
      this.saved!.operations = [...this.saved!.operations, operation];
      await this.save();
      added = true;
    });
    if (added) {
      this.toast('success', `Transazione ${input.symbol} aggiunta alle modifiche da inviare.`);
      void this.market();
    }
  }

  private async undo(id: string): Promise<void> {
    await this.locked('Annullo la modifica…', async () => {
      if (!this.saved) return;
      this.saved.operations = this.saved.operations.filter((operation) => operation.id !== id);
      await this.save();
    });
    void this.market();
  }

  async importPick(): Promise<void> {
    await this.load();
    if (!this.saved) return this.toast('warn', 'Scarica il file da GitHub o apri un CSV locale prima di importare.');
    const file = await this.pickFile('Importa CSV Bitpanda', { CSV: ['csv'] });
    if (!file) return;
    await this.locked('Leggo il file Bitpanda…', async () => {
      const rows = parseBitpanda(await this.readText(file));
      const filtered = filterRows(rows);
      this.importPlan = {
        fileName: basename(file),
        changes: planImport(readHoldings(this.tables()!.table), aggregate(filtered)),
        warnings: importWarnings(rows),
      };
    });
  }

  private async importApply(symbols: string[]): Promise<void> {
    let applied = false;
    await this.locked('Applico l’importazione…', async () => {
      const plan = this.importPlan;
      const tables = this.tables();
      if (!plan || !tables) return;
      const rows = plan.changes.filter((change) => symbols.includes(change.symbol))
        .map((change) => ({ symbol: change.symbol, ...change.after, lastTrade: change.lastTrade }));
      if (rows.length === 0) throw new Error('Seleziona almeno un asset da importare.');
      const operation: Operation = { kind: 'import', id: this.nextId(), rows };
      applyOperations(tables.table, [operation]);
      this.saved!.operations = [...this.saved!.operations, operation];
      this.importPlan = null;
      await this.save();
      applied = true;
    });
    if (applied) {
      this.toast('success', 'Importazione aggiunta alle modifiche da inviare.');
      void this.market();
    }
  }

  // Market data

  async refresh(): Promise<void> {
    await this.load();
    this.ticker.clear();
    this.yahoo.clear();
    await this.market();
  }

  /** An error in one part does not stop the other parts. */
  private async market(): Promise<void> {
    let symbols: string[];
    try {
      const tables = this.tables();
      if (!tables) return;
      symbols = [...new Set(readHoldings(tables.table).map((holding) => holding.symbol))];
    } catch (error) {
      this.fail(error);
      return;
    }
    let failure: Problem | null = null;
    try {
      this.prices = await this.ticker.prices();
      this.pricesAt = new Date().toISOString();
    } catch (error) {
      this.log(`[prezzi] ${(error as Error).message}`);
      failure = { message: 'Prezzi Bitpanda non disponibili. Riprova.', action: 'refresh' };
    }
    this.marketProblem = failure;
    this.send();
    await Promise.all(symbols.map(async (symbol) => {
      try {
        this.bars.set(symbol, await this.yahoo.bars(symbol));
      } catch (error) {
        this.log(`[storico] ${symbol}: ${(error as Error).message}`);
      }
    }));
    this.send();
  }

  private params(): DcaParams {
    const config = this.config();
    return Object.fromEntries(Object.entries(DEFAULT_PARAMS).map(([key, fallback]) => {
      const value = config.get<number>(`dca.${key}`);
      return [key, typeof value === 'number' && Number.isFinite(value) ? value : fallback];
    })) as unknown as DcaParams;
  }

  private analysisOf(symbol: string, params: DcaParams) {
    const today = new Date();
    today.setUTCFullYear(today.getUTCFullYear() - 5);
    const from = today.toISOString().slice(0, 10);
    return analyze(symbol, (this.bars.get(symbol) ?? []).filter((bar) => bar.date >= from), params);
  }

  // State

  private dca(rows: readonly Row[]): DcaChoice {
    const stored = this.context.globalState.get<DcaChoice>('dca');
    const all = rows.map((row) => row.symbol);
    const kept = stored?.symbols.filter((symbol) => all.includes(symbol)) ?? [];
    const symbols = stored && (kept.length > 0 || stored.symbols.length === 0) ? kept : all.slice(0, 3);
    return { budget: stored?.budget ?? 500, symbols };
  }

  state(): AppState {
    let rows: Row[] = [];
    let changes: AppState['changes'] = [];
    let errors = new Map<string, string>();
    let fileProblem: Problem | null = null;
    try {
      const tables = this.tables();
      if (tables) {
        errors = tables.errors;
        rows = evaluate(readHoldings(tables.table), this.prices);
        changes = diffTables(tables.base, tables.table);
      }
    } catch (error) {
      fileProblem = { message: this.clean((error as Error).message), action: 'openLocal' };
    }
    const params = this.params();
    const signals = rows.map((row) => {
      const analysis = this.analysisOf(row.symbol, params);
      return {
        symbol: row.symbol,
        multiplier: analysis?.smartDca.multiplier ?? 1,
        signals: analysis?.smartDca.signals ?? ['Dati insufficienti: peso neutro'],
        hasData: analysis !== null,
        lastClose: this.bars.get(row.symbol)?.at(-1)?.close ?? null,
      };
    });
    const shares = new Map(rows.map((row) => [row.symbol, row.shares ?? 0]));
    const series = new Map(rows.flatMap((row) => {
      const bars = this.bars.get(row.symbol);
      return bars ? [[row.symbol, bars] as const] : [];
    }));
    const saved = this.saved;
    const source: Source = !saved ? 'none' : !saved.sha ? 'local' : this.pulled ? 'github' : 'cache';
    const dust = this.config().get<number>('dustPercent');
    return {
      source,
      ...this.target(),
      pulledAt: saved?.pulledAt ?? null,
      canPush: Boolean(saved?.sha && saved.operations.length > 0 && errors.size === 0 && !this.busy),
      busy: this.busy,
      problem: fileProblem ?? this.pullProblem ?? this.marketProblem,
      rows,
      totals: totals(rows),
      dustPercent: typeof dust === 'number' ? Math.min(20, Math.max(0, dust)) : 2,
      pricesAt: this.pricesAt,
      signals,
      history: portfolioHistory(series, shares),
      operations: (saved?.operations ?? []).map((operation) => ({
        id: operation.id,
        kind: operation.kind,
        label: operation.kind === 'import'
          ? `Importazione Bitpanda: ${operation.rows.map((row) => row.symbol).join(', ')}`
          : `${operation.staking ? 'Staking' : operation.quantity < 0 ? 'Vendita' : 'Acquisto'} ${operation.symbol}: ${operation.quantity} per ${operation.invested} €${operation.date ? ` (${operation.date})` : ''}`,
        error: errors.get(operation.id) ?? null,
      })),
      changes,
      importPlan: this.importPlan,
      dca: this.dca(rows),
      report: this.report,
      chat: this.chat,
      ai: this.ai,
    };
  }

  private send(): void {
    if (this.posts.size === 0) return;
    this.broadcast({ type: 'state', state: this.state() });
  }

  private broadcast(message: HostMessage): void {
    for (const post of this.posts) post(message);
  }

  private clean(text: string): string {
    return redact(text, this.secrets);
  }

  private log(line: string): void {
    this.output.appendLine(this.clean(line));
  }

  private toast(level: ToastLevel, message: string): void {
    const clean = this.clean(message);
    if (level === 'error' || level === 'warn') this.output.appendLine(`[${level}] ${clean}`);
    this.broadcast({ type: 'toast', level, message: clean });
    // A command can run with no open view.
    if (this.posts.size === 0) void vscode.window.showInformationMessage(clean);
  }

  private fail(error: unknown): void {
    this.toast('error', error instanceof Error ? error.message : String(error));
  }

  private problemFrom(error: unknown): void {
    const message = this.clean(error instanceof Error ? error.message : String(error));
    this.pullProblem = { message, action: error instanceof GitHubError ? error.action : 'openLocal' };
    this.log(`[github] ${message}`);
    this.toast('error', message);
    this.send();
  }

  // AI

  private aiConfig(): AiConfig {
    const stored = this.context.globalState.get<string>('ai.provider');
    const fallback = this.config().get<string>('defaultProvider') ?? '';
    const valid = (value: string): value is ProviderType => (PROVIDER_TYPES as string[]).includes(value);
    const provider = stored && valid(stored) ? stored : valid(fallback) ? fallback : PROVIDER_TYPES[0]!;
    const model = this.context.globalState.get<string>(`ai.model.${provider}`)
      || (provider === fallback ? this.config().get<string>('defaultModel') : '')
      || (PROVIDER_MODELS[provider][0] ?? '');
    return { provider, model };
  }

  private async credential(provider: ProviderType): Promise<string> {
    if (provider === 'claudecode') return '';
    const secret = await this.context.secrets.get(SECRET_PREFIX + provider);
    if (secret) {
      this.secrets.add(secret);
      return secret;
    }
    return this.envValue(envKeyFor(provider));
  }

  private async refreshAi(dynamic = false): Promise<void> {
    const config = this.aiConfig();
    const key = await this.credential(config.provider);
    if (dynamic && !this.models[config.provider]) {
      try {
        const fetched = await listProviderModels(config.provider, key);
        if (fetched.length > 0) this.models[config.provider] = fetched;
      } catch {
        // The static list stays.
      }
    }
    this.ai = {
      ...config,
      keySet: Boolean(key),
      models: this.models[config.provider] ?? PROVIDER_MODELS[config.provider],
      envKeyAvailable: Boolean(envKeyFor(config.provider) && this.envValue(envKeyFor(config.provider))),
    };
    this.send();
  }

  private async getLlm(): Promise<StreamingLlmClient> {
    const config = this.aiConfig();
    const key = await this.credential(config.provider);
    const signature = `${config.provider}|${config.model}|${key}`;
    if (this.cachedLlm?.signature === signature) return this.cachedLlm.client;
    const client: StreamingLlmClient = config.provider === 'opencode'
      ? new OpenCodeCliAgent({
        model: config.model, timeoutMs: LLM_TIMEOUT_MS, apiKey: key,
        cwd: this.folders()[0] ?? this.context.extensionUri.fsPath,
      })
      : config.provider === 'claudecode'
        ? new ClaudeCodeCliAgent({
          model: config.model, timeoutMs: LLM_TIMEOUT_MS,
          binary: this.config().get<string>('claudeCode.path')?.trim() || 'claude',
        })
        : new AiProvider(config, key, { timeoutMs: LLM_TIMEOUT_MS });
    this.cachedLlm = { signature, client };
    return client;
  }

  private async stream(target: 'report' | 'chat', system: string, user: string, onText: (text: string) => void): Promise<void> {
    const llm = await this.getLlm();
    let received = '';
    for await (const chunk of llm.streamChat(system, user)) {
      received += chunk;
      onText(received);
      this.broadcast({ type: 'chunk', target, text: chunk });
    }
    if (!received.trim()) throw new Error('Nessuna risposta ricevuta dal modello.');
  }

  private async runReport(): Promise<void> {
    if (this.report.running || this.chatRunning) return this.toast('warn', 'Attendi la risposta precedente.');
    const { rows, dca } = this.state();
    if (dca.symbols.length === 0) return this.toast('warn', 'Seleziona almeno un asset in «Prossimo acquisto».');
    this.report = { text: '', running: true, error: null };
    this.chat = [];
    this.send();
    try {
      const params = this.params();
      const assets: PromptAsset[] = [];
      for (const symbol of dca.symbols) {
        let analysis = this.analysisOf(symbol, params);
        if (analysis) {
          try {
            const volume = await coinVolume(symbol, this.envValue('COINGECKO_API_KEY') || undefined);
            analysis = { ...analysis, volumeTrend: volumeInfo(volume.current, volume.average, volume.source).trend };
          } catch (error) {
            this.log(`[coingecko] ${symbol}: ${(error as Error).message}. Uso il volume di Yahoo.`);
          }
        }
        assets.push({ symbol, analysis, holding: rows.find((row) => row.symbol === symbol) ?? null });
      }
      const knowledge = loadKnowledge({
        knowledgePath: this.config().get<string>('knowledgePath')?.trim() ?? '', workspaceFolders: this.folders(),
      });
      const prompt = reportPrompt({ knowledge, budget: dca.budget, assets });
      await this.stream('report', prompt.system, prompt.user, (text) => { this.report.text = text; });
      this.report = { ...this.report, running: false };
    } catch (error) {
      const message = this.clean((error as Error).message);
      this.log(`[ai] ${message}`);
      this.report = { ...this.report, running: false, error: message };
    }
    this.send();
  }

  private async ask(question: string): Promise<void> {
    if (!question) return;
    if (!this.report.text) return this.toast('warn', 'Genera prima il report.');
    if (this.report.running || this.chatRunning) return this.toast('warn', 'Attendi la risposta precedente.');
    this.chatRunning = true;
    const history = [...this.chat];
    const answer: ChatMessage = { role: 'assistant', content: '' };
    this.chat = [...history, { role: 'user', content: question }, answer];
    this.send();
    try {
      await this.stream('chat', 'Sei un Crypto Asset Allocator.', followUpPrompt(this.report.text, history, question),
        (text) => { answer.content = text; });
    } catch (error) {
      const message = this.clean((error as Error).message);
      this.log(`[ai] ${message}`);
      answer.content = `Errore: ${message}`;
    } finally {
      this.chatRunning = false;
      this.send();
    }
  }
}

