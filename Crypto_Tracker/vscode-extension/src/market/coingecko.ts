/** 30-day volume from CoinGecko, for the AI report only. */
const BASE = 'https://api.coingecko.com/api/v3';

export interface Volume { current: number; average: number; source: string }

export async function coinVolume(
  symbol: string, apiKey: string | undefined, fetchImpl: typeof fetch = (input, init) => fetch(input, init),
): Promise<Volume> {
  const json = async (path: string): Promise<unknown> => {
    const response = await fetchImpl(BASE + path, {
      headers: { Accept: 'application/json', ...(apiKey ? { 'x-cg-demo-api-key': apiKey } : {}) },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`CoinGecko: HTTP ${response.status}`);
    return response.json();
  };
  const search = (await json(`/search?query=${encodeURIComponent(symbol)}`)) as { coins?: { id?: string }[] };
  const id = search.coins?.[0]?.id;
  if (!id) throw new Error('CoinGecko: moneta non trovata');
  const chart = (await json(`/coins/${encodeURIComponent(id)}/market_chart?vs_currency=eur&days=30&interval=daily`)) as
    { total_volumes?: [number, number][] };
  const volumes = (chart.total_volumes ?? []).map((item) => item[1]);
  if (volumes.length === 0) throw new Error('CoinGecko: volumi assenti');
  const window = volumes.slice(-20);
  return { current: volumes.at(-1)!, average: window.reduce((a, b) => a + b, 0) / window.length, source: `CoinGecko (${id})` };
}
