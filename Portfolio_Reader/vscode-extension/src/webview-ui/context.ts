import type {
  AiConfigState,
  ChatMessage,
  Page,
  PortfolioState,
  StockResult,
  WebviewMessage,
} from '../types';

export type { Page };

export interface UiState {
  page: Page;
  version: string;
  portfolio: PortfolioState;
  stock: StockResult | null;
  stockError: string | null;
  stockLoading: boolean;
  ai: AiConfigState;
  chat: ChatMessage[];
  chatStreaming: { requestId: string; text: string } | null;
}

export interface UiContext {
  state: UiState;
  post: (message: WebviewMessage) => void;
  toast: (level: 'info' | 'warn' | 'error' | 'success', message: string) => void;
  renderMain: () => void;
  renderAll: () => void;
  persist: () => void;
}

export interface PersistedState {
  page?: Page;
}
