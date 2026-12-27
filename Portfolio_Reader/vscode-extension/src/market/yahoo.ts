import type { Bar } from '../core/history';
import type { Quote } from '../core/portfolio';

const HOSTS = ['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com'];
const QUOTE_TTL_MS = 15 * 60_000;
const TIMEOUT_MS = 15_000;
const CONCURRENCY = 5;
const ISIN = /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/;

interface ChartResult {
  meta?: { currency?: string; exchangeTimezoneName?: string; instrumentType?: string };
  timestamp?: number[];
  indicators?: { quote?: { close?: (number | null)[]; volume?: (number | null)[] }[]; adjclose?: { adjclose?: (number | null)[] }[] };
}

/** Uses the dividend-adjusted close, as yfinance does. */
export function toBars(result: ChartResult): Bar[] {
  const format = new Intl.DateTimeFormat('sv-SE', { timeZone: result.meta?.exchangeTimezoneName ?? 'UTC' });
  const quote = result.indicators?.quote?.[0];
  const closes = result.indicators?.adjclose?.[0]?.adjclose ?? quote?.close ?? [];
  const bars = new Map<string, Bar>();
  (result.timestamp ?? []).forEach((timestamp, index) => {
    const close = closes[index];
    if (typeof close !== 'number' || !Number.isFinite(close)) return;
    const date = format.format(new Date(timestamp * 1000));
    bars.set(date, { date, close, volume: quote?.volume?.[index] ?? 0 });
  });
  return [...bars.values()];
}

export class YahooClient {
  private readonly quotes = new Map<string, { at: number; quote: Quote }>();
  private readonly isins = new Map<string, string>();

  constructor(
    private readonly fetchImpl: typeof fetch = (input, init) => fetch(input, init),
    private readonly now: () => number = Date.now,
  ) {}

  clear(): void { this.quotes.clear(); }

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

  private async resolve(symbol: string): Promise<string> {
    if (!ISIN.test(symbol)) return symbol;
    const cached = this.isins.get(symbol);
    if (cached) return cached;
    const data = (await this.json(`/v1/finance/search?q=${encodeURIComponent(symbol)}&quotesCount=1&newsCount=0`)) as { quotes?: { symbol?: string }[] };
    const ticker = data.quotes?.[0]?.symbol;
    if (!ticker) throw new Error(`ISIN non trovato: ${symbol}`);
    this.isins.set(symbol, ticker);
    return ticker;
  }

  private async chart(symbol: string, query: string): Promise<ChartResult> {
    const ticker = await this.resolve(symbol);
    const data = (await this.json(`/v8/finance/chart/${encodeURIComponent(ticker)}?interval=1d&${query}`)) as { chart?: { result?: ChartResult[] | null } };
    const result = data.chart?.result?.[0];
    if (!result) throw new Error(`Nessun dato per ${symbol}`);
    return result;
  }

  async quote(symbol: string): Promise<Quote> {
    const cached = this.quotes.get(symbol);
    if (cached && this.now() - cached.at < QUOTE_TTL_MS) return cached.quote;
    const result = await this.chart(symbol, 'range=5d');
    const last = toBars(result).at(-1);
    const currency = result.meta?.currency;
    if (!last || !currency) throw new Error(`Nessun prezzo per ${symbol}`);
    const type = result.meta?.instrumentType;
    const quote = { price: last.close, currency, date: last.date, ...(type ? { type } : {}) };
    this.quotes.set(symbol, { at: this.now(), quote });
    return quote;
  }

  /** Yahoo ticker of an ISIN, or null. */
  async ticker(isin: string): Promise<string | null> {
    try {
      return await this.resolve(isin);
    } catch {
      return null;
    }
  }

  /** Symbols and currencies without data stay out of the result. */
  async market(symbols: readonly string[], log: (line: string) => void, currencies: readonly string[] = []): Promise<{ quotes: Map<string, Quote>; rates: Record<string, number> }> {
    const quotes = new Map<string, Quote>();
    const queue = [...new Set(symbols)];
    const worker = async (): Promise<void> => {
      for (let symbol = queue.shift(); symbol !== undefined; symbol = queue.shift()) {
        try { quotes.set(symbol, await this.quote(symbol)); }
        catch (error) { log(`[prezzo] ${symbol}: ${(error as Error).message}`); }
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    const rates: Record<string, number> = { EUR: 1 };
    for (const currency of new Set(['USD', ...[...quotes.values()].map((quote) => quote.currency), ...currencies])) {
      if (currency in rates) continue;
      // Yahoo quotes London in pence (GBp).
      const base = currency === 'GBp' ? 'GBP' : currency;
      try {
        const rate = (await this.quote(`${base}EUR=X`)).price;
        rates[currency] = currency === 'GBp' ? rate / 100 : rate;
      } catch (error) { log(`[cambio] ${currency}: ${(error as Error).message}`); }
    }
    return { quotes, rates };
  }

  async history(symbol: string, start: string, end: string): Promise<{ bars: Bar[]; currency: string }> {
    // One extra day on each side covers the exchange time zone. The local date then selects the bars.
    const from = Date.parse(`${start}T00:00:00Z`) / 1000 - 86_400;
    const to = Date.parse(`${end}T00:00:00Z`) / 1000 + 2 * 86_400;
    const result = await this.chart(symbol, `period1=${from}&period2=${to}`);
    return { bars: toBars(result).filter((bar) => bar.date >= start && bar.date <= end), currency: result.meta?.currency ?? '' };
  }
}
