/** GET only. Errors never contain a URL, a key or a response body. */
import type { BrokerDeps } from './types';

const TIMEOUT_MS = 30_000;

export async function get(
  deps: BrokerDeps, name: string, url: string, headers: Record<string, string>, messages: Record<number, string> = {},
): Promise<string> {
  if (!url.startsWith('https://')) throw new Error(`${name}: richiesta non sicura.`);
  let response: Response;
  let text: string;
  try {
    response = await deps.fetch(url, { method: 'GET', headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    text = await response.text();
  } catch {
    throw new Error(`${name}: errore di rete o tempo scaduto.`);
  }
  if (!response.ok) throw new Error(messages[response.status] ?? `${name}: errore HTTP ${response.status}.`);
  return text;
}

/** JSON keys in lower case, so that the letter case of the service does not matter. */
export function lowerKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(lowerKeys);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key.toLowerCase(), lowerKeys(item)]));
}

export type Json = Record<string, unknown>;

export function parseJson(name: string, text: string): Json {
  try {
    const data = lowerKeys(JSON.parse(text));
    if (data !== null && typeof data === 'object') return data as Json;
  } catch {
    // same error below
  }
  throw new Error(`${name}: risposta non valida.`);
}

export function list(name: string, value: unknown, field: string): Json[] {
  if (!Array.isArray(value)) throw new Error(`${name}: manca l'elenco "${field}" nella risposta.`);
  return value as Json[];
}

export function num(name: string, value: unknown, field: string): number {
  const result = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  if (!Number.isFinite(result)) throw new Error(`${name}: valore non valido nel campo "${field}".`);
  return result;
}

export function chunks<T>(items: readonly T[], size: number): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size) result.push(items.slice(i, i + size));
  return result;
}
