import { existsSync, readFileSync } from 'node:fs';
import * as vscode from 'vscode';
import { ClaudeCodeCliAgent } from './ai/claudecode';
import type { StreamingLlmClient } from './ai/client';
import { OpenCodeCliAgent } from './ai/opencode';
import { AiProvider, envKeyFor, listProviderModels } from './ai/provider';
import { buildHistory } from './core/history';
import {
  applyTransaction,
  evaluatePortfolio,
  portfolioSymbols,
  symbolColumn,
  validateTransaction,
  type TransactionInput,
} from './core/portfolio';
import { analysisCsv } from './core/summary';
import { findPortfolio, readPortfolio, savePortfolio } from './csvFile';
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

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly output: vscode.OutputChannel,
    private readonly yahoo: YahooClient = new YahooClient(),
  ) {
    const roots = (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.fsPath);
    roots.push(context.extensionUri.fsPath);
    this.dotenv = new DotEnv(roots);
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
          this.send({
            type: 'init',
            version: String(this.context.extension.packageJSON.version ?? '0.1.0'),
            ai: await this.aiConfigState(),
            chat: this.chatMessages,
          });
          await this.reload(false);
          break;
        case 'refreshAll':
          this.dynamicModelsAt[this.aiConfig().provider] = 0;
          await this.reload(true);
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
      }
    } catch (error) {
      this.toast('error', (error as Error).message);
    }
  }

  // Portfolio

  async reload(clearCache: boolean): Promise<void> {
    const sequence = ++this.sequence;
    if (clearCache) this.yahoo.clear();
    const configured = this.config().get<string>('csvPath')?.trim() ?? '';
    const folders = (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.fsPath);
    const path = findPortfolio(configured, folders);
    if (!path) {
      this.publish(emptyState(null));
      return;
    }
    let next: PortfolioState = emptyState(path);
    try {
      const table = readPortfolio(path);
      const index = symbolColumn(table);
      next = {
        ...next,
        columns: table.columns,
        rows: table.rows,
        tickers: [...new Set(table.rows.map((row) => row[index] ?? '').filter((symbol) => symbol.trim()))].sort(),
        loading: true,
        analysis: this.state.filePath === path ? this.state.analysis : null,
      };
      this.publish(next);
      const { quotes, rates } = await this.yahoo.market(portfolioSymbols(table), (line) => this.output.appendLine(line));
      if (sequence !== this.sequence) return;
      this.publish({
        ...next,
        loading: false,
        analysis: {
          rows: evaluatePortfolio(table, quotes, rates),
          usdRateMissing: !('USD' in rates),
          updatedAt: new Date().toISOString(),
        },
      });
    } catch (error) {
      if (sequence !== this.sequence) return;
      const message = (error as Error).message;
      this.output.appendLine(`[csv] ${message}`);
      this.publish({ ...next, error: message, loading: false, analysis: null });
    }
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
