import { BudgetDb, type DbStorage } from '../db';
import { AiProvider, listProviderModels } from '../ai/provider';
import {
  PuterJsProvider,
  defaultGetPuter,
  isPuterSignedIn,
  listPuterModels,
  type PuterLike,
} from '../ai/puterjs';
import type { Platform } from '../core/platform';
import { PROVIDER_MODELS, WEB_PROVIDER_TYPES, type ProviderType } from '../types';

export const WEB_CONFIG_DEFAULTS: Record<string, unknown> = {
  defaultTimeWindow: '12',
  defaultProvider: 'puterjs',
  defaultModel: PROVIDER_MODELS.puterjs[0],
  'cloud.enabled': true,
  'cloud.repo': 'giuseppedavidde/Data_for_Analysis',
  'cloud.branch': 'main',
  'cloud.path': 'Budget_App/budget.db',
  'cloud.csvPath': 'Budget_App/budget_database.csv',
};

export interface WebPlatformOptions {
  /** Page folder URL with a trailing slash. */
  baseUrl: string;
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  dbStorage: DbStorage;
  version: string;
  getPuter?: () => PuterLike | undefined;
  fetchImpl?: typeof fetch;
  download?: (fileName: string, blob: Blob) => void;
}

function defaultDownload(fileName: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function createWebPlatform(options: WebPlatformOptions): Platform {
  const { baseUrl, storage, dbStorage } = options;
  const getPuter = options.getPuter ?? defaultGetPuter;
  // Wrap the global fetch: a browser rejects fetch called with another `this`.
  const fetchImpl: typeof fetch = options.fetchImpl ?? ((input, init) => fetch(input, init));
  const download = options.download ?? defaultDownload;

  const readJson = (key: string): unknown => {
    try {
      const raw = storage.getItem(key);
      return raw === null ? undefined : (JSON.parse(raw) as unknown);
    } catch {
      return undefined;
    }
  };

  const loadMerchantSeed = async (): Promise<unknown> => {
    try {
      const response = await fetchImpl(new URL('merchant_seed.json', baseUrl).href);
      if (!response.ok) return undefined;
      return (await response.json()) as unknown;
    } catch {
      return undefined;
    }
  };

  const secretKey = (key: string): string => `budgetApp.secret.${key}`;

  return {
    kind: 'web',
    version: options.version,
    secretStoreLabel: 'solo in questo browser',
    cloudUserAgent: '',
    features: { chat: false },
    ai: {
      providers: WEB_PROVIDER_TYPES,
      async credential(provider: ProviderType): Promise<string> {
        if (provider === 'puterjs') {
          return (await isPuterSignedIn(getPuter)) ? 'puter-session' : '';
        }
        return storage.getItem(secretKey(`budgetApp.apiKey.${provider}`)) ?? '';
      },
      async createClient(config, credential) {
        if (config.provider === 'puterjs') {
          if (!credential) {
            throw new Error('Accedi a Puter con il pulsante "🔑 Accedi a Puter" nella sidebar.');
          }
          return new PuterJsProvider(config.model, { getPuter });
        }
        return new AiProvider(config, credential, { timeoutMs: 300_000, fetchImpl });
      },
      listModels(provider: ProviderType, credential: string): Promise<string[]> {
        if (provider === 'puterjs') return listPuterModels(getPuter);
        return listProviderModels(provider, credential, fetchImpl);
      },
    },
    async openDb() {
      return BudgetDb.open({
        storage: dbStorage,
        locateWasm: (file) => new URL(file, baseUrl).href,
        merchantSeed: await loadMerchantSeed(),
      });
    },
    async localCsvSeeds() {
      return [];
    },
    loadMerchantSeed,
    async readPortfolioSummary() {
      return null;
    },
    getConfig<T>(key: string): T | undefined {
      const stored = readJson(`budgetApp.config.${key}`);
      return (stored !== undefined ? stored : WEB_CONFIG_DEFAULTS[key]) as T | undefined;
    },
    async updateConfig(key: string, value: unknown): Promise<void> {
      storage.setItem(`budgetApp.config.${key}`, JSON.stringify(value));
    },
    getState<T>(key: string): T | undefined {
      return readJson(`budgetApp.state.${key}`) as T | undefined;
    },
    async updateState(key: string, value: unknown): Promise<void> {
      if (value === undefined) storage.removeItem(`budgetApp.state.${key}`);
      else storage.setItem(`budgetApp.state.${key}`, JSON.stringify(value));
    },
    async getSecret(key: string): Promise<string | undefined> {
      return storage.getItem(secretKey(key)) ?? undefined;
    },
    async storeSecret(key: string, value: string): Promise<void> {
      storage.setItem(secretKey(key), value);
    },
    async deleteSecret(key: string): Promise<void> {
      storage.removeItem(secretKey(key));
    },
    envValue(): string | undefined {
      return undefined;
    },
    async pickImportFile() {
      return null;
    },
    async saveFile(fileName, content, saveOptions) {
      const blob = new Blob([content as BlobPart], { type: saveOptions.mime });
      download(fileName, blob);
      return fileName;
    },
    resolvePdfAssets() {
      return {
        workerSrc: new URL('pdf.worker.mjs', baseUrl).href,
        cMapUrl: new URL('pdfjs/cmaps/', baseUrl).href,
        standardFontDataUrl: new URL('pdfjs/standard_fonts/', baseUrl).href,
      };
    },
    log(line: string): void {
      console.info(line);
    },
  };
}
