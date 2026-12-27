/** Daily EUR bars from Yahoo Finance. */
import type { Bar } from '../core/ta';

const HOSTS = ['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com'];
const TTL_MS = 15 * 60_000;
const TIMEOUT_MS = 15_000;
const CONCURRENCY = 5;

interface ChartResult {
  meta?: { exchangeTimezoneName?: string };
  timestamp?: number[];
  indicators?: {
    quote?: { close?: (number | null)[]; high?: (number | null)[]; low?: (number | null)[]; volume?: (number | null)[] }[];
  };
}

export function toBars(result: ChartResult): Bar[] {
  const format = new Intl.DateTimeFormat('sv-SE', { timeZone: result.meta?.exchangeTimezoneName ?? 'UTC' });
  const quote = result.indicators?.quote?.[0];
  const bars = new Map<string, Bar>();
  (result.timestamp ?? []).forEach((timestamp, index) => {
    const close = quote?.close?.[index];
    if (typeof close !== 'number' || !Number.isFinite(close)) return;
    const date = format.format(new Date(timestamp * 1000));
    bars.set(date, {
      date, close,
      high: quote?.high?.[index] ?? NaN, low: quote?.low?.[index] ?? NaN, volume: quote?.volume?.[index] ?? 0,
    });
  });
  return [...bars.values()];
}

export class YahooClient {
  private readonly cache = new Map<string, { at: number; bars: Bar[] }>();
  private running = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(
    private readonly fetchImpl: typeof fetch = (input, init) => fetch(input, init),
    private readonly now: () => number = Date.now,
  ) {}

  clear(): void { this.cache.clear(); }

  private async json(path: string): Promise<unknown> {
    let failure = 'nessuna risposta';
    for (const host of HOSTS) {
      try {
        const response = await this.fetchImpl(host + path, {
          headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (response.ok) return (await response.json()) as unknown;
        failure = `HTTP ${response.status}`;
        if (response.status === 404) break;
      } catch (error) {
        failure = (error as Error).message;
      }
    }
    throw new Error(`Yahoo Finance: ${failure}`);
  }

  private async chart(ticker: string, query: string): Promise<ChartResult> {
    const data = (await this.json(`/v8/finance/chart/${encodeURIComponent(ticker)}?interval=1d&${query}`)) as
      { chart?: { result?: ChartResult[] | null } };
    const result = data.chart?.result?.[0];
    if (!result) throw new Error(`Nessun dato per ${ticker}`);
    return result;
  }

  /** All daily bars. `range=max` would give monthly bars. */
  async bars(symbol: string): Promise<Bar[]> {
    const cached = this.cache.get(symbol);
    if (cached && this.now() - cached.at < TTL_MS) return cached.bars;
    if (this.running >= CONCURRENCY) await new Promise<void>((resolve) => this.waiting.push(resolve));
    else this.running += 1;
    try {
      const result = await this.chart(`${symbol}-EUR`, `period1=0&period2=${Math.floor(this.now() / 1000)}`);
      const bars = toBars(result);
      this.cache.set(symbol, { at: this.now(), bars });
      return bars;
    } finally {
      // A waiting request takes over the slot.
      const next = this.waiting.shift();
      if (next) next();
      else this.running -= 1;
    }
  }
}
