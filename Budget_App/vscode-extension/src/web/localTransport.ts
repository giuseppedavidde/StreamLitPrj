import type { HostMessage, WebviewMessage } from '../types';
import type { PersistedState } from '../webview-ui/context';
import type { UiTransport } from '../webview-ui/transport';

export interface HostLike {
  attach(post: (message: HostMessage) => void): void;
  handleMessage(message: WebviewMessage): Promise<void>;
}

/**
 * Connects the UI to the host in the same page. It does not use `window.postMessage`,
 * because the Puter.js popup also sends `window` messages.
 */
export function createLocalTransport(
  host: HostLike,
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  stateKey = 'budgetApp.uiState',
): UiTransport {
  const handlers: Array<(message: HostMessage) => void> = [];
  host.attach((message) => {
    queueMicrotask(() => {
      for (const handler of handlers) handler(message);
    });
  });
  return {
    post(message) {
      // Do not wait for earlier messages: a long import must not block other requests.
      queueMicrotask(() => {
        host.handleMessage(message).catch((error: unknown) => {
          console.error(error);
        });
      });
    },
    getState() {
      try {
        const raw = storage.getItem(stateKey);
        return raw ? (JSON.parse(raw) as PersistedState) : undefined;
      } catch {
        return undefined;
      }
    },
    setState(state) {
      storage.setItem(stateKey, JSON.stringify(state));
    },
    onMessage(handler) {
      handlers.push(handler);
    },
  };
}
