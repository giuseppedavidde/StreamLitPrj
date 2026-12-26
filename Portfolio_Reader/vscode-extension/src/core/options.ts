/** Value of option contracts. A short contract has a negative value and a negative cost. Pure functions. */
import type { BrokerId, BrokerPosition, BrokerSnapshot, OptionDetails } from '../brokers/types';
import type { Quote } from './portfolio';

const DAY_MS = 86_400_000;
const OCC = /^[A-Z]{1,6}\d{6}[CP]\d{8}$/;

/** Local ISO date. */
export const today = (): string => new Date().toLocaleDateString('sv-SE');

/** Amounts are in EUR. `price` is in `currency`, for one unit of the underlying. */
export interface EvaluatedOption extends OptionDetails {
  symbol: string; label: string; broker: BrokerId; contracts: number; currency: string;
  daysToExpiry: number; expired: boolean;
  price: number | null; priceDate: string | null; priceSource: 'broker' | 'yahoo' | null;
  invested: number | null; value: number | null; gain: number | null; gainPct: number | null;
}

/** Yahoo knows only standard US contracts that are still open. */
export function optionQuoteSymbol(position: BrokerPosition, date: string): string | null {
  const { option } = position;
  return option && option.expiry >= date && option.multiplier === 100 && position.currency === 'USD'
    && OCC.test(position.symbol) ? position.symbol : null;
}

export function evaluateOptions(
  snapshots: readonly BrokerSnapshot[], quotes: ReadonlyMap<string, Quote>,
  rates: Readonly<Record<string, number>>, date: string,
): EvaluatedOption[] {
  const known = (value: number): number | null => (Number.isFinite(value) ? value : null);
  const result: EvaluatedOption[] = [];
  for (const snapshot of snapshots) {
    for (const position of snapshot.positions) {
      const { option } = position;
      if (!option) continue;
      const symbol = optionQuoteSymbol(position, date);
      const quote = symbol ? quotes.get(symbol) : undefined;
      const flexDate = position.price?.date ?? snapshot.asOf ?? '';
      // A last trade can be old. It replaces the broker price only if its day is later.
      const yahoo = quote?.date !== undefined && quote.currency === position.currency
        && (!position.price || quote.date > flexDate);
      const price = yahoo ? quote!.price : position.price?.value ?? null;
      const rate = rates[position.currency] ?? NaN;
      const value = price === null ? NaN : price * option.multiplier * position.shares * rate;
      const invested = position.invested === null ? NaN : position.invested * rate;
      const gain = value - invested;
      const [year, month, day] = option.expiry.split('-');
      result.push({
        ...option, symbol: position.symbol, broker: snapshot.broker, contracts: position.shares, currency: position.currency,
        label: `${option.underlying} ${option.right === 'C' ? 'Call' : 'Put'} ${option.strike.toLocaleString('it-IT')} ${day}/${month}/${year}`,
        daysToExpiry: Math.round((Date.parse(option.expiry) - Date.parse(date)) / DAY_MS),
        expired: option.expiry < date,
        price, priceDate: price === null ? null : yahoo ? quote!.date! : flexDate || null,
        priceSource: price === null ? null : yahoo ? 'yahoo' : 'broker',
        invested: known(invested), value: known(value), gain: known(gain),
        gainPct: invested === 0 ? null : known((gain / Math.abs(invested)) * 100),
      });
    }
  }
  return result.sort((a, b) => a.expiry.localeCompare(b.expiry)
    || a.underlying.localeCompare(b.underlying) || a.strike - b.strike);
}
