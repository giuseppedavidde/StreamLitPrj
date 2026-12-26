/** Synthetic broker service: records each request. */
import type { BrokerDeps } from '../src/brokers/types';

export function brokerFake(
  answer: (url: URL) => [status: number, body: unknown], depositCosts: Record<string, number> = {},
) {
  const calls: { url: URL; method: string | undefined; headers: Record<string, string> }[] = [];
  const deps: BrokerDeps = {
    fetch: (async (input: unknown, init?: RequestInit) => {
      const url = new URL(String(input));
      calls.push({ url, method: init?.method, headers: (init?.headers ?? {}) as Record<string, string> });
      const [status, body] = answer(url);
      return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
    }) as typeof fetch,
    now: () => new Date('2026-03-10T12:00:00Z'),
    wait: async () => undefined,
    depositCosts,
  };
  return { deps, calls };
}
