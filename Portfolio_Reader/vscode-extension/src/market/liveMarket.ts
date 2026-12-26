/** Market data of one evaluation. The extension and the automatic job use it, so they select the same symbols. */
import type { BrokerSnapshot } from '../brokers/types';
import type { CsvTable } from '../core/csv';
import { yahooSymbol, type LiveMarket } from '../core/live';
import { optionQuoteSymbol, today } from '../core/options';
import { csvParts, portfolioSymbols } from '../core/portfolio';
import type { YahooClient } from './yahoo';

const ISIN = /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/;

/** Quotes, rates and ISIN tickers for the CSV symbols and the broker positions. */
export async function fetchMarket(input: {
  table: CsvTable; snapshots: readonly BrokerSnapshot[]; aliases: Readonly<Record<string, string>>;
  yahoo: Pick<YahooClient, 'ticker' | 'market'>; log: (line: string) => void;
  /** Tickers of an earlier run, for an ISIN search that fails. */
  known?: ReadonlyMap<string, string>;
}): Promise<{ market: LiveMarket; symbols: string[] }> {
  const { table, snapshots, aliases, yahoo, log, known } = input;
  for (const name of ['Symbol', 'Category']) {
    if (!table.columns.includes(name)) throw new Error(`Colonna '${name}' mancante nel portafoglio.`);
  }
  const positions = snapshots.flatMap((snapshot) => snapshot.positions);
  const isins = new Set([...positions.flatMap((position) => [position.isin, position.symbol]), ...portfolioSymbols(table)]
    .filter((value): value is string => value !== null && ISIN.test(value)));
  const tickers = new Map<string, string>();
  await Promise.all([...isins].map(async (isin) => {
    const ticker = (await yahoo.ticker(isin)) ?? known?.get(isin);
    if (ticker) tickers.set(isin, ticker);
  }));
  // An alias gives the ticker when Yahoo does not know the ISIN: the broker position keeps a price.
  for (const [symbol, isin] of Object.entries(aliases)) {
    if (ISIN.test(isin) && !ISIN.test(symbol) && !tickers.has(isin)) tickers.set(isin, symbol);
  }
  const symbols = [...new Set([...portfolioSymbols(table), ...positions.flatMap((position) => {
    const symbol = position.option ? optionQuoteSymbol(position, today()) : yahooSymbol(position, tickers);
    return symbol ? [symbol] : [];
  })])];
  const { quotes, rates } = await yahoo.market(
    symbols,
    log,
    positions.flatMap((position) => [position.currency, ...(position.price ? [position.price.currency] : [])]),
  );
  return { market: { parts: csvParts(table), snapshots, aliases, tickers, quotes, rates }, symbols };
}
