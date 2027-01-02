import type { BudgetDb } from '../db';
import type { StreamingLlmClient } from '../ai/client';
import type { PdfAssets } from '../importer/pdf';
import type { AiConfig, ProviderType } from '../types';

export interface PickedFile {
  name: string;
  bytes: Uint8Array;
}

export interface SaveFileOptions {
  label: string;
  extensions: string[];
  saveLabel: string;
  mime: string;
}

export interface PlatformAi {
  /** Providers that this platform shows, in display order. The first one is the fallback. */
  providers: ProviderType[];
  /** Returns a stored API key, or a session marker for key-free providers. Empty string = not ready. */
  credential(provider: ProviderType): Promise<string>;
  createClient(config: AiConfig, credential: string): Promise<StreamingLlmClient>;
  listModels(provider: ProviderType, credential: string): Promise<string[]>;
}

export interface Platform {
  readonly kind: 'vscode' | 'web';
  readonly version: string;
  /** Text for toasts, for example 'SecretStorage'. */
  readonly secretStoreLabel: string;
  /** Value of the GitHub User-Agent header. Empty string = no header. */
  readonly cloudUserAgent: string;
  readonly features: { chat: boolean };
  readonly ai: PlatformAi;
  openDb(): Promise<BudgetDb>;
  localCsvSeeds(dbLocation: string): Promise<Array<{ label: string; content: Uint8Array }>>;
  loadMerchantSeed(): Promise<unknown>;
  /** Text of the Portfolio Reader summary, or null. `refresh` permits an update of an old file first. */
  readPortfolioSummary(refresh: boolean): Promise<string | null>;
  getConfig<T>(key: string): T | undefined;
  updateConfig(key: string, value: unknown): Promise<void>;
  getState<T>(key: string): T | undefined;
  updateState(key: string, value: unknown): Promise<void>;
  getSecret(key: string): Promise<string | undefined>;
  storeSecret(key: string, value: string): Promise<void>;
  deleteSecret(key: string): Promise<void>;
  /** .env or process.env value. The web platform returns undefined. */
  envValue(name: string): string | undefined;
  pickImportFile(): Promise<PickedFile | null>;
  /** Saves or downloads a file. Returns the target name, or null when the user cancels. */
  saveFile(
    fileName: string,
    content: Uint8Array | string,
    options: SaveFileOptions,
  ): Promise<string | null>;
  resolvePdfAssets(): PdfAssets;
  log(line: string): void;
}
