import { describe, expect, it } from 'vitest';
import { GitHubRepo } from '../src/web/githubRepo';

const TOKEN = 'synthetic-token';
const answering = (status: number, headers: Record<string, string> = {}) =>
  new GitHubRepo(TOKEN, async () => new Response(`{"message":"${TOKEN}"}`, { status, headers }));
const put = (repo: GitHubRepo): Promise<string> => repo.put('My_Portfolio.csv', new Uint8Array([1]), 'm', 'sha');
const message = async (task: Promise<unknown>): Promise<string> => {
  const error = await task.then(() => null, (reason: Error) => reason);
  expect(error).not.toBeNull();
  expect(error!.message).not.toContain(TOKEN);
  return error!.message;
};

describe('GitHubRepo errors', () => {
  it('has one text for each case and never shows the token', async () => {
    expect(await message(answering(401).tree())).toBe('Token GitHub non valido o scaduto.');
    expect(await message(put(answering(403)))).toBe('Il token non può scrivere: serve Contents: Read and write.');
    expect(await message(answering(403, { 'x-ratelimit-remaining': '0' }).tree()))
      .toBe('Limite di richieste GitHub raggiunto: riprova più tardi.');
    expect(await message(answering(404).tree())).toBe('Repository non trovato: controlla l\'accesso del token.');
    for (const status of [409, 422]) {
      expect(await message(put(answering(status)))).toContain('Il file è cambiato su GitHub');
    }
    const timeout = new GitHubRepo(TOKEN, async () => { throw new DOMException(TOKEN, 'TimeoutError'); });
    expect(await message(put(timeout))).toContain('Esito del salvataggio sconosciuto');
  });
});
