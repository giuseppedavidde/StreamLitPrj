import { PROVIDER_MODELS } from '../types';
import type { StreamingLlmClient } from './client';

export interface PuterChatChunk {
  type?: string;
  text?: string;
  message?: string;
}

export interface PuterLike {
  ai: {
    chat(
      messages: Array<{ role: string; content: string }>,
      options: Record<string, unknown>,
    ): Promise<unknown>;
    listModels?(provider?: string | null): Promise<Array<{ id?: string; name?: string }>>;
  };
  auth?: {
    isSignedIn?(): boolean | Promise<boolean>;
    signIn?(options?: Record<string, unknown>): Promise<unknown>;
  };
}

type GetPuter = () => PuterLike | undefined;

export function defaultGetPuter(): PuterLike | undefined {
  return (globalThis as { puter?: PuterLike }).puter;
}

export function extractPuterText(response: unknown): string {
  if (typeof response === 'string') return response;
  if (!response || typeof response !== 'object') return '';
  const record = response as Record<string, unknown>;
  const message = record.message;
  if (message && typeof message === 'object') {
    const content = (message as Record<string, unknown>).content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      return content
        .map((part) => {
          if (typeof part === 'string') return part;
          const text = (part as { text?: unknown } | null)?.text;
          return typeof text === 'string' ? text : '';
        })
        .join('');
    }
  }
  if (typeof record.text === 'string') return record.text;
  return '';
}

export function puterErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  if (error && typeof error === 'object') {
    const record = error as Record<string, unknown>;
    if (typeof record.message === 'string' && record.message) return record.message;
    const inner = record.error;
    if (inner && typeof inner === 'object') {
      const nested = (inner as Record<string, unknown>).message;
      if (typeof nested === 'string' && nested) return nested;
    }
    if (typeof record.code === 'string' && record.code) return record.code;
  }
  return 'errore sconosciuto';
}

export async function isPuterSignedIn(getPuter: GetPuter = defaultGetPuter): Promise<boolean> {
  const puter = getPuter();
  if (!puter?.auth?.isSignedIn) return false;
  try {
    return Boolean(await puter.auth.isSignedIn());
  } catch {
    return false;
  }
}

export async function listPuterModels(getPuter: GetPuter = defaultGetPuter): Promise<string[]> {
  const puter = getPuter();
  try {
    if (!puter?.ai.listModels) return PROVIDER_MODELS.puterjs;
    const models = await puter.ai.listModels();
    const ids = [
      ...new Set(
        (models ?? [])
          .map((model) => (model.id ?? '').trim())
          .filter((id) => id.length > 0),
      ),
    ].sort();
    return ids.length > 0 ? ids : PROVIDER_MODELS.puterjs;
  } catch {
    return PROVIDER_MODELS.puterjs;
  }
}

const NOT_LOADED =
  'Puter.js non caricato: controlla la connessione o i blocchi del browser.';

export class PuterJsProvider implements StreamingLlmClient {
  private readonly model: string;
  private readonly getPuter: GetPuter;
  private readonly timeoutMs: number;

  constructor(model: string, options: { getPuter?: GetPuter; timeoutMs?: number } = {}) {
    if (!model.trim()) throw new Error('Nessun modello configurato per puterjs.');
    this.model = model.trim();
    this.getPuter = options.getPuter ?? defaultGetPuter;
    this.timeoutMs = options.timeoutMs ?? 300_000;
  }

  async categorize(prompt: string): Promise<string> {
    const puter = this.getPuter();
    if (!puter) throw new Error(NOT_LOADED);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`puter: Timeout dopo ${Math.round(this.timeoutMs / 1000)}s`)),
          this.timeoutMs,
        );
      });
      const call = puter.ai.chat([{ role: 'user', content: prompt }], {
        model: this.model,
        temperature: 0.2,
      });
      const response = await Promise.race([call, timeout]);
      return extractPuterText(response);
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('puter: ')) throw error;
      throw new Error(`puter: ${puterErrorMessage(error)}`);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async *streamChat(system: string, user: string): AsyncGenerator<string> {
    const puter = this.getPuter();
    if (!puter) throw new Error(NOT_LOADED);
    let stream: AsyncIterable<PuterChatChunk>;
    try {
      stream = (await puter.ai.chat(
        [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        { model: this.model, stream: true, temperature: 0.3 },
      )) as AsyncIterable<PuterChatChunk>;
    } catch (error) {
      throw new Error(`puter: ${puterErrorMessage(error)}`);
    }
    for await (const chunk of stream) {
      if (chunk.type === 'error') throw new Error(`puter: ${chunk.message ?? 'errore sconosciuto'}`);
      if (typeof chunk.text === 'string' && chunk.text) yield chunk.text;
    }
  }
}
