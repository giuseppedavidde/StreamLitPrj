import { startUi } from '../webview-ui/main';
import { createLocalTransport } from './localTransport';
import { WebService } from './webService';

declare const __APP_VERSION__: string;

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

try {
  const service = new WebService({
    version: __APP_VERSION__,
    storage: window.localStorage,
    fetchImpl: (input, init) => fetch(input, init),
    openUrl: (url) => void window.open(url, '_blank', 'noopener'),
    reset: () => location.reload(),
    sha256,
    now: () => new Date(),
  });
  startUi(createLocalTransport(service, window.localStorage), 'web');
} catch (error) {
  const root = document.getElementById('root');
  if (root) root.textContent = `Errore di avvio: ${(error as Error).message}`;
}
