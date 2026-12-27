/** Live EUR prices from the public Bitpanda ticker. */
const URL_TICKER = 'https://api.bitpanda.com/v1/ticker';
const TTL_MS = 15 * 60_000;

export class BitpandaTicker {
  private cache: { at: number; prices: Map<string, number> } | null = null;

  constructor(
    private readonly fetchImpl: typeof fetch = (input, init) => fetch(input, init),
    private readonly now: () => number = Date.now,
  ) {}

  clear(): void { this.cache = null; }

  async prices(): Promise<Map<string, number>> {
    if (this.cache && this.now() - this.cache.at < TTL_MS) return this.cache.prices;
    const response = await this.fetchImpl(URL_TICKER, { signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`Bitpanda: HTTP ${response.status}`);
    const data = (await response.json()) as Record<string, { EUR?: unknown }>;
    const prices = new Map<string, number>();
    for (const [symbol, rates] of Object.entries(data)) {
      const price = Number(rates?.EUR);
      if (Number.isFinite(price) && price > 0) prices.set(symbol, price);
    }
    this.cache = { at: this.now(), prices };
    return prices;
  }
}
