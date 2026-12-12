import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PuterJsProvider,
  defaultGetPuter,
  extractPuterText,
  isPuterSignedIn,
  listPuterModels,
  puterErrorMessage,
  type PuterLike,
} from '../src/ai/puterjs';
import { PROVIDER_MODELS } from '../src/types';

function fake(chat: PuterLike['ai']['chat'], extra: Partial<PuterLike> = {}): PuterLike {
  return { ai: { chat }, ...extra };
}

afterEach(() => {
  delete (globalThis as { puter?: unknown }).puter;
});

describe('PuterJsProvider', () => {
  it('sends one user message and returns string content', async () => {
    const chat = vi.fn(async () => ({ message: { content: 'ok' } }));
    const provider = new PuterJsProvider('m1', { getPuter: () => fake(chat) });
    await expect(provider.categorize('hello')).resolves.toBe('ok');
    expect(chat).toHaveBeenCalledWith([{ role: 'user', content: 'hello' }], {
      model: 'm1',
      temperature: 0.2,
    });
  });

  it('joins array parts of the content', async () => {
    const chat = async () => ({ message: { content: [{ text: 'a' }, { text: 'b' }] } });
    const provider = new PuterJsProvider('m', { getPuter: () => fake(chat) });
    await expect(provider.categorize('x')).resolves.toBe('ab');
  });

  it('throws when Puter.js is not loaded', async () => {
    const provider = new PuterJsProvider('m', { getPuter: () => undefined });
    await expect(provider.categorize('x')).rejects.toThrow('Puter.js non caricato');
  });

  it('converts a rejected object to an Error', async () => {
    const chat = async () => {
      throw { message: 'popup_blocked', code: 'x' };
    };
    const provider = new PuterJsProvider('m', { getPuter: () => fake(chat) });
    await expect(provider.categorize('x')).rejects.toThrow('puter: popup_blocked');
  });

  it('throws a timeout error', async () => {
    const chat = () => new Promise<unknown>(() => undefined);
    const provider = new PuterJsProvider('m', { getPuter: () => fake(chat), timeoutMs: 10 });
    await expect(provider.categorize('x')).rejects.toThrow('Timeout');
  });

  it('streams only text chunks and throws on an error chunk', async () => {
    async function* ok() {
      yield { type: 'text', text: 'a' };
      yield { type: 'other' };
      yield { type: 'text', text: 'b' };
    }
    const good = new PuterJsProvider('m', { getPuter: () => fake(async () => ok()) });
    const parts: string[] = [];
    for await (const part of good.streamChat('s', 'u')) parts.push(part);
    expect(parts).toEqual(['a', 'b']);

    async function* bad() {
      yield { type: 'text', text: 'a' };
      yield { type: 'error', message: 'boom' };
    }
    const failing = new PuterJsProvider('m', { getPuter: () => fake(async () => bad()) });
    await expect(
      (async () => {
        for await (const part of failing.streamChat('s', 'u')) void part;
      })(),
    ).rejects.toThrow('puter: boom');
  });

  it('rejects an empty model', () => {
    expect(() => new PuterJsProvider('')).toThrow('Nessun modello');
  });

  it('reads the global puter object', () => {
    expect(defaultGetPuter()).toBeUndefined();
    const puter = fake(async () => '');
    (globalThis as { puter?: PuterLike }).puter = puter;
    expect(defaultGetPuter()).toBe(puter);
  });
});

describe('puter helpers', () => {
  it('extracts text from several shapes', () => {
    expect(extractPuterText('x')).toBe('x');
    expect(extractPuterText({ text: 't' })).toBe('t');
    expect(extractPuterText(null)).toBe('');
  });

  it('builds error messages', () => {
    expect(puterErrorMessage(new Error('e'))).toBe('e');
    expect(puterErrorMessage('s')).toBe('s');
    expect(puterErrorMessage({ error: { message: 'n' } })).toBe('n');
    expect(puterErrorMessage({ code: 'c' })).toBe('c');
    expect(puterErrorMessage(undefined)).toBe('errore sconosciuto');
  });

  it('checks sign-in with a sync and an async function', async () => {
    const chat = async () => '';
    expect(await isPuterSignedIn(() => fake(chat, { auth: { isSignedIn: () => true } }))).toBe(true);
    expect(
      await isPuterSignedIn(() => fake(chat, { auth: { isSignedIn: async () => false } })),
    ).toBe(false);
    expect(await isPuterSignedIn(() => fake(chat))).toBe(false);
  });

  it('lists sorted unique model ids and falls back on error', async () => {
    const chat = async () => '';
    const listed = fake(chat);
    listed.ai.listModels = async () => [{ id: 'b' }, { id: 'a' }, { id: 'b' }, { id: '' }];
    expect(await listPuterModels(() => listed)).toEqual(['a', 'b']);
    const failing = fake(chat);
    failing.ai.listModels = async () => {
      throw new Error('x');
    };
    expect(await listPuterModels(() => failing)).toEqual(PROVIDER_MODELS.puterjs);
  });
});
