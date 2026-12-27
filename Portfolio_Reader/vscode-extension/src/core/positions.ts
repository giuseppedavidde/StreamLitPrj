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
  transfer?: boolean;        // securities moved in from another bank, or the cancellation of that row
  successor?: string;        // new ISIN of a split that changes the ISIN, on the old and the new rows
}

const ZERO = 1e-9;

/** A split with a new ISIN: the older movements go to the new ISIN with scaled quantities and the same cost. */
function applySplits(movements: readonly Movement[]): Movement[] {
  let list = [...movements];
  const splits = list.filter((item) => item.successor).sort((a, b) => a.date.localeCompare(b.date));
  for (const { successor, date } of splits) {
    const rows = list.filter((item) => item.successor === successor && item.date === date);
    const out = rows.filter((item) => item.instrument !== successor);
    const into = rows.filter((item) => item.instrument === successor);
    const sum = (items: Movement[]): number => items.reduce((total, item) => total + item.shares, 0);
    const old = out[0]?.instrument;
    if (old === undefined || into.length === 0 || out.some((item) => item.instrument !== old)) continue;
    const ratio = sum(into) / -sum(out);
    if (!(ratio > 0 && Number.isFinite(ratio))) continue;
    const { isin, symbol, name } = into[0]!;
    list = list.filter((item) => !rows.includes(item)).map((item) => (item.instrument === old && item.date <= date
      ? { ...item, instrument: successor!, isin, symbol, name, shares: item.shares * ratio } : item));
  }
  return list;
}

export function buildPositions(
  movements: readonly Movement[], openings: Readonly<Openings> = {},
): { positions: BrokerPosition[]; skipped: BrokerSnapshot['skipped'] } {
  const groups = new Map<string, Movement[]>();
  // Array sort is stable: movements of one date keep the input order.
  for (const movement of applySplits(movements).sort((a, b) => a.date.localeCompare(b.date))) {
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
    for (const [index, item] of items.entries()) {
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
      // A closed position starts again. A re-booking (neutral rows out and in on one date) does not close it.
      const rebooking = item.kind === 'neutral' && items[index + 1]?.date === item.date;
      if (!rebooking && Math.abs(shares) < ZERO) cost = 0;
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
