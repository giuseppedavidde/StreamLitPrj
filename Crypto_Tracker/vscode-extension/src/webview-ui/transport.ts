import type { HostMessage, WebviewMessage } from '../types';

interface VsCodeApi {
  postMessage(message: WebviewMessage): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

export interface UiTransport {
  post(message: WebviewMessage): void;
  onMessage(handler: (message: HostMessage) => void): void;
}

export function vscodeTransport(): UiTransport {
  const api = acquireVsCodeApi();
  return {
    post: (message) => api.postMessage(message),
    onMessage: (handler) => {
      window.addEventListener('message', (event: MessageEvent<HostMessage>) => {
        handler(event.data);
      });
    },
  };
}
