import { describe, expect, it } from 'vitest';
import { GitHubError, GitHubFile } from '../src/github';

const TOKEN = 'synthetic-token-value';
const calls: { url: string; init: RequestInit }[] = [];
const file = (status: number, body: unknown = {}, headers: Record<string, string> = {}, token: string | undefined = TOKEN) =>
  new GitHubFile({
    repository: 'owner/repo', path: 'dir/My file.csv', token: () => token,
    fetch: (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(body), { status, headers });
    }) as unknown as typeof fetch,
  });
const base64 = (text: string) => Buffer.from(text, 'utf8').toString('base64');

describe('GitHubFile', () => {
  it('reads UTF-8 text and keeps the BOM', async () => {
    calls.length = 0;
    const text = '\uFEFFSymbol;Name\nBTC;Città €\n';
    await expect(file(200, { sha: 's1', encoding: 'base64', content: base64(text) }).get()).resolves.toEqual({ sha: 's1', text });
    expect(calls[0]!.url).toBe('https://api.github.com/repos/owner/repo/contents/dir/My%20file.csv');
    expect(calls[0]!.init.cache).toBe('no-store');
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
  });

  it('writes with the sha', async () => {
    calls.length = 0;
    await expect(file(200, { content: { sha: 's2' } }).put('à', 's1', 'msg')).resolves.toBe('s2');
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({ message: 'msg', content: base64('à'), sha: 's1' });
    calls.length = 0;
    await expect(file(200).put('x', '', 'msg')).rejects.toBeInstanceOf(GitHubError);
    expect(calls).toHaveLength(0);
  });

  const cases: [number, Record<string, string>, string][] = [
    [401, {}, 'badToken'], [403, { 'x-ratelimit-remaining': '0' }, 'rateLimit'], [429, { 'retry-after': '5' }, 'rateLimit'],
    [403, {}, 'forbidden'], [404, {}, 'notFound'], [409, {}, 'conflict'], [502, {}, 'network'],
  ];
  it.each(cases)('maps status %i %j to %s without the token', async (status, headers, kind) => {
    const error = await file(status, { message: TOKEN }, headers).get().catch((e) => e);
    expect(error.kind).toBe(kind);
    expect(JSON.stringify([error.message, error.stack, error])).not.toContain(TOKEN);
  });

  it('handles a missing token and a network failure', async () => {
    calls.length = 0;
    const none = await file(200, {}, {}, '').get().catch((e) => e);
    expect(none.kind).toBe('noToken');
    expect(calls).toHaveLength(0);
    const down = new GitHubFile({
      repository: 'o/r', path: 'a.csv', token: () => TOKEN,
      fetch: (async () => { throw new Error(`failed with ${TOKEN}`); }) as unknown as typeof fetch,
    });
    const error = await down.get().catch((e) => e);
    expect(error.kind).toBe('network');
    expect(error.message).not.toContain(TOKEN);
    expect(error.cause).toBeUndefined();
  });
});
