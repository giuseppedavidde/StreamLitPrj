import { existsSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import * as vscode from 'vscode';
import { ClaudeCodeCliAgent } from './ai/claudecode';
import type { StreamingLlmClient } from './ai/client';
import { OpenCodeCliAgent } from './ai/opencode';
import { AiProvider, envKeyFor, listProviderModels } from './ai/provider';
import { BrokerService } from './brokerService';
import type { BrokerSnapshot } from './brokers/types';
import type { CsvTable } from './core/csv';
import { planCsvUpdate, type CsvUpdate } from './core/csvUpdate';
import { buildHistory } from './core/history';
import { allocate, evaluateLive, remainingParts, yahooSymbol } from './core/live';
import { evaluateOptions, optionQuoteSymbol, today } from './core/options';
import {
  applyTransaction,
  csvParts,
  evaluatePortfolio,
  portfolioSymbols,
  symbolColumn,
  validateTransaction,
  type TransactionInput,
} from './core/portfolio';
import { analysisCsv, optionsCsv } from './core/summary';
import { backupPortfolio, findPortfolio, readPortfolio, savePortfolio } from './csvFile';
import { DotEnv } from './env';
import { YahooClient } from './market/yahoo';
import {
  PROVIDER_MODELS,
  PROVIDER_TYPES,
  type AiConfig,
  type AiConfigState,
  type ChatMessage,
  type HostMessage,
  type PortfolioState,
  type ProviderType,
  type StockRequest,
  type WebviewMessage,
} from './types';

const LLM_TIMEOUT_MS = 300_000;
const ISIN = /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/;

export class PortfolioService {
  private post: ((message: HostMessage) => void) | null = null;
  private readonly dotenv: DotEnv;
  private state: PortfolioState = emptyState(null);
  private sequence = 0;
  private cachedLlm: { signature: string; client: StreamingLlmClient } | null = null;
  private readonly dynamicModels: Partial<Record<ProviderType, string[]>> = {};
  private readonly dynamicModelsAt: Partial<Record<ProviderType, number>> = {};
  private chatMessages: ChatMessage[] = [];
  private chatBusy = false;
  private pendingCsv: { path: string; source: string; signature: string; update: CsvUpdate } | null = null;
  readonly brokers: BrokerService;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly output: vscode.OutputChannel,
    private readonly yahoo: YahooClient = new YahooClient(),
  ) {
    const roots = (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.fsPath);
    roots.push(context.extensionUri.fsPath);
    this.dotenv = new DotEnv(roots);
    this.brokers = new BrokerService(context, output, {
      send: (message) => this.send(message),
      toast: (level, message) => this.toast(level, message),
      reload: async (reset) => {
        if (reset) this.state = { ...this.state, analysis: null };
        await this.reload(false);
      },
    });
  }

  attach(post: (message: HostMessage) => void): void {
    this.post = post;
  }

  detach(): void {
    this.post = null;
  }

  dispose(): void {
    this.post = null;
    this.cachedLlm = null;
  }

  async handleMessage(message: WebviewMessage): Promise<void> {
    try {
      switch (message.type) {
        case 'ready':
          this.pendingCsv = null;
          this.send({
            type: 'init',
            version: String(this.context.extension.packageJSON.version ?? '0.1.0'),
            ai: await this.aiConfigState(),
            chat: this.chatMessages,
          });
          await this.reload(false);
          // Not awaited: the panel waits for this handler before it navigates.
          void this.brokers.startup();
          break;
        case 'refreshAll':
          this.dynamicModelsAt[this.aiConfig().provider] = 0;
          await this.reload(true);
          void this.brokers.syncBrokers(true);
          await this.sendAiConfig(true);
          break;
        case 'openCsv':
          await this.openCsv();
          break;
        case 'transaction':
          await this.transaction(message.input);
          break;
        case 'loadStock':
          await this.loadStock(message.request);
          break;
        case 'setAiConfig':
          await this.context.globalState.update('ai.provider', message.provider);
          await this.context.globalState.update(`ai.model.${message.provider}`, message.model);
          this.cachedLlm = null;
          await this.sendAiConfig(true);
          this.toast('success', `AI configurata: ${message.provider} / ${message.model}`);
          break;
        case 'setApiKey':
          await this.context.secrets.store(`portfolioReader.apiKey.${message.provider}`, message.apiKey.trim());
          this.cachedLlm = null;
          await this.sendAiConfig(true);
          this.toast('success', `API key salvata per ${message.provider} (SecretStorage).`);
          break;
        case 'clearApiKey':
          await this.context.secrets.delete(`portfolioReader.apiKey.${message.provider}`);
          this.cachedLlm = null;
          await this.sendAiConfig();
          this.toast('info', `API key rimossa per ${message.provider}.`);
          break;
        case 'chatSend':
          await this.chat(message.requestId, message.text);
          break;
        case 'chatClear':
          this.chatMessages = [];
          this.send({ type: 'chatHistory', messages: [] });
          break;
        case 'csvUpdatePreview':
          await this.previewCsvUpdate();
          break;
        case 'csvUpdateConfirm':
          await this.confirmCsvUpdate();
          break;
        case 'csvUpdateCancel':
          this.cancelCsvUpdate();
          break;
        default:
          await this.brokers.handleMessage(message);
          break;
      }
    } catch (error) {
      this.toast('error', (error as Error).message);
    }
  }

  // Portfolio

  async reload(clearCache: boolean): Promise<void> {
    const sequence = ++this.sequence;
    if (clearCache) this.yahoo.clear();
    const live = this.brokers.view() === 'live';
    // Loaded in both views: the broker page shows values and differences also with the CSV view.
    const snapshots = await this.brokers.liveData();
    if (sequence !== this.sequence) return;
    const configured = this.config().get<string>('csvPath')?.trim() ?? '';
    const folders = (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.fsPath);
    const path = findPortfolio(configured, folders);
    if (!path && !(live && snapshots.length > 0)) {
      this.brokers.setMarket(null);
      this.publish(emptyState(null));
      await this.brokers.publish();
      return;
    }
    let next: PortfolioState = emptyState(path);
    try {
      const table: CsvTable = path ? readPortfolio(path) : { columns: ['Symbol', 'Category'], rows: [], eol: '\n', bom: false };
      const index = symbolColumn(table);
      next = {
        ...next,
        columns: path ? table.columns : [],
        rows: table.rows,
        tickers: [...new Set(table.rows.map((row) => row[index] ?? '').filter((symbol) => symbol.trim()))].sort(),
        loading: true,
        analysis: this.state.filePath === path ? this.state.analysis : null,
      };
      this.publish(next);
      const market = await this.evaluate(table, snapshots);
      if (sequence !== this.sequence) return;
      const rows = live
        ? evaluateLive(
          remainingParts(market.parts, allocate(market, this.brokers.assignments()), snapshots),
          snapshots, market.aliases, market.tickers,
          market.quotes, market.rates,
        )
        : evaluatePortfolio(table, market.quotes, market.rates);
      const options = live ? evaluateOptions(snapshots, market.quotes, market.rates, today()) : [];
      this.brokers.setMarket(market);
      this.publish({
        ...next,
        loading: false,
        analysis: { rows, options, usdRateMissing: !('USD' in market.rates), updatedAt: new Date().toISOString() },
      });
    } catch (error) {
      if (sequence !== this.sequence) return;
      const message = (error as Error).message;
      this.output.appendLine(`[csv] ${message}`);
      this.brokers.setMarket(null);
      this.publish({ ...next, error: message, loading: false, analysis: null });
    }
    await this.brokers.publish();
  }

  /** Quotes, rates and ISIN tickers for the CSV symbols and the broker positions. */
  private async evaluate(table: CsvTable, snapshots: BrokerSnapshot[]) {
    for (const name of ['Symbol', 'Category']) {
      if (!table.columns.includes(name)) throw new Error(`Colonna '${name}' mancante nel portafoglio.`);
    }
    const positions = snapshots.flatMap((snapshot) => snapshot.positions);
    const isins = new Set([...positions.flatMap((position) => [position.isin, position.symbol]), ...portfolioSymbols(table)]
      .filter((value): value is string => value !== null && ISIN.test(value)));
    const tickers = new Map<string, string>();
    await Promise.all([...isins].map(async (isin) => {
      const ticker = await this.yahoo.ticker(isin);
      if (ticker) tickers.set(isin, ticker);
    }));
    const aliases = this.config().get<Record<string, string>>('instrumentAliases') ?? {};
    // An alias gives the ticker when Yahoo does not know the ISIN: the broker position keeps a price.
    for (const [symbol, isin] of Object.entries(aliases)) {
      if (ISIN.test(isin) && !ISIN.test(symbol) && !tickers.has(isin)) tickers.set(isin, symbol);
    }
    const { quotes, rates } = await this.yahoo.market(
      [...portfolioSymbols(table), ...positions.flatMap((position) => {
        const symbol = position.option ? optionQuoteSymbol(position, today()) : yahooSymbol(position, tickers);
        return symbol ? [symbol] : [];
      })],
      (line) => this.output.appendLine(line),
      positions.flatMap((position) => [position.currency, ...(position.price ? [position.price.currency] : [])]),
    );
    return { parts: csvParts(table), snapshots, aliases, tickers, quotes, rates };
  }

  private async openCsv(): Promise<void> {
    const picked = await vscode.window.showOpenDialog({ canSelectMany: false, filters: { CSV: ['csv'] } });
    const file = picked?.[0];
    if (!file) return;
    await this.config().update('csvPath', file.fsPath, vscode.ConfigurationTarget.Global);
    await this.reload(false);
  }

  private async transaction(input: TransactionInput): Promise<void> {
    const invalid = validateTransaction(input);
    if (invalid) {
      this.send({ type: 'transactionResult', ok: false, message: invalid });
      return;
    }
    try {
      // No `await` between read and save: a change from the Streamlit app must not get lost.
      const configured = this.config().get<string>('csvPath')?.trim() ?? '';
      const folders = (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.fsPath);
      const path = findPortfolio(configured, folders);
      if (!path) throw new Error('Nessun file CSV.');
      savePortfolio(path, applyTransaction(readPortfolio(path), input));
    } catch (error) {
      this.send({ type: 'transactionResult', ok: false, message: (error as Error).message });
      return;
    }
    this.send({ type: 'transactionResult', ok: true, message: `Aggiornato ${input.symbol} (${input.currency})` });
    await this.reload(false);
  }

  // Update of the global CSV from the live portfolio

  private csvPath(): string | null {
    const configured = this.config().get<string>('csvPath')?.trim() ?? '';
    return findPortfolio(configured, (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.fsPath));
  }

  private cancelCsvUpdate(): void {
    this.pendingCsv = null;
    this.send({ type: 'csvUpdate', preview: null });
  }

  /** Writes nothing. */
  private async previewCsvUpdate(): Promise<void> {
    this.cancelCsvUpdate();
    if (this.brokers.busy()) throw new Error('Sincronizzazione in corso: riprova quando è finita.');
    const path = this.csvPath();
    if (!path) throw new Error('Nessun file CSV.');
    const snapshots = await this.brokers.liveData();
    if (snapshots.length === 0) throw new Error('Nessun broker con dati: il CSV resta com\'è.');
    const signature = this.brokers.signature();
    const assignments = this.brokers.assignments();
    const source = readFileSync(path, 'utf8');
    const table = readPortfolio(path);
    const market = await this.evaluate(table, snapshots);
    const update = planCsvUpdate(table, market, assignments);
    const location = await this.brokers.csvLocation(path);
    const cost = (item: CsvTable): number | null => evaluatePortfolio(item, market.quotes, market.rates)
      .reduce<number | null>((sum, row) => (sum === null || row.invested === null ? null : sum + row.invested), 0);
    this.pendingCsv = { path, source, signature, update };
    const { changes, kept, excluded } = update;
    this.send({
      type: 'csvUpdate',
      preview: { path, location, changes, kept, excluded, costBefore: cost(table), costAfter: cost(update.table) },
    });
  }

  private async confirmCsvUpdate(): Promise<void> {
    const pending = this.pendingCsv;
    if (!pending || pending.update.changes.length === 0) return;
    const { path, update } = pending;
    const count = update.changes.length;
    const answer = await vscode.window.showWarningMessage(
      `Aggiornare ${count === 1 ? '1 riga' : `${count} righe`} di ${basename(path)}?`,
      { modal: true, detail: 'Prima salvo una copia del file attuale in una cartella backup con data e ora.' }, 'Scrivi',
    );
    if (answer !== 'Scrivi' || this.pendingCsv !== pending) return;
    // No `await` between this check and the save: a change from another program must not get lost.
    if (this.csvPath() !== path || readFileSync(path, 'utf8') !== pending.source || this.brokers.signature() !== pending.signature) {
      this.cancelCsvUpdate();
      throw new Error('Il CSV o i dati dei broker sono cambiati dopo l\'anteprima: prepara di nuovo l\'aggiornamento.');
    }
    const backup = backupPortfolio(path, new Date());
    savePortfolio(path, update.table);
    this.cancelCsvUpdate();
    await this.brokers.setAssignments(update.assignments);
    this.toast('success', `CSV aggiornato. Copia del file precedente: ${backup}`);
    await this.reload(false);
  }

  // Stock

  private async loadStock(request: StockRequest): Promise<void> {
    try {
      const symbol = String(request.symbol ?? '').trim().toUpperCase();
      const { start, maPeriod } = request;
      let { end } = request;
      const isDate = (value: string): boolean =>
        /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
      if (!symbol) throw new Error('Inserisci un ticker.');
      if (!isDate(start) || !isDate(end)) throw new Error('Data non valida.');
      if (start > end) throw new Error('La data iniziale deve precedere la data finale.');
      if (!Number.isInteger(maPeriod) || maPeriod < 1) throw new Error('Periodo della media mobile non valido.');
      const { bars, currency } = await this.yahoo.history(symbol, start, end);
      const last = bars[bars.length - 1];
      if (!last) throw new Error('Nessun dato valido trovato.');
      const today = new Date().toLocaleDateString('sv-SE');
      const adjustedEnd = end >= today && last.date < end;
      if (adjustedEnd) end = last.date;
      this.send({
        type: 'stockResult',
        result: { symbol, start, end, maPeriod, currency, adjustedEnd, rows: buildHistory(bars, start, end, maPeriod) },
      });
    } catch (error) {
      this.send({ type: 'stockError', message: (error as Error).message });
    }
  }

  // AI

  private config(): vscode.WorkspaceConfiguration {
    return vscode.workspace.getConfiguration('portfolioReader');
  }

  private provider(): ProviderType {
    const configured = this.context.globalState.get<string>('ai.provider');
    if (configured && (PROVIDER_TYPES as string[]).includes(configured)) return configured as ProviderType;
    const fallback = this.config().get<string>('defaultProvider');
    return fallback && (PROVIDER_TYPES as string[]).includes(fallback)
      ? (fallback as ProviderType)
      : PROVIDER_TYPES[0]!;
  }

  private modelFor(provider: ProviderType): string {
    const stored = this.context.globalState.get<string>(`ai.model.${provider}`);
    if (stored) return stored;
    const defaultProvider = this.config().get<string>('defaultProvider') ?? 'opencode';
    const defaultModel = this.config().get<string>('defaultModel');
    if (provider === defaultProvider && defaultModel) return defaultModel;
    return PROVIDER_MODELS[provider][0] ?? '';
  }

  private aiConfig(): AiConfig {
    const provider = this.provider();
    return { provider, model: this.modelFor(provider) };
  }

  private envValue(name: string): string {
    return this.dotenv.get(name) ?? process.env[name] ?? '';
  }

  private async credential(provider: ProviderType): Promise<string> {
    if (provider === 'claudecode') return '';
    const secret = await this.context.secrets.get(`portfolioReader.apiKey.${provider}`);
    if (secret) return secret;
    return this.envValue(envKeyFor(provider));
  }

  private createClient(config: AiConfig, key: string): StreamingLlmClient {
    if (config.provider === 'opencode') {
      return new OpenCodeCliAgent({
        model: config.model,
        timeoutMs: LLM_TIMEOUT_MS,
        apiKey: key,
        cwd: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? this.context.extensionUri.fsPath,
      });
    }
    if (config.provider === 'claudecode') {
      return new ClaudeCodeCliAgent({
        model: config.model,
        timeoutMs: LLM_TIMEOUT_MS,
        binary: this.config().get<string>('claudeCode.path')?.trim() || 'claude',
      });
    }
    return new AiProvider(config, key, { timeoutMs: LLM_TIMEOUT_MS });
  }

  private async aiConfigState(dynamic = false): Promise<AiConfigState> {
    const config = this.aiConfig();
    const key = await this.credential(config.provider);
    let models = PROVIDER_MODELS[config.provider];
    const cacheAge = Date.now() - (this.dynamicModelsAt[config.provider] ?? 0);
    if (dynamic && cacheAge > 300_000) {
      try {
        const fetched = await listProviderModels(config.provider, key);
        if (fetched.length > 0) {
          this.dynamicModels[config.provider] = fetched;
          this.dynamicModelsAt[config.provider] = Date.now();
        }
      } catch {
        // keep static list
      }
    }
    const cachedModels = this.dynamicModels[config.provider];
    if (cachedModels && cachedModels.length > 0) models = cachedModels;
    return {
      ...config,
      keySet: Boolean(key),
      models,
      envKeyAvailable: Boolean(this.envValue(envKeyFor(config.provider))),
    };
  }

  private async getLlm(): Promise<StreamingLlmClient> {
    const config = this.aiConfig();
    const key = await this.credential(config.provider);
    const signature = `${config.provider}|${config.model}|${key}`;
    if (this.cachedLlm?.signature === signature) return this.cachedLlm.client;
    const client = this.createClient(config, key);
    this.cachedLlm = { signature, client };
    return client;
  }

  private async sendAiConfig(dynamic = false): Promise<void> {
    this.send({ type: 'aiConfig', config: await this.aiConfigState(dynamic) });
  }

  /** Same context as the Streamlit app: the analysis table, else the raw CSV. */
  private systemPrompt(): string {
    let system = 'Sei un consulente finanziario esperto.';
    let data = '';
    const { analysis, filePath } = this.state;
    if (analysis) {
      data = analysisCsv(analysis.rows);
      if (analysis.options.length > 0) {
        data += `\nOpzioni (contratti negativi = venduti, valore negativo = costo per richiuderli):\n${optionsCsv(analysis.options)}`;
      }
      system += '\n\nAnalizza la seguente tabella riassuntiva del portafoglio (DCA and Gain Analysis):\n';
    } else if (filePath && existsSync(filePath)) {
      data = readFileSync(filePath, 'utf8');
      system += '\n\nHai accesso ai dati grezzi del portafoglio (CSV):\n';
    }
    if (!data) return `${system} Non hai accesso ai dati del portafoglio al momento. Rispondi genericamente.`;
    return `${system}\n${data}\n\nRispondi alle domande dell'utente basandoti su questi dati.\nSii preciso e conciso. Rispondi in italiano.`;
  }

  private async chat(requestId: string, text: string): Promise<void> {
    if (!text.trim()) return;
    if (this.chatBusy) {
      this.send({ type: 'chatError', requestId, message: 'Attendi la risposta precedente.' });
      return;
    }
    this.chatBusy = true;
    this.chatMessages.push({ role: 'user', content: text });
    try {
      const llm = await this.getLlm();
      let accumulator = '';
      for await (const chunk of llm.streamChat(this.systemPrompt(), text)) {
        accumulator += chunk;
        this.send({ type: 'chatChunk', requestId, text: chunk });
      }
      if (!accumulator.trim()) throw new Error('Nessuna risposta ricevuta dal modello.');
      this.chatMessages.push({ role: 'assistant', content: accumulator });
      this.send({ type: 'chatDone', requestId, text: accumulator });
    } catch (error) {
      const message = (error as Error).message;
      this.chatMessages.push({ role: 'assistant', content: `Errore: ${message}` });
      this.send({ type: 'chatError', requestId, message });
    } finally {
      this.chatBusy = false;
    }
  }

  // Messages

  private publish(state: PortfolioState): void {
    this.state = state;
    this.send({ type: 'portfolio', state });
  }

  private send(message: HostMessage): void {
    this.post?.(message);
  }

  private toast(level: 'info' | 'warn' | 'error' | 'success', message: string): void {
    this.send({ type: 'toast', level, message });
    if (level === 'error') this.output.appendLine(`[error] ${message}`);
  }
}

function emptyState(filePath: string | null): PortfolioState {
  return { filePath, error: null, columns: [], rows: [], tickers: [], loading: false, analysis: null };
}
