import type { HostMessage, WebviewMessage } from '../types';
import type { PersistedState } from './context';

interface VsCodeApi {
  postMessage(message: WebviewMessage): void;
  getState(): PersistedState | undefined;
  setState(state: PersistedState): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

export interface UiTransport {
  post(message: WebviewMessage): void;
  getState(): PersistedState | undefined;
  setState(state: PersistedState): void;
  onMessage(handler: (message: HostMessage) => void): void;
}

export interface UiActions {
  /** Must run synchronously inside a click handler, because it opens a popup. */
  puterSignIn?: () => Promise<void>;
}

export interface UiOptions {
  actions?: UiActions;
}

export function vscodeTransport(): UiTransport {
  const api = acquireVsCodeApi();
  return {
    post: (message) => api.postMessage(message),
    getState: () => api.getState(),
    setState: (state) => api.setState(state),
    onMessage: (handler) => {
      window.addEventListener('message', (event: MessageEvent<HostMessage>) => {
        handler(event.data);
      });
    },
  };
}
