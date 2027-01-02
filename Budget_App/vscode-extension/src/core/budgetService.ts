import {
  BUDGET_COLUMNS,
  CAPEX_COLUMNS,
  EXPENSE_COLUMNS,
  INCOME_COLUMNS,
  MONTHS_EN,
  PROVIDER_MODELS,
  type AiConfig,
  type AiConfigState,
  type ChatMessage,
  type ClassifyMode,
  type CloudConfig,
  type HostMessage,
  type ImportResultPayload,
  type ImportReviewRow,
  type MonthlyRow,
  type PortfolioAiState,
  type ProviderType,
  type WebviewMessage,
} from '../types';
import type { BudgetDb } from '../db';
import { envKeyFor } from '../ai/provider';
import type { StreamingLlmClient } from '../ai/client';
import { CloudManager } from '../cloud';
import {
  aggregatedFromReview,
  applyReviewEdits,
  buildTransactionRecords,
  combineImportResults,
  mergeAggregatedIntoMonthly,
  processBankFile,
  reviewReport,
} from '../importer/bankImporter';
import { toCsv } from '../importer/csv';
import { sortDescending } from '../metrics';
import { base64ToBytes } from '../util/bytes';
import type { Platform } from './platform';
import { isOld, parsePortfolioSummary, portfolioPrompt, type PortfolioSummary } from './portfolioContext';

const TARGET_CATEGORIES: string[] = [
  ...INCOME_COLUMNS,
  ...EXPENSE_COLUMNS,
  ...CAPEX_COLUMNS,
];

interface CachedLlm {
  signature: string;
  client: StreamingLlmClient;
}

export class BudgetService {
  private db: BudgetDb | null = null;
  private post: ((message: HostMessage) => void) | null = null;
  private chatMessages: ChatMessage[] = [];
  private importResult: ImportResultPayload | null = null;
  private cachedLlm: CachedLlm | null = null;
  private importing = false;
  private chatBusy = false;
  private dynamicModels: Partial<Record<ProviderType, string[]>> = {};
  private dynamicModelsAt: Partial<Record<ProviderType, number>> = {};
  private cloudSeedTried = false;

  constructor(protected readonly platform: Platform) {}

  attach(post: (message: HostMessage) => void): void {
    this.post = post;
  }

  detach(): void {
    this.post = null;
  }

  dispose(): void {
    this.db?.close();
    this.db = null;
  }

  private send(message: HostMessage): void {
    if (this.post) this.post(message);
  }

  private toast(level: 'info' | 'warn' | 'error' | 'success', message: string): void {
    this.send({ type: 'toast', level, message });
    if (level === 'error') this.platform.log(`[error] ${message}`);
  }

  private async ensureDb(): Promise<BudgetDb> {
    if (this.db) return this.db;
    const db = await this.platform.openDb();
    this.db = db;
    if (db.getDbInfo().rowCount === 0) {
      for (const seed of await this.platform.localCsvSeeds(db.dbPath)) {
        const migrated = db.migrateFromCsvText(seed.content);
        if (migrated > 0) {
          this.platform.log(`[db] migrati ${migrated} mesi da ${seed.label}`);
          break;
        }
      }
    }
    return db;
  }

  private provider(): ProviderType {
    const providers = this.platform.ai.providers;
    const configured = this.platform.getState<string>('ai.provider');
    if (configured && (providers as string[]).includes(configured)) {
      return configured as ProviderType;
    }
    const fallback = this.platform.getConfig<string>('defaultProvider');
    return fallback && (providers as string[]).includes(fallback)
      ? (fallback as ProviderType)
      : (providers[0] as ProviderType);
  }

  private modelFor(provider: ProviderType): string {
    const stored = this.platform.getState<string>(`ai.model.${provider}`);
    if (stored) return stored;
    const defaultProvider = this.platform.getConfig<string>('defaultProvider') ?? 'opencode';
    const defaultModel = this.platform.getConfig<string>('defaultModel');
    if (provider === defaultProvider && defaultModel) return defaultModel;
    return PROVIDER_MODELS[provider][0] ?? '';
  }

  private aiConfig(): AiConfig {
    const provider = this.provider();
    return { provider, model: this.modelFor(provider) };
  }

  private async apiKey(provider: ProviderType): Promise<string> {
    return this.platform.ai.credential(provider);
  }

  private async githubToken(): Promise<string> {
    const secret = await this.platform.getSecret('budgetApp.githubToken');
    if (secret) return secret;
    return this.platform.envValue('GITHUB_TOKEN') ?? '';
  }

  private cloudConfig(): CloudConfig {
    const cfg = this.platform;
    return {
      enabled: cfg.getConfig<boolean>('cloud.enabled') ?? false,
      repo: cfg.getConfig<string>('cloud.repo') ?? '',
      branch: cfg.getConfig<string>('cloud.branch') ?? 'main',
      path: cfg.getConfig<string>('cloud.path') ?? 'budget.db',
      csvPath: cfg.getConfig<string>('cloud.csvPath') ?? 'budget_database.csv',
      tokenSet: false,
    };
  }

  private async cloudConfigState(): Promise<CloudConfig> {
    return { ...this.cloudConfig(), tokenSet: Boolean(await this.githubToken()) };
  }

  private async aiConfigState(dynamic = false): Promise<AiConfigState> {
    const config = this.aiConfig();
    const key = await this.apiKey(config.provider);
    let models = PROVIDER_MODELS[config.provider];
    const cacheAge = Date.now() - (this.dynamicModelsAt[config.provider] ?? 0);
    if (dynamic && cacheAge > 300_000) {
      try {
        const fetched = await this.platform.ai.listModels(config.provider, key);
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
      envKeyAvailable: Boolean(this.platform.envValue(envKeyFor(config.provider))),
    };
  }

  private invalidateLlm(): void {
    this.cachedLlm = null;
  }

  private async getLlm(required: boolean): Promise<StreamingLlmClient | null> {
    const config = this.aiConfig();
    const key = await this.apiKey(config.provider);
    const signature = `${config.provider}|${config.model}|${key}`;
    if (this.cachedLlm?.signature === signature) return this.cachedLlm.client;

    try {
      const client = await this.platform.ai.createClient(config, key);
      this.cachedLlm = { signature, client };
      return client;
    } catch (error) {
      if (!required) return null;
      throw error;
    }
  }

  async handleMessage(message: WebviewMessage): Promise<void> {
    try {
      switch (message.type) {
        case 'ready':
          await this.sendInitial();
          break;
        case 'refreshAll':
          this.dynamicModelsAt[this.aiConfig().provider] = 0;
          await this.sendDatabase();
          await this.sendAiConfig(true);
          await this.sendCloudState();
          break;
        case 'loadTransactions':
          await this.sendTransactions(message.monthRef);
          break;
        case 'saveMonthly': {
          const db = await this.ensureDb();
          db.saveData(message.rows, message.deleted);
          await this.sendDatabase();
          this.toast('success', 'Dati salvati con successo!');
          break;
        }
        case 'saveTargets': {
          const db = await this.ensureDb();
          db.saveBudgetTargets(message.targets);
          await this.sendDatabase();
          this.toast('success', 'Target salvati!');
          break;
        }
        case 'loadMerchants':
          await this.sendMerchantMap();
          break;
        case 'setMerchantManual':
        case 'addMerchantManual': {
          const db = await this.ensureDb();
          db.setMerchantManual(message.merchant, message.category);
          await this.sendMerchantMap();
          this.toast('success', `Mappatura manuale salvata: ${message.merchant} → ${message.category}`);
          break;
        }
        case 'deleteMerchant': {
          const db = await this.ensureDb();
          const deleted = db.deleteMerchant(message.merchant);
          await this.sendMerchantMap();
          this.toast(deleted ? 'success' : 'warn', deleted ? 'Voce eliminata.' : 'Voce non trovata.');
          break;
        }
        case 'importSeed': {
          const db = await this.ensureDb();
          const count = db.seedMerchants(await this.platform.loadMerchantSeed());
          await this.sendMerchantMap();
          this.toast(
            count > 0 ? 'success' : 'info',
            count > 0 ? `Seed importato: ${count} voci.` : 'Seed già importato o file assente.',
          );
          break;
        }
        case 'exportCsv':
          await this.exportCsv();
          break;
        case 'exportMerchants':
          await this.exportMerchants();
          break;
        case 'chooseImportFile':
          await this.chooseImportFile(message.classifyMode);
          break;
        case 'importStatement':
          await this.importBuffer(
            message.fileName,
            base64ToBytes(message.dataBase64),
            message.classifyMode,
          );
          break;
        case 'applyImportEdits':
          await this.applyImport(message.rows);
          break;
        case 'saveImport':
          await this.saveImport(message.rows);
          break;
        case 'cancelImport':
          this.importResult = null;
          break;
        case 'setAiConfig': {
          await this.platform.updateState('ai.provider', message.provider);
          await this.platform.updateState(`ai.model.${message.provider}`, message.model);
          this.invalidateLlm();
          await this.sendAiConfig(true);
          this.toast('success', `AI configurata: ${message.provider} / ${message.model}`);
          break;
        }
        case 'setApiKey': {
          await this.platform.storeSecret(`budgetApp.apiKey.${message.provider}`, message.apiKey.trim());
          this.invalidateLlm();
          await this.sendAiConfig(true);
          this.toast('success', `API key salvata per ${message.provider} (${this.platform.secretStoreLabel}).`);
          break;
        }
        case 'clearApiKey': {
          await this.platform.deleteSecret(`budgetApp.apiKey.${message.provider}`);
          this.invalidateLlm();
          await this.sendAiConfig();
          this.toast('info', `API key rimossa per ${message.provider}.`);
          break;
        }
        case 'chatSend':
          await this.chat(message.requestId, message.text);
          break;
        case 'chatClear':
          this.chatMessages = [];
          this.send({ type: 'chatHistory', messages: [] });
          break;
        case 'setPortfolioEnabled':
          await this.platform.updateConfig('portfolio.enabled', message.enabled === true);
          this.send({ type: 'portfolioState', state: (await this.readPortfolio(true)).state });
          break;
        case 'setCloudEnabled': {
          await this.platform.updateConfig('cloud.enabled', message.enabled);
          await this.sendCloudState();
          break;
        }
        case 'setCloudConfig': {
          await this.platform.updateConfig('cloud.repo', message.repo);
          await this.platform.updateConfig('cloud.branch', message.branch);
          await this.platform.updateConfig('cloud.path', message.path);
          await this.platform.updateConfig('cloud.csvPath', message.csvPath);
          await this.sendCloudState();
          this.toast('success', 'Configurazione cloud salvata.');
          break;
        }
        case 'setGithubToken': {
          await this.platform.storeSecret('budgetApp.githubToken', message.token.trim());
          await this.sendCloudState();
          this.toast('success', 'GitHub token salvato (${this.platform.secretStoreLabel}).');
          break;
        }
        case 'clearGithubToken': {
          await this.platform.deleteSecret('budgetApp.githubToken');
          await this.sendCloudState();
          this.toast('info', 'GitHub token rimosso.');
          break;
        }
        case 'cloudBackup':
          await this.cloudBackup();
          break;
        case 'cloudRestore':
          await this.cloudRestore();
          break;
        case 'cloudImportCsv':
          await this.cloudImportCsv();
          break;
        case 'cloudStatus':
          await this.cloudStatus();
          break;
        case 'addManualMonth':
          await this.addManualMonth(message.year, message.month, message.mode, message.values);
          break;
        case 'saveDashboardOrder': {
          const order = Array.isArray(message.order)
            ? message.order.filter((id): id is string => typeof id === 'string')
            : [];
          await this.platform.updateState('dashboard.cardOrder', order.length > 0 ? order : undefined);
          break;
        }
        default:
          this.toast('warn', 'Comando non riconosciuto.');
      }
    } catch (error) {
      const text = (error as Error).message;
      if (message.type === 'importStatement' || message.type === 'chooseImportFile') {
        this.send({ type: 'importError', message: text });
      } else if (message.type === 'chatSend') {
        this.send({ type: 'chatError', requestId: message.requestId, message: text });
      } else {
        this.toast('error', text);
      }
    }
  }

  async sendInitial(): Promise<void> {
    const db = await this.ensureDb();
    const rows = db.loadData();
    const latest = rows[0];
    const transactions = db.loadTransactions(
      latest ? `${latest.Month} ${latest.Year}` : undefined,
    );
    const ai = await this.aiConfigState();
    const cloud = await this.cloudConfigState();
    this.send({
      type: 'init',
      payload: {
        rows,
        targets: db.getBudgetTargets(),
        dbInfo: db.getDbInfo(),
        transactions,
        ai,
        cloud,
        portfolio: (await this.readPortfolio(false)).state,
        defaultTimeWindow: this.platform.getConfig<string>('defaultTimeWindow') ?? '12',
        chat: this.chatMessages,
        extensionVersion: this.platform.version,
        platform: this.platform.kind,
        providers: this.platform.ai.providers,
        features: this.platform.features,
        dashboardCardOrder: this.platform.getState<string[]>('dashboard.cardOrder') ?? [],
      },
    });
    void this.sendAiConfig(true);
    if (!this.cloudSeedTried && rows.length === 0 && cloud.repo) {
      this.cloudSeedTried = true;
      void this.cloudImportCsv();
    }
  }

  private async sendDatabase(): Promise<void> {
    const db = await this.ensureDb();
    this.send({
      type: 'database',
      rows: db.loadData(),
      targets: db.getBudgetTargets(),
      dbInfo: db.getDbInfo(),
    });
  }

  private async sendTransactions(monthRef: string): Promise<void> {
    const db = await this.ensureDb();
    this.send({ type: 'transactions', monthRef, rows: db.loadTransactions(monthRef) });
  }

  private async sendAiConfig(dynamic = false): Promise<void> {
    this.send({ type: 'aiConfig', config: await this.aiConfigState(dynamic) });
  }

  private async sendCloudState(status = ''): Promise<void> {
    this.send({ type: 'cloudState', state: await this.cloudConfigState(), status });
  }

  private async sendMerchantMap(): Promise<void> {
    const db = await this.ensureDb();
    const entries = db.getMerchantList();
    const categories = [
      ...new Set<string>([
        ...TARGET_CATEGORIES,
        ...entries.map((entry) => entry.category),
      ]),
    ].sort();
    this.send({
      type: 'merchantMap',
      entries,
      categories,
      count: entries.length,
    });
  }

  private async chooseImportFile(mode: ClassifyMode): Promise<void> {
    const picked = await this.platform.pickImportFile();
    if (!picked) return;
    await this.importBuffer(picked.name, picked.bytes, mode);
  }

  async openImportFlow(mode: ClassifyMode): Promise<void> {
    await this.chooseImportFile(mode);
  }

  private async importBuffer(fileName: string, data: Uint8Array, mode: ClassifyMode): Promise<void> {
    if (this.importing) {
      this.toast('warn', 'Un import è già in corso.');
      return;
    }
    this.importing = true;
    const previous = this.importResult;
    try {
      const db = await this.ensureDb();
      const llm = await this.getLlm(false);
      if (!llm && mode === 'llm_only') {
        throw new Error('Modalità "Solo AI" richiede un provider AI configurato con API key valida.');
      }
      const result = await processBankFile(data, fileName, {
        targetCategories: TARGET_CATEGORIES,
        incomeColumns: [...INCOME_COLUMNS],
        merchantMap: db.getMerchantMap(),
        classifyMode: mode,
        llm,
        progress: (percent, text) =>
          this.send({ type: 'importProgress', percent, message: text }),
        onLlmMapping: (keys, category) => {
          for (const key of keys) {
            try {
              db.upsertMerchant(key, category, 'llm', 0.7, false);
            } catch {
              // manual entries win; ignore
            }
          }
        },
        resolvePdfAssets: () => this.platform.resolvePdfAssets(),
        sourceName: fileName,
      });
      db.persistNow();
      this.importResult = previous
        ? combineImportResults(previous, result, TARGET_CATEGORIES)
        : result;
      this.send({ type: 'importResult', result: this.importResult });
      this.platform.log(
        `[import] ${fileName}: ${result.rows.length} righe, ${result.stats.llmMapped}/${result.stats.llmSent} AI.`,
      );
    } catch (error) {
      this.importResult = previous;
      const message = (error as Error).message;
      this.platform.log(`[import] errore: ${message}`);
      this.send({ type: 'importError', message });
    } finally {
      this.importing = false;
    }
  }

  private applyEditsInternal(rows: readonly ImportReviewRow[]): {
    editedRows: ImportReviewRow[];
    aggregated: ImportResultPayload['aggregated'];
    report: string;
    learned: number;
    deleted: number;
  } {
    if (!this.importResult) throw new Error('Nessun import in memoria.');
    const result = applyReviewEdits(rows, this.importResult.categoryOptions);
    for (const entry of result.learning) {
      for (const key of entry.keys) {
        try {
          void this.db?.setMerchantManual(key, entry.category);
        } catch {
          // ignore
        }
      }
    }
    const aggregated = aggregatedFromReview(result.rows, TARGET_CATEGORIES);
    const report = reviewReport(result.rows);
    return {
      editedRows: result.rows,
      aggregated,
      report,
      learned: result.learning.length,
      deleted: result.deleted,
    };
  }

  private async applyImport(rows: readonly ImportReviewRow[]): Promise<void> {
    if (!this.importResult) throw new Error('Nessun import in memoria.');
    const applied = this.applyEditsInternal(rows);
    this.importResult = {
      ...this.importResult,
      rows: applied.editedRows,
      aggregated: applied.aggregated,
      report: applied.report,
    };
    this.send({ type: 'importResult', result: this.importResult });
    const detail = [
      'Categorie aggiornate!',
      applied.deleted > 0 ? `${applied.deleted} righe eliminate.` : '',
      applied.learned > 0 ? `🧠 ${applied.learned} correzioni apprese.` : '',
    ]
      .filter(Boolean)
      .join(' ');
    this.toast('success', detail);
  }

  private async saveImport(rows: readonly ImportReviewRow[]): Promise<void> {
    if (!this.importResult) throw new Error('Nessun import in memoria.');
    const db = await this.ensureDb();
    const applied = this.applyEditsInternal(rows);
    const merged = mergeAggregatedIntoMonthly(db.loadData(), applied.aggregated);
    db.saveData(merged.rows);
    try {
      db.saveTransactions(buildTransactionRecords(applied.editedRows));
    } catch (error) {
      this.platform.log(
        `[import] salvataggio transazioni non riuscito: ${(error as Error).message}`,
      );
      this.toast('warn', 'Mesi salvati, ma il salvataggio delle transazioni giornaliere è fallito.');
    }
    this.importResult = null;
    await this.sendDatabase();
    await this.sendMerchantMap();
    const message = [
      'Importazione completata: dati salvati.',
      merged.updated > 0 ? `${merged.updated} mesi aggiornati (incrementale).` : '',
      merged.created > 0 ? `${merged.created} mesi creati.` : '',
      applied.learned > 0 ? `🧠 ${applied.learned} correzioni apprese.` : '',
    ]
      .filter(Boolean)
      .join(' ');
    const latest = [...applied.aggregated].sort(
      (a, b) => a.Year * 12 + a.MonthNum - (b.Year * 12 + b.MonthNum),
    ).at(-1);
    const monthRef = latest ? `${latest.Month} ${latest.Year}` : undefined;
    this.send({ type: 'importSaved', message, monthRef });
    this.toast('success', message);
  }

  private async exportCsv(): Promise<void> {
    const db = await this.ensureDb();
    const target = await this.platform.saveFile('budget_database.csv', db.exportCsvText(), {
      label: 'CSV',
      extensions: ['csv'],
      saveLabel: 'Esporta CSV',
      mime: 'text/csv;charset=utf-8',
    });
    if (!target) return;
    this.toast('success', `CSV esportato: ${target}`);
  }

  private async exportMerchants(): Promise<void> {
    const db = await this.ensureDb();
    const entries = db.getMerchantList();
    const target = await this.platform.saveFile(
      'merchant_categories.json',
      JSON.stringify(entries, null, 2),
      {
        label: 'JSON',
        extensions: ['json'],
        saveLabel: 'Esporta mappatura',
        mime: 'application/json',
      },
    );
    if (!target) return;
    this.toast('success', `Mappatura esportata (${entries.length} voci).`);
  }

  private async readPortfolio(refresh: boolean): Promise<{ state: PortfolioAiState; summary: PortfolioSummary | null }> {
    const enabled = this.platform.features.chat && (this.platform.getConfig<boolean>('portfolio.enabled') ?? true);
    const none = (status: PortfolioAiState['status']) => ({ state: { enabled, status, generatedAt: null }, summary: null });
    if (!enabled) return none('off');
    let text: string | null = null;
    try {
      text = await this.platform.readPortfolioSummary(refresh);
    } catch (error) {
      this.platform.log(`[portfolio] ${(error as Error).message}`);
    }
    if (text === null) return none('missing');
    const summary = parsePortfolioSummary(text);
    if (!summary) return none('invalid');
    return {
      state: { enabled, status: isOld(summary, new Date()) ? 'old' : 'ok', generatedAt: summary.generatedAt }, summary,
    };
  }

  private buildChatContext(rows: readonly MonthlyRow[], portfolio: string): string {
    const csv = toCsv(
      BUDGET_COLUMNS,
      rows.map((row) => BUDGET_COLUMNS.map((column) =>
        column === 'Month' ? row.Month : Number(row[column]) || 0,
      )),
    );
    return `
                            SEI UN ESPERTO ANALISTA FINANZIARIO.
                            Analizza i seguenti dati di budget personale (ultimi ${rows.length} mesi).
                            Rispondi in italiano. Sii conciso e diretto. Usa markdown per tabelle o grassetto.

                            ISTRUZIONE IMPORTANTE:
                            Prima di dare la risposta finale, scrivi un blocco riga per riga indicando cosa stai analizzando, iniziando con 'Thinking:'.
                            Esempio:
                            Thinking: Analizzo le entrate degli ultimi 3 mesi...
                            Thinking: Controllo le spese straordinarie...
                            Thinking: Calcolo la media del risparmio...

                            [RISPOSTA FINALE QUI]

                            DATI CSV:
                            ${csv}${portfolio ? `\n\n${portfolio}` : ''}
                            `;
  }

  private async chat(requestId: string, text: string): Promise<void> {
    if (!text.trim()) return;
    if (this.chatBusy) {
      this.send({ type: 'chatError', requestId, message: 'Attendi la risposta precedente.' });
      return;
    }
    this.chatBusy = true;
    const db = await this.ensureDb();
    const rows = db.loadData();
    this.chatMessages.push({ role: 'user', content: text });
    try {
      const llm = await this.getLlm(true);
      if (!llm) throw new Error('AI non configurata.');
      const { state, summary } = await this.readPortfolio(true);
      this.send({ type: 'portfolioState', state });
      const system = this.buildChatContext(rows, state.enabled ? portfolioPrompt(summary, new Date()) : '');
      let accumulator = '';
      for await (const chunk of llm.streamChat(system, text)) {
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

  private async addManualMonth(
    year: number,
    month: string,
    _mode: 'increment' | 'create',
    values: Record<string, number>,
  ): Promise<void> {
    const db = await this.ensureDb();
    const rows = db.loadData();
    const monthNum = Math.max(1, (MONTHS_EN as readonly string[]).indexOf(month) + 1);
    const existing = rows.find(
      (row) => Number(row.Year) === Number(year) && (row.Month === month || Number(row.MonthNum) === monthNum),
    );
    if (existing) {
      const bag = existing as unknown as Record<string, number>;
      for (const [column, value] of Object.entries(values)) {
        const allowed = (BUDGET_COLUMNS as readonly string[]).includes(column);
        if (allowed && Number.isFinite(Number(value))) {
          bag[column] = Math.round((Number(bag[column] ?? 0) + Number(value)) * 100) / 100;
        }
      }
      db.saveData(rows);
      this.toast('success', `Dati aggiornati per ${month} ${year}!`);
    } else {
      const row = {} as unknown as Record<string, number | string>;
      row.Year = Number(year);
      row.MonthNum = monthNum;
      row.Month = month;
      for (const column of BUDGET_COLUMNS) {
        if (column === 'Year' || column === 'MonthNum' || column === 'Month') continue;
        row[column] = Math.round((Number(values[column] ?? 0) || 0) * 100) / 100;
      }
      db.saveData([...rows, row as unknown as MonthlyRow]);
      this.toast('success', `Mese ${month} ${year} creato.`);
    }
    await this.sendDatabase();
  }

  private cloudManager(token: string): CloudManager {
    const cfg = this.cloudConfig();
    return new CloudManager({
      token,
      repo: cfg.repo,
      branch: cfg.branch,
      path: cfg.path,
      csvPath: cfg.csvPath,
      userAgent: this.platform.cloudUserAgent,
    });
  }

  private async cloudBackup(): Promise<void> {
    const token = await this.githubToken();
    if (!token) {
      this.toast('error', 'GitHub token mancante. Salvalo nella sezione Cloud Sync.');
      return;
    }
    const db = await this.ensureDb();
    const csv = db.exportCsvText();
    const manager = this.cloudManager(token);
    const result = await manager.backup(db.readBytes(), csv);
    this.send({ type: 'cloudResult', action: 'backup', ok: result.ok, message: result.message });
    this.toast(result.ok ? 'success' : 'error', result.message);
    await this.sendCloudState(result.message);
  }

  private async cloudRestore(): Promise<void> {
    const token = await this.githubToken();
    if (!token) {
      this.toast('error', 'GitHub token mancante. Salvalo nella sezione Cloud Sync.');
      return;
    }
    const manager = this.cloudManager(token);
    const result = await manager.restore();
    if (!result.ok || !result.bytes) {
      const seeded = await this.importCloudCsv(manager);
      if (seeded) return;
      this.send({ type: 'cloudResult', action: 'restore', ok: false, message: result.message });
      this.toast('error', result.message);
      return;
    }
    const db = await this.ensureDb();
    db.restoreFromBytes(result.bytes);
    this.invalidateLlm();
    await this.sendDatabase();
    await this.sendMerchantMap();
    const latest = db.loadData()[0];
    if (latest) {
      await this.sendTransactions(`${latest.Month} ${latest.Year}`);
    }
    this.send({
      type: 'cloudResult',
      action: 'restore',
      ok: true,
      message: 'Backup ripristinato. Riapri pure il pannello per aggiornare.',
    });
    this.toast('success', 'Backup ripristinato dal cloud.');
    await this.sendCloudState(result.message);
  }

  private async cloudImportCsv(): Promise<void> {
    const token = await this.githubToken();
    await this.importCloudCsv(this.cloudManager(token));
  }

  private async importCloudCsv(manager: CloudManager): Promise<boolean> {
    const csv = await manager.fetchCsv();
    if (!csv.ok || !csv.text) {
      this.send({ type: 'cloudResult', action: 'csv', ok: false, message: csv.message });
      this.toast('error', csv.message);
      await this.sendCloudState(csv.message);
      return false;
    }
    const db = await this.ensureDb();
    const migrated = db.migrateFromCsvText(csv.text);
    const message =
      migrated > 0
        ? `CSV iniziale importato: ${migrated} mesi da ${this.cloudConfig().csvPath}.`
        : 'CSV scaricato, ma il database locale contiene già dati.';
    this.send({ type: 'cloudResult', action: 'csv', ok: migrated > 0, message });
    this.toast(migrated > 0 ? 'success' : 'info', message);
    await this.sendDatabase();
    await this.sendMerchantMap();
    const latest = db.loadData()[0];
    if (latest) await this.sendTransactions(`${latest.Month} ${latest.Year}`);
    await this.sendCloudState(message);
    return migrated > 0;
  }

  private async cloudStatus(): Promise<void> {
    const token = await this.githubToken();
    if (!token) {
      await this.sendCloudState('Token GitHub mancante.');
      return;
    }
    const status = await this.cloudManager(token).status();
    await this.sendCloudState(status.message);
    this.send({ type: 'cloudResult', action: 'status', ok: status.ok, message: status.message });
  }

  async reloadDatabase(): Promise<void> {
    this.db?.close();
    this.db = null;
    this.invalidateLlm();
    const fresh = await this.ensureDb();
    await this.sendDatabase();
    await this.sendMerchantMap();
    const latest = fresh.loadData()[0];
    if (latest) {
      await this.sendTransactions(`${latest.Month} ${latest.Year}`);
    }
    this.toast('info', `Database ricaricato: ${fresh.dbPath}`);
  }

  async broadcastDatabase(): Promise<void> {
    await this.sendDatabase();
  }

  async loadMerchantMap(): Promise<void> {
    await this.sendMerchantMap();
  }

  static sortedRows(rows: readonly MonthlyRow[]): MonthlyRow[] {
    return sortDescending([...rows]);
  }
}
