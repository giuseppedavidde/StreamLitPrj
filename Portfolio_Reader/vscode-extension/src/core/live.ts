/** The live view: broker snapshots, plus the CSV parts that no snapshot replaces. Pure functions. */
import { BROKER_IDS, type Assignments, type BrokerId, type BrokerPosition, type BrokerSnapshot, type Owner } from '../brokers/types';
import { cryptoSymbol } from '../importers/common';
import type { CsvPart, EvaluatedRow, Quote } from './portfolio';
import { groupParts, partKey, shareTolerance, splitShares } from './split';

const ISIN = /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/;
type Aliases = Readonly<Record<string, string>>;
type Tickers = ReadonlyMap<string, string>;

const COLUMN_BROKER = {
  'Trade Republic': 'traderepublic', Flatex: 'flatex', IBKR: 'ibkr', Bitpanda: 'bitpanda', eToro: 'etoro',
} as const;
/** The broker of a CSV column. Null: the shares have no known broker. */
export const columnBroker = (part: CsvPart['part']): BrokerId | null =>
  (part === 'Others' || part === 'unassigned' ? null : COLUMN_BROKER[part]);

export interface LiveMarket {
  parts: readonly CsvPart[];
  snapshots: readonly BrokerSnapshot[];
  aliases: Aliases;
  tickers: Tickers;
  quotes: ReadonlyMap<string, Quote>;
  rates: Readonly<Record<string, number>>;
}

/** Where the shares of one CSV part without a broker column are. */
export interface Allocation {
  symbol: string;
  part: 'Others' | 'unassigned';
  shares: number;
  manual: [Owner, number][];   // saved by the user, first precedence
  auto: [BrokerId, number][];  // found in the broker data
  free: number;                // no owner
  excess: number;              // manual quantity above the CSV shares
  rest: number;                // still counted from the CSV
}

/** Yahoo symbol of a position. */
export function yahooSymbol(position: BrokerPosition, tickers: Tickers): string {
  if (ISIN.test(position.symbol)) return tickers.get(position.symbol) ?? position.symbol;
  return position.symbol.replace(/^([A-Z]+)[./ ]([AB])$/, '$1-$2'); // Yahoo writes BRK.B as BRK-B
}

/** Brokers and old CSV rows call many ETFs `Stock`. The market data knows the type. */
export function instrumentCategory(category: string, types: readonly (string | undefined)[]): string {
  return (category === 'Stock' || category === 'Altro') && types.includes('ETF') ? 'ETF' : category;
}

/** One spelling for each symbol: `BRK.B` is `BRK-B`, and a crypto always has the pair with EUR. */
export function canonical(symbol: string, category: string): string {
  const text = symbol.trim().toUpperCase();
  const crypto = cryptoSymbol(text);
  if (crypto) return crypto;
  const pair = /^([A-Z0-9]+)-(?:EUR|USD|USDT)$/.exec(text);
  if (pair) return `${pair[1]}-EUR`;
  if (category.trim().toLowerCase() === 'crypto' && /^[A-Z0-9]+$/.test(text)) return `${text}-EUR`;
  return text.replace(/^([A-Z]+)[./ ]([AB])$/, '$1-$2');
}

const LISTED = /^([A-Z0-9-]+)\.[A-Z]{1,3}$/;
const SAME_PRICE = 0.02;

/** Group keys. A false match loses shares, so the text before the dot is not enough without an equal price. */
export function keys({ parts, snapshots, aliases, tickers, quotes, rates }: LiveMarket) {
  const eur = (price: { value: number; currency: string } | null): number =>
    price ? price.value * (rates[price.currency] ?? NaN) : NaN;
  const quoted = (symbol: string): number => {
    const quote = quotes.get(symbol);
    return quote ? eur({ value: quote.price, currency: quote.currency }) : NaN;
  };
  const known = new Map<string, string>();
  for (const [isin, ticker] of tickers) known.set(canonical(ticker, ''), isin);
  const positions = snapshots.flatMap(({ broker, positions: own }) =>
    own.filter((item) => !item.option).map((item) => ({ broker, item })));
  for (const { item } of positions) if (item.isin) known.set(canonical(item.symbol, item.category), item.isin);

  const position = (broker: BrokerId, item: BrokerPosition): string => {
    if (item.isin) return item.isin;
    const text = canonical(item.symbol, item.category);
    if (item.category !== 'Crypto') {
      // A Bitpanda code is not a Yahoo symbol.
      if (broker === 'bitpanda') return `${broker}:${text}`;
      // A very different price means another instrument with the same code. NaN passes.
      const ratio = eur(item.price) / (quoted(text) || quoted(item.symbol));
      if (ratio < 0.5 || ratio > 2) return `${broker}:${text}`;
    }
    return known.get(text) ?? text;
  };
  const csvText = (part: Pick<CsvPart, 'symbol' | 'category'>): string =>
    canonical(aliases[part.symbol] ?? part.symbol, part.category);

  // One instrument on two exchanges: same base, both with a suffix, same price in EUR.
  const direct = new Set(positions.map(({ broker, item }) => position(broker, item)));
  const links = new Map<string, string>();
  for (const part of parts) {
    const text = csvText(part);
    const base = LISTED.exec(text)?.[1];
    if (!base || known.has(text) || direct.has(text)) continue;
    const found = new Set<string>();
    for (const { broker, item } of positions) {
      const symbol = yahooSymbol(item, tickers);
      if (LISTED.exec(canonical(symbol, item.category))?.[1] !== base) continue;
      if (Math.abs(quoted(symbol) / quoted(part.symbol) - 1) <= SAME_PRICE) found.add(position(broker, item));
    }
    if (found.size === 1) links.set(text, [...found][0]!);
  }
  return {
    position,
    csv: (part: Pick<CsvPart, 'symbol' | 'category'>): string => {
      const text = csvText(part);
      return known.get(text) ?? links.get(text) ?? text;
    },
  };
}

/** Finds the owner of the CSV shares without a broker column. No broker share is used two times. */
export function allocate(market: LiveMarket, assignments: Assignments): Allocation[] {
  const key = keys(market);
  const capacity = new Map<string, number>();
  for (const { broker, positions } of market.snapshots) {
    for (const position of positions) {
      if (position.option) continue;
      const slot = `${broker}|${key.position(broker, position)}`;
      capacity.set(slot, (capacity.get(slot) ?? 0) + position.shares);
    }
  }
  const left = (owner: Owner, id: string): number => Math.max(0, capacity.get(`${owner}|${id}`) ?? 0);
  const take = (owner: Owner, id: string, quantity: number): number => {
    const available = left(owner, id);
    // Almost equal: the broker quantity wins, and no fraction stays.
    const used = Math.abs(available - quantity) <= shareTolerance(quantity) ? available : Math.min(available, quantity);
    if (used > 0) capacity.set(`${owner}|${id}`, available - used);
    return used;
  };
  const present = new Set<Owner>(market.snapshots.map((snapshot) => snapshot.broker));
  const open: { item: Allocation; id: string }[] = [];
  const groups = groupParts(market.parts);
  // 1. The broker columns of the CSV.
  for (const part of groups) {
    const broker = columnBroker(part.part);
    if (broker) take(broker, key.csv(part), part.shares);
  }
  // 2. The manual quantities.
  for (const part of groups) {
    if ((part.part !== 'Others' && part.part !== 'unassigned') || !(part.shares > 0)) continue;
    const id = key.csv(part);
    const { owners, free, excess } = splitShares(assignments[part.symbol]?.[part.part], part.shares);
    for (const [owner, quantity] of owners) take(owner, id, quantity);
    open.push({
      id, item: { symbol: part.symbol, part: part.part, shares: part.shares, manual: owners, auto: [], free, excess, rest: 0 },
    });
  }
  // 3. The broker data. An equal quantity comes first, then the largest one.
  for (const { item, id } of open) {
    const dust = shareTolerance(item.shares);
    const equal = (quantity: number): number => Number(Math.abs(quantity - item.free) <= dust);
    const holders = BROKER_IDS.map((broker) => ({ broker, quantity: left(broker, id) }))
      .filter(({ quantity }) => quantity > dust)
      .sort((a, b) => equal(b.quantity) - equal(a.quantity) || b.quantity - a.quantity);
    for (const { broker } of holders) {
      if (item.free === 0) break;
      const used = take(broker, id, item.free);
      item.auto.push([broker, used]);
      item.free = item.free - used <= dust ? 0 : item.free - used;
    }
    item.rest = item.manual.reduce((sum, [owner, quantity]) => (present.has(owner) ? sum : sum + quantity), item.free);
  }
  return open.map(({ item }) => item);
}

export function remainingParts(
  parts: readonly CsvPart[], allocations: readonly Allocation[], snapshots: readonly BrokerSnapshot[],
): CsvPart[] {
  const present = new Set<string>(snapshots.map((snapshot) => snapshot.broker));
  const ratios = new Map(allocations.map((item) => [partKey(item), Math.min(1, item.rest / item.shares)]));
  return parts.flatMap((part) => {
    const broker = columnBroker(part.part);
    const ratio = broker ? Number(!present.has(broker)) : ratios.get(partKey(part)) ?? 1;
    if (ratio === 1) return [part];
    // The cost goes down in the same proportion as the shares.
    return ratio === 0 ? [] : [{
      ...part, shares: part.shares * ratio, investedUsd: part.investedUsd * ratio, investedEur: part.investedEur * ratio,
    }];
  });
}

/** Quantity of each CSV symbol in each snapshot. Information only: no total uses it. */
export function heldShares(market: LiveMarket): Record<string, Partial<Record<BrokerId, number>>> {
  const key = keys(market);
  return Object.fromEntries(market.parts.map((part) => {
    const held: Partial<Record<BrokerId, number>> = {};
    for (const { broker, positions } of market.snapshots) {
      for (const position of positions) {
        if (position.option || key.position(broker, position) !== key.csv(part)) continue;
        held[broker] = (held[broker] ?? 0) + position.shares;
      }
    }
    return [part.symbol, held];
  }));
}

interface Holding {
  symbol: string; category: string; fromCsv: boolean;
  shares: number; invested: number; priceEur: number; priceUsd: number; type?: string;
}

export function evaluateLive(
  parts: readonly CsvPart[], snapshots: readonly BrokerSnapshot[], aliases: Aliases, tickers: Tickers,
  quotes: ReadonlyMap<string, Quote>, rates: Readonly<Record<string, number>>,
): EvaluatedRow[] {
  const known = (value: number): number | null => (Number.isFinite(value) ? value : null);
  const usd = rates.USD ?? NaN;
  const rate = (currency: string): number => rates[currency] ?? NaN;
  const priced = (amount: number | undefined, currency: string | undefined): { priceEur: number; priceUsd: number } => {
    if (amount === undefined || currency === undefined) return { priceEur: NaN, priceUsd: NaN };
    const priceEur = amount * rate(currency);
    return { priceEur, priceUsd: currency === 'USD' ? amount : priceEur / usd };
  };
  const key = keys({ parts, snapshots, aliases, tickers, quotes, rates });
  const groups = new Map<string, Holding[]>();
  const add = (group: string, holding: Holding): void => {
    const list = groups.get(group);
    if (list) list.push(holding);
    else groups.set(group, [holding]);
  };
  for (const part of parts) {
    const quote = quotes.get(part.symbol);
    add(key.csv(part), {
      symbol: part.symbol, category: part.category, fromCsv: true, shares: part.shares,
      invested: part.investedEur + (part.investedUsd ? part.investedUsd * usd : 0),
      type: quote?.type, ...priced(quote?.price, quote?.currency),
    });
  }
  for (const snapshot of snapshots) {
    for (const position of snapshot.positions) {
      if (position.option) continue;
      const quote = quotes.get(yahooSymbol(position, tickers)) ?? quotes.get(position.symbol);
      const market = priced(quote?.price, quote?.currency);
      const broker = priced(position.price?.value, position.price?.currency);
      const [first, second] = position.priceSource === 'broker' ? [broker, market] : [market, broker];
      add(key.position(snapshot.broker, position), {
        symbol: yahooSymbol(position, tickers), type: quote?.type,
        category: position.category, fromCsv: false, shares: position.shares,
        invested: position.invested === null ? NaN : position.invested * rate(position.currency),
        ...(Number.isFinite(first.priceEur) ? first : second),
      });
    }
  }
  return [...groups.values()].map((holdings) => {
    const main = holdings.find((holding) => holding.fromCsv) ?? holdings[0]!;
    const sum = (read: (holding: Holding) => number): number => holdings.reduce((total, holding) => total + read(holding), 0);
    const shares = sum((holding) => holding.shares);
    const invested = sum((holding) => holding.invested);
    // One missing price makes the value unknown (NaN stays NaN in a sum).
    const value = sum((holding) => (holding.shares ? holding.shares * holding.priceEur : 0));
    const held = holdings.filter((holding) => holding.shares !== 0);
    const same = held.every((holding) => Object.is(holding.priceEur, held[0]!.priceEur));
    const one = held[0] ?? main;
    const units = sum((holding) => Math.abs(holding.shares));
    const mean = sum((holding) => (holding.shares ? Math.abs(holding.shares) * holding.priceEur : 0)) / units;
    const priceEur = same ? one.priceEur : mean;
    const priceUsd = same ? one.priceUsd : priceEur / usd;
    const gain = value - invested;
    const cost = shares ? invested / shares : 0;
    return {
      symbol: main.symbol, category: instrumentCategory(main.category, holdings.map((holding) => holding.type)), invested: known(invested), value: known(value), shares,
      priceUsd: known(priceUsd), priceEur: known(priceEur), costUsd: known(cost / usd), costEur: known(cost),
      gain: known(gain), gainPct: invested === 0 ? 0 : known((gain / Math.abs(invested)) * 100),
    };
  });
}

export interface QuantityDifference { broker: 'traderepublic' | 'flatex'; symbol: string; csv: number; imported: number }

export function quantityDifferences(market: LiveMarket, allocations: readonly Allocation[]): QuantityDifference[] {
  const key = keys(market);
  const result: QuantityDifference[] = [];
  const categories = new Map(market.parts.map((part) => [part.symbol, part.category]));
  for (const broker of ['traderepublic', 'flatex'] as const) {
    const snapshot = market.snapshots.find((item) => item.broker === broker);
    if (!snapshot) continue;
    const totals = new Map<string, { symbol: string; csv: number; imported: number }>();
    const entry = (id: string, symbol: string) => {
      const found = totals.get(id) ?? { symbol, csv: 0, imported: 0 };
      totals.set(id, found);
      return found;
    };
    for (const part of market.parts) if (columnBroker(part.part) === broker) entry(key.csv(part), part.symbol).csv += part.shares;
    for (const item of allocations) {
      const id = key.csv({ symbol: item.symbol, category: categories.get(item.symbol) ?? '' });
      for (const [owner, quantity] of [...item.manual, ...item.auto]) {
        if (owner === broker) entry(id, item.symbol).csv += quantity;
      }
    }
    for (const position of snapshot.positions) entry(key.position(broker, position), position.symbol).imported += position.shares;
    for (const item of totals.values()) {
      if (Math.abs(item.csv - item.imported) > shareTolerance(item.imported || item.csv)) result.push({ broker, ...item });
    }
  }
  return result;
}
