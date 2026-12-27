/** Types shared by the extension host and the webview. */
import type { Row, Totals } from './core/holdings';
import type { HistoryPoint } from './core/history';
import type { ImportChange } from './core/bitpandaImport';
import type { RowDiff } from './core/ledger';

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

export type Source = 'github' | 'cache' | 'local' | 'none';
export type ProblemAction = 'selectEnv' | 'openSettings' | 'pull' | 'openLocal' | 'refresh';
export interface Problem { message: string; action: ProblemAction | null }
export interface Signal {
  symbol: string;
  multiplier: number;
  signals: string[];
  hasData: boolean;
  lastClose: number | null;
}
export interface OperationView { id: string; kind: 'transaction' | 'import'; label: string; error: string | null }
export interface ImportPlanView { fileName: string; changes: ImportChange[]; warnings: string[] }
export interface DcaChoice { budget: number; symbols: string[] }
export interface ReportState { text: string; running: boolean; error: string | null }
export interface ChatMessage { role: 'user' | 'assistant'; content: string }

export interface AppState {
  source: Source;
  repository: string;
  path: string;
  pulledAt: string | null;
  canPush: boolean;
  busy: string | null;
  problem: Problem | null;
  rows: Row[];
  totals: Totals;
  dustPercent: number;
  pricesAt: string | null;
  signals: Signal[];
  history: HistoryPoint[];
  operations: OperationView[];
  changes: RowDiff[];
  importPlan: ImportPlanView | null;
  dca: DcaChoice;
  report: ReportState;
  chat: ChatMessage[];
  ai: AiConfigState;
}

export type WebviewMessage =
  | { type: 'ready' } | { type: 'openPanel' } | { type: 'pull' } | { type: 'push' } | { type: 'refresh' }
  | { type: 'selectEnv' } | { type: 'openLocal' } | { type: 'openSettings' }
  | { type: 'addTransaction'; symbol: string; invested: number; quantity: number; staking: boolean; date: string }
  | { type: 'undoOperation'; id: string }
  | { type: 'importPick' } | { type: 'importApply'; symbols: string[] } | { type: 'importCancel' }
  | { type: 'setDca'; budget: number; symbols: string[] }
  | { type: 'report' } | { type: 'ask'; text: string } | { type: 'chatClear' }
  | { type: 'setAiConfig'; provider: ProviderType; model: string }
  | { type: 'setApiKey'; provider: ProviderType; apiKey: string }
  | { type: 'clearApiKey'; provider: ProviderType };

export type ToastLevel = 'info' | 'warn' | 'error' | 'success';
export type FocusSection = 'transaction' | 'import';
export type HostMessage =
  | { type: 'state'; state: AppState }
  | { type: 'chunk'; target: 'report' | 'chat'; text: string }
  | { type: 'toast'; level: ToastLevel; message: string }
  | { type: 'focus'; section: FocusSection };
