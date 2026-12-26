/** Types shared by the extension host and the webview. */
import type { EvaluatedOption } from './core/options';
import type { Assignments, BrokerId, BrokerSnapshot, OwnerSplit } from './brokers/types';
import type { AutoInfo } from './core/autoState';
import type { CsvUpdate } from './core/csvUpdate';
import type { HistoryRow } from './core/history';
import type { Allocation, QuantityDifference } from './core/live';
import type { EvaluatedRow, TransactionInput } from './core/portfolio';
import type { RepoStatus } from './git/dataRepo';
import type { Format } from './importers/index';
import type { Preview } from './importers/ledger';

export type ProviderType =
  | 'opencode'
  | 'gemini'
  | 'groq'
  | 'ollama'
  | 'openrouter'
  | 'puter'
  | 'llamacpp'
  | 'claudecode';

export const PROVIDER_TYPES: ProviderType[] = [
  'opencode',
  'gemini',
  'groq',
  'ollama',
  'openrouter',
  'puter',
  'llamacpp',
  'claudecode',
];

export const PROVIDER_LABELS: Record<ProviderType, string> = {
  opencode: '🔵 OpenCode Go (CLI, low cost)',
  gemini: '☁️ Gemini (Cloud)',
  groq: '⚡ Groq (LPU Cloud)',
  ollama: '🖥️ Ollama (Local)',
  openrouter: '🌐 OpenRouter (Unified API)',
  puter: '🧠 Puter (Free / Claude)',
  llamacpp: '🦙 LlamaCpp (TurboQuant, local)',
  claudecode: '🟣 Claude Code (CLI, Claude subscription)',
};

export const PROVIDER_ENV_KEY: Record<ProviderType, string> = {
  opencode: 'OPENCODE_GO_API_KEY',
  gemini: 'GOOGLE_API_KEY',
  groq: 'GROQ_API_KEY',
  ollama: 'OLLAMA_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
  puter: 'PUTER_API_KEY',
  llamacpp: 'LLAMACPP_API_KEY',
  claudecode: '',
};

export const PROVIDER_MODELS: Record<ProviderType, string[]> = {
  opencode: [
    'deepseek-v4-pro',
    'deepseek-v4.1-flash',
    'glm-5.2',
    'glm-5.3',
    'glm-5.3-flash',
    'kimi-k2.7-code',
    'kimi-k3',
    'kimi-k3.1-pro',
    'minimax-m3',
    'minimax-m3.1-flash',
    'mimo-v2.6-pro',
    'mimo-v2.6-flash',
    'qwen3.7-plus',
    'qwen3.8-max',
    'qwen3.8-flash',
    'grok-4.7',
    'gemini-4-argon',
    'gpt-5.6-luna',
    'gpt-6-luna',
    'claude-haiku-5-5',
    'hy3',
    'hy4',
    'hy4-preview',
    'longcat-2.0',
    'longcat-2.5-free',
    'step-5-preview',
    'beam-free',
    'muse-spark-1.2-contributor',
    'muse-spark-1.3-contributor',
    'iceman-contributor-free',
  ],
  gemini: [
    'gemini-3-pro-preview',
    'gemini-3-flash-preview',
    'gemini-2.5-flash',
    'gemini-2.5-flash-lite',
    'gemini-2.5-pro',
    'gemini-1.5-flash',
    'gemini-1.5-pro',
  ],
  groq: [
    'moonshotai/kimi-k2-instruct',
    'llama-3.3-70b-versatile',
    'llama-3.1-8b-instant',
    'llama3-70b-8192',
    'llama3-8b-8192',
    'mixtral-8x7b-32768',
    'gemma2-9b-it',
  ],
  ollama: ['llama3.2', 'llama3.1', 'qwen2.5', 'mistral', 'gemma2'],
  openrouter: [
    'anthropic/claude-sonnet-4',
    'google/gemini-2.5-flash',
    'openai/gpt-4o-mini',
    'meta-llama/llama-3.3-70b-instruct',
  ],
  llamacpp: ['local-model'],
  claudecode: ['sonnet', 'opus', 'haiku', 'fable'],
  puter: [
    'claude-sonnet-4-5',
    'claude-3-7-sonnet',
    'claude-3-5-sonnet',
    'claude-3-haiku',
    'gemini-2.5-flash',
    'gemini-1.5-pro',
  ],
};

export interface AiConfig {
  provider: ProviderType;
  model: string;
}

export interface AiConfigState extends AiConfig {
  keySet: boolean;
  models: string[];
  envKeyAvailable: boolean;
}

export type Page = 'dashboard' | 'operations' | 'stock' | 'chat' | 'brokers';
export type PortfolioView = 'csv' | 'live';
export type ImportPreview = Preview;
export interface BrokerCard {
  id: BrokerId;
  configured: boolean;
  syncing: boolean;
  stale: boolean;
  asOf: string | null;
  syncedAt: string | null;
  error: string | null;
  positions: number;
  value: number | null;       // EUR
  issues: { instrument: string; name: string; text: string }[];
  skipped: BrokerSnapshot['skipped'];
}
export interface BrokersState {
  view: PortfolioView;
  brokers: BrokerCard[];
  csvValue: number | null;    // EUR value of the CSV shares that no broker replaces
  assignments: Assignments;
  allocations: Allocation[];  // Others and unassigned shares of the CSV, with their owners
  held: Record<string, Partial<Record<BrokerId, number>>>; // by CSV symbol, information only
  differences: QuantityDifference[];
  git: RepoStatus;
  found: { name: string; format: Format }[];
  preview: ImportPreview | null;
  auto: AutoInfo | null;      // last automatic refresh
}
/** Is the CSV in the data repository? `commit`: under Portfolio/, so the Commit button includes it. */
export type CsvLocation = 'commit' | 'repo' | 'local';
export interface CsvUpdatePreview extends Pick<CsvUpdate, 'changes' | 'kept' | 'excluded'> {
  path: string; location: CsvLocation;
  costBefore: number | null; costAfter: number | null; // EUR, all rows
}
export interface ChatMessage { role: 'user' | 'assistant'; content: string }
export interface PortfolioState {
  filePath: string | null;
  error: string | null;
  columns: string[];
  rows: string[][];
  tickers: string[];          // sorted unique symbols
  loading: boolean;           // prices are in progress
  analysis: { rows: EvaluatedRow[]; options: EvaluatedOption[]; usdRateMissing: boolean; updatedAt: string } | null;
}
export interface StockRequest { symbol: string; start: string; end: string; maPeriod: number }
export interface StockResult extends StockRequest { currency: string; rows: HistoryRow[]; adjustedEnd: boolean }
/** Web app only. */
export interface CloudState {
  tokenSet: boolean; busy: boolean; repo: string; error: string | null;
  publishedAt: string | null; cryptoLive: boolean;
  auto: AutoInfo | null; pricesAt: string | null;
}
export interface UploadedFile { name: string; modified: number; bytes: Uint8Array }
export type WebviewMessage =
  | { type: 'ready' } | { type: 'refreshAll' } | { type: 'openCsv' }
  | { type: 'transaction'; input: TransactionInput }
  | { type: 'loadStock'; request: StockRequest }
  | { type: 'setAiConfig'; provider: ProviderType; model: string }
  | { type: 'setApiKey'; provider: ProviderType; apiKey: string }
  | { type: 'clearApiKey'; provider: ProviderType }
  | { type: 'chatSend'; requestId: string; text: string } | { type: 'chatClear' }
  | { type: 'setView'; view: PortfolioView }
  | { type: 'brokerOpen' | 'brokerConfigure' | 'brokerRemove' | 'brokerSync'; broker: BrokerId }
  | { type: 'copyGuidePrompt'; broker: BrokerId }
  | { type: 'depositCost' } | { type: 'opening'; broker: BrokerId; instrument: string }
  | { type: 'assignPart'; symbol: string; part: 'Others' | 'unassigned'; split: OwnerSplit | null }
  | { type: 'importPick' } | { type: 'importFound'; name: string } | { type: 'importConfirm' } | { type: 'importCancel' }
  | { type: 'csvUpdatePreview' } | { type: 'csvUpdateConfirm' } | { type: 'csvUpdateCancel' }
  | { type: 'gitFetch' } | { type: 'gitCommit' } | { type: 'gitPush' } | { type: 'pickDataRepo' }
  | { type: 'publishWeb' }
  | { type: 'setGithubToken'; token: string } | { type: 'clearGithubToken' } | { type: 'importFiles'; files: UploadedFile[] };
export type HostMessage =
  | { type: 'init'; version: string; ai: AiConfigState; chat: ChatMessage[] }
  | { type: 'portfolio'; state: PortfolioState }
  | { type: 'brokers'; state: BrokersState }
  | { type: 'csvUpdate'; preview: CsvUpdatePreview | null }
  | { type: 'transactionResult'; ok: boolean; message: string }
  | { type: 'stockResult'; result: StockResult } | { type: 'stockError'; message: string }
  | { type: 'aiConfig'; config: AiConfigState }
  | { type: 'chatChunk'; requestId: string; text: string } | { type: 'chatDone'; requestId: string; text: string }
  | { type: 'chatError'; requestId: string; message: string } | { type: 'chatHistory'; messages: ChatMessage[] }
  | { type: 'cloud'; state: CloudState }
  | { type: 'navigate'; page: Page }
  | { type: 'toast'; level: 'info' | 'warn' | 'error' | 'success'; message: string };
