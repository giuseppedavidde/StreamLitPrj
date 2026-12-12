import { BudgetService } from '../core/budgetService';
import { defaultGetPuter } from '../ai/puterjs';
import { startUi } from '../webview-ui/main';
import { BrowserDbStorage } from './browserDbStorage';
import { MemoryKeyValueStore, openIdbStore, type KeyValueStore } from './kv';
import { createLocalTransport } from './localTransport';
import { createWebPlatform } from './webPlatform';

declare const __APP_VERSION__: string;

// Called synchronously from a click handler, so the browser allows the popup.
function puterSignIn(): Promise<void> {
  const puter = defaultGetPuter();
  if (!puter?.auth?.signIn) return Promise.reject(new Error('Puter.js non caricato.'));
  return puter.auth.signIn().then(() => undefined);
}

async function boot(): Promise<void> {
  const baseUrl = new URL('./', document.baseURI).href;
  try {
    await navigator.storage?.persist?.();
  } catch {
    // ignore
  }
  let kv: KeyValueStore;
  let location = 'IndexedDB (questo browser)';
  try {
    kv = await openIdbStore();
  } catch {
    kv = new MemoryKeyValueStore();
    location = 'Memoria temporanea (IndexedDB non disponibile)';
  }
  const dbStorage = await BrowserDbStorage.create(kv, location);
  const platform = createWebPlatform({
    baseUrl,
    storage: window.localStorage,
    dbStorage,
    version: __APP_VERSION__,
  });
  const service = new BudgetService(platform);
  startUi(createLocalTransport(service, window.localStorage), { actions: { puterSignIn } });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void dbStorage.flush();
  });
}

boot().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  const root = document.getElementById('root');
  if (root) root.textContent = `Errore di avvio: ${message}`;
});
