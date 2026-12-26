import { PROVIDER_MODELS, type HostMessage, type PortfolioState } from '../types';
import { renderAccess } from './access';
import { el } from './dom';
import type { Page, UiContext, UiState } from './context';
import type { UiTransport } from './transport';
import { renderSidebar } from './sidebar';
import { renderDashboard } from './dashboard';
import { renderOperations, settleTransaction } from './operations';
import { renderStock } from './stock';
import { themeKind } from './theme';
import { renderBrokers } from './brokers';
import { renderChat, updateChatStreaming } from './chat';

const PAGES: Page[] = ['dashboard', 'operations', 'stock', 'chat', 'brokers'];

export function startUi(transport: UiTransport, platform: 'vscode' | 'web' = 'vscode'): void {
  const persisted = transport.getState() ?? {};
  const rootElement = document.getElementById('root');
  if (!rootElement) throw new Error('Root element mancante');
  const root = rootElement;

  const state: UiState = {
    page: persisted.page && PAGES.includes(persisted.page) ? persisted.page : 'dashboard',
    version: '0.1.0',
    platform,
    cloud: null,
    portfolio: { filePath: null, error: null, columns: [], rows: [], tickers: [], loading: true, analysis: null },
    brokers: null,
    csvUpdate: null,
    stock: null,
    stockError: null,
    stockLoading: false,
    ai: {
      provider: 'opencode',
      model: 'deepseek-v4-pro',
      keySet: false,
      models: PROVIDER_MODELS.opencode,
      envKeyAvailable: false,
    },
    chat: [],
    chatStreaming: null,
  };

  let sidebarElement: HTMLElement | null = null;
  let mainElement: HTMLElement | null = null;
  let toastBox: HTMLElement | null = null;

  function persist(): void {
    transport.setState({ page: state.page });
  }

  function toast(level: 'info' | 'warn' | 'error' | 'success', message: string): void {
    if (!toastBox) return;
    const node = el('div', { className: `toast ${level}`, text: message });
    toastBox.append(node);
    while (toastBox.children.length > 5) toastBox.firstElementChild?.remove();
    setTimeout(() => node.remove(), 5000);
  }

  function renderMain(): void {
    if (!mainElement) return;
    const main = mainElement;
    if (state.platform === 'web') {
      if (state.page === 'stock' || state.page === 'chat') state.page = 'dashboard';
      if (!state.cloud?.tokenSet) {
        renderAccess(main, ctx);
        return;
      }
    }
    switch (state.page) {
      case 'operations':
        renderOperations(main, ctx);
        break;
      case 'stock':
        renderStock(main, ctx);
        break;
      case 'chat':
        renderChat(main, ctx);
        break;
      case 'brokers':
        renderBrokers(main, ctx);
        break;
      case 'dashboard':
      default:
        renderDashboard(main, ctx);
        break;
    }
  }

  function renderAll(): void {
    if (sidebarElement) renderSidebar(sidebarElement, ctx);
    renderMain();
  }

  const ctx: UiContext = {
    state,
    post: (message) => transport.post(message),
    toast,
    renderMain,
    renderAll,
    persist,
  };

  function buildShell(): void {
    root.replaceChildren();
    const app = el('div', { className: 'app' });
    sidebarElement = el('aside', { className: 'sidebar', attrs: { id: 'sidebar' } });
    mainElement = el('main', { className: 'main', attrs: { id: 'main' } });
    app.append(sidebarElement, mainElement);
    root.append(app);
    toastBox = el('div', { className: 'toasts', attrs: { id: 'toasts' } });
    document.body.append(toastBox);
  }

  /** The part of the state that the operations page shows. */
  const fileContent = (value: PortfolioState): string =>
    JSON.stringify([value.filePath, value.error, value.columns, value.rows]);

  function handleMessage(message: HostMessage): void {
    switch (message.type) {
      case 'init':
        state.version = message.version;
        state.ai = message.ai;
        state.chat = message.chat;
        renderAll();
        persist();
        break;
      case 'portfolio': {
        const changed = fileContent(state.portfolio) !== fileContent(message.state);
        state.portfolio = message.state;
        if (sidebarElement) renderSidebar(sidebarElement, ctx);
        if (state.page === 'dashboard' || (state.page === 'operations' && changed)) renderMain();
        break;
      }
      case 'brokers':
        state.brokers = message.state;
        if (state.page === 'dashboard' || state.page === 'brokers') renderMain();
        break;
      case 'csvUpdate':
        state.csvUpdate = message.preview;
        if (state.page === 'brokers') renderMain();
        break;
      case 'transactionResult':
        settleTransaction(message.ok);
        toast(message.ok ? 'success' : 'error', message.message);
        if (state.page === 'operations') renderMain();
        break;
      case 'stockResult':
        state.stock = message.result;
        state.stockError = null;
        state.stockLoading = false;
        if (state.page === 'stock') renderMain();
        break;
      case 'stockError':
        state.stock = null;
        state.stockError = message.message;
        state.stockLoading = false;
        if (state.page === 'stock') renderMain();
        break;
      case 'aiConfig':
        state.ai = message.config;
        if (sidebarElement) renderSidebar(sidebarElement, ctx);
        if (state.page === 'chat') renderMain();
        break;
      case 'chatChunk':
        if (state.chatStreaming && state.chatStreaming.requestId === message.requestId) {
          state.chatStreaming.text += message.text;
          if (state.page === 'chat') updateChatStreaming(state.chatStreaming.text);
        }
        break;
      case 'chatDone': {
        const existing = state.chat[state.chat.length - 1];
        if (!existing || existing.role !== 'assistant' || existing.content !== message.text) {
          state.chat.push({ role: 'assistant', content: message.text });
        }
        state.chatStreaming = null;
        if (state.page === 'chat') renderMain();
        break;
      }
      case 'chatError': {
        state.chatStreaming = null;
        state.chat.push({ role: 'assistant', content: `Errore: ${message.message}` });
        toast('error', message.message);
        if (state.page === 'chat') renderMain();
        break;
      }
      case 'chatHistory':
        state.chat = message.messages;
        state.chatStreaming = null;
        if (state.page === 'chat') renderMain();
        break;
      case 'cloud':
        state.cloud = message.state;
        renderAll();
        break;
      case 'navigate':
        state.page = message.page;
        persist();
        renderAll();
        break;
      case 'toast':
        toast(message.level, message.message);
        break;
      default:
        break;
    }
  }

  transport.onMessage(handleMessage);

  buildShell();
  // VS Code changes the body class when the theme changes. Only the pages with charts render again.
  let currentTheme = themeKind();
  new MutationObserver(() => {
    const next = themeKind();
    if (next === currentTheme) return;
    currentTheme = next;
    if (state.page === 'dashboard' || state.page === 'stock') renderMain();
  }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  renderAll();
  transport.post({ type: 'ready' });
}
