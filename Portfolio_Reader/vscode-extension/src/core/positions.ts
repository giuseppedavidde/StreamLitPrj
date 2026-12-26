/** Pure ledger: movements from an import become open positions. */
import type { BrokerPosition, BrokerSnapshot, Openings } from '../brokers/types';

export interface Movement {
  key: string;
  date: string;              // ISO date or date-time
  instrument: string;        // ISIN, or BTC-EUR for crypto
  isin: string | null;
  symbol: string;
  name: string;
  category: string;
  shares: number;            // signed
  kind: 'buy' | 'sell' | 'reward' | 'neutral' | 'unknown';
  cost: number | null;       // cost of a buy, positive
  currency: string;
  issue: string | null;
}

const ZERO = 1e-9;

export function buildPositions(
  movements: readonly Movement[], openings: Readonly<Openings> = {},
): { positions: BrokerPosition[]; skipped: BrokerSnapshot['skipped'] } {
  const groups = new Map<string, Movement[]>();
  // Array sort is stable: movements of one date keep the input order.
  for (const movement of [...movements].sort((a, b) => a.date.localeCompare(b.date))) {
    const group = groups.get(movement.instrument);
    if (group) group.push(movement);
    else groups.set(movement.instrument, [movement]);
  }
  const positions: BrokerPosition[] = [];
  const skipped: BrokerSnapshot['skipped'] = [];
  for (const [instrument, items] of groups) {
    const opening = openings[instrument];
    let shares = opening?.shares ?? 0;
    let cost: number | null = opening?.invested ?? 0;
    const currencies = new Set<string>(opening ? ['EUR'] : []);
    const issues = new Set<string>();
    let incomplete = false;
    for (const item of items) {
      if (item.issue) issues.add(item.issue);
      if (item.kind === 'buy') {
        currencies.add(item.currency);
        cost = cost === null || item.cost === null ? null : cost + item.cost;
      } else if (item.kind === 'sell' && cost !== null) {
        cost = shares > ZERO ? cost - cost * Math.min(1, Math.abs(item.shares) / shares) : 0;
      } else if (item.kind === 'unknown' && !item.issue) {
        issues.add('Operazione da verificare');
      }
      shares += item.shares;
      if (shares < -ZERO) incomplete = true;
      if (Math.abs(shares) < ZERO) cost = 0; // a closed position starts again
    }
    if (incomplete) issues.add('Storico incompleto');
    if (currencies.size > 1) {
      cost = null;
      issues.add('Costo in più valute');
    }
    const last = items[items.length - 1]!;
    if (shares < -ZERO) {
      skipped.push({ label: last.name || instrument, reason: 'Storico incompleto: quantità negativa', instrument });
      continue;
    }
    if (shares < ZERO) continue;
    positions.push({
      symbol: last.symbol, isin: last.isin, name: last.name, category: last.category, shares,
      currency: [...currencies][0] ?? 'EUR', invested: cost, price: null, priceSource: 'yahoo',
      issue: [...issues].join('. ') || null,
    });
  }
  return { positions, skipped };
}
