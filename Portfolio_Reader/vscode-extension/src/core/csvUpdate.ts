/** Plan of the global CSV from the live portfolio. Pure functions: the caller shows the plan and writes it. */
import type { Assignments, BrokerId, BrokerPosition, Owner } from '../brokers/types';
import type { CsvTable } from './csv';
import {
  allocate, canonical, columnBroker, instrumentCategory, keys, remainingParts, yahooSymbol, type LiveMarket,
} from './live';
import { rowParts, symbolColumn, updateTotals, writeRow, type CsvPart, type Holding, type RowContent } from './portfolio';
import { partKey, shareTolerance } from './split';

export interface CsvChange {
  symbol: string; kind: 'new' | 'changed' | 'sold';
  before: number; after: number;                              // shares
  costBefore: number | null; costAfter: number | null;        // EUR, with the rate of today
  brokers: [BrokerId, number][]; rest: number;                // where the new shares are
  note: string | null;
}
export interface CsvUpdate {
  table: CsvTable;
  assignments: Assignments;
  changes: CsvChange[];
  kept: { symbol: string; reason: string }[];                 // not written, the CSV stays as it is
  excluded: { symbol: string; reason: string }[];             // no place in the CSV format
}

const COLUMN = { ibkr: 'IBKR', bitpanda: 'Bitpanda', etoro: 'eToro', traderepublic: 'Trade Republic', flatex: 'Flatex' } as const;
const COLUMNS = [...Object.values(COLUMN), 'Others'] as const;
const ISIN = /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/;
const CENT = 0.01;

interface Row { index: number; symbol: string; parts: CsvPart[]; kept: CsvPart[]; owned: Map<BrokerId, Holding> }
interface Held extends Holding { known: boolean; notes: Set<string>; position: BrokerPosition }
interface Group { rows: Row[]; held: Map<BrokerId, Held> }

const base = (symbol: string): string => canonical(symbol, '').replace(/\..*$|-(?:EUR|USD|USDT)$/, '');

const add = (old: Holding | undefined, item: Holding, ratio = 1): Holding => ({
  shares: (old?.shares ?? 0) + item.shares * ratio,
  investedUsd: (old?.investedUsd ?? 0) + item.investedUsd * ratio,
  investedEur: (old?.investedEur ?? 0) + item.investedEur * ratio,
});

/** Shares of a row by column. The shares without a broker are in `Others`. */
function contentOf(parts: readonly CsvPart[]): RowContent {
  const content: RowContent = {};
  for (const part of parts) {
    if (!(part.shares > 0)) continue;
    const column = part.part === 'unassigned' ? 'Others' : part.part;
    content[column] = add(content[column], part);
  }
  return content;
}

function same(a: RowContent, b: RowContent): boolean {
  const zero = { shares: 0, investedUsd: 0, investedEur: 0 };
  return COLUMNS.every((column) => {
    const [x, y] = [a[column] ?? zero, b[column] ?? zero];
    return Math.abs(x.shares - y.shares) <= shareTolerance(Math.max(x.shares, y.shares))
      && Math.abs(x.investedUsd - y.investedUsd) < CENT && Math.abs(x.investedEur - y.investedEur) < CENT;
  });
}

export function planCsvUpdate(source: CsvTable, market: LiveMarket, assignments: Assignments): CsvUpdate {
  const { snapshots, tickers, rates } = market;
  const key = keys(market);
  const usdRate = rates.USD ?? NaN;
  const table: CsvTable = { ...source, columns: [...source.columns], rows: source.rows.map((row) => [...row]) };
  const allocations = allocate(market, assignments);
  const byPart = new Map(allocations.map((item) => [partKey(item), item]));
  const present = new Set<Owner>(snapshots.map((snapshot) => snapshot.broker));
  const result: CsvUpdate = { table, assignments: { ...assignments }, changes: [], kept: [], excluded: [] };

  const groups = new Map<string, Group>();
  const group = (id: string): Group => {
    const found = groups.get(id) ?? { rows: [], held: new Map() };
    groups.set(id, found);
    return found;
  };

  // 1. The CSV rows, with the shares that each broker with data replaces.
  source.rows.forEach((cells, index) => {
    const parts = rowParts(source, cells);
    if (!parts[0]) return;
    const owned: Row['owned'] = new Map();
    for (const part of parts) {
      const broker = columnBroker(part.part);
      const item = byPart.get(partKey(part));
      const owners: [Owner, number][] = broker ? [[broker, part.shares]] : item ? [...item.manual, ...item.auto] : [];
      const size = broker ? part.shares : item?.shares ?? 0;
      for (const [owner, quantity] of owners) {
        if (owner !== 'manual' && present.has(owner)) owned.set(owner, add(owned.get(owner), part, quantity / size));
      }
    }
    group(key.csv(parts[0])).rows.push({
      index, symbol: parts[0].symbol, parts, kept: remainingParts(parts, allocations, snapshots), owned,
    });
  });
  const csvIds = new Set(groups.keys());

  // 2. The broker positions. `loose` has no CSV row; `short` is certain but has no place in the CSV.
  const loose: { broker: BrokerId; symbol: string }[] = [];
  const short = new Set<string>();
  for (const { broker, positions } of snapshots) {
    for (const position of positions) {
      if (position.option) {
        result.excluded.push({ symbol: position.symbol, reason: 'opzione' });
        continue;
      }
      const id = key.position(broker, position);
      const text = canonical(yahooSymbol(position, tickers), position.category);
      if (!csvIds.has(id)) loose.push({ broker, symbol: text });
      if (!(position.shares > 0)) {
        short.add(`${broker}|${id}`);
        result.excluded.push({ symbol: text, reason: 'posizione short' });
        continue;
      }
      const native = position.currency === 'USD';
      const cost = position.invested === null ? NaN
        : native ? position.invested : position.invested * (rates[position.currency] ?? NaN);
      const { held } = group(id);
      const old = held.get(broker);
      const next = add(old, { shares: position.shares, investedUsd: native ? cost : 0, investedEur: native ? 0 : cost });
      const notes = old?.notes ?? new Set<string>();
      if (position.issue) notes.add(position.issue);
      held.set(broker, { ...next, known: Number.isFinite(cost) && (old?.known ?? true), notes, position });
    }
  }

  /** A broker without the shares: is the sale certain? Text: no, with the reason. */
  const doubt = (broker: BrokerId, id: string, symbol: string): string | null => {
    if (short.has(`${broker}|${id}`)) return null;
    const { positions, skipped } = snapshots.find((snapshot) => snapshot.broker === broker)!;
    const name = COLUMN[broker];
    if (positions.length === 0) {
      return `${name} non ha nessuna posizione nei suoi dati. Se hai venduto tutto, registra la vendita in Operazioni`;
    }
    const bad = skipped.find((item) => item.reason !== 'posizione nulla'
      && (item.instrument !== undefined || base(item.label) === base(symbol)));
    if (bad) return `${name} ha una riga esclusa che può essere questo titolo: ${bad.label}`;
    const unknown = loose.find((item) => item.broker === broker
      && (ISIN.test(item.symbol) || base(item.symbol) === base(symbol)));
    return unknown ? `${name} ha una posizione che può essere questo titolo: ${unknown.symbol}` : null;
  };

  const doubtful = new Set<string>(); // CSV rows that can be the same instrument as a new position
  const block = (id: string, { rows, held }: Group): string | null => {
    for (const [broker, item] of held) {
      if (item.known) continue;
      // Unknown cost: the CSV cost stays valid only for an equal quantity.
      const old = rows.reduce<Holding | undefined>(
        (sum, row) => (row.owned.has(broker) ? add(sum, row.owned.get(broker)!) : sum), undefined);
      if (!old || Math.abs(old.shares - item.shares) > shareTolerance(item.shares)) return `${COLUMN[broker]} non dà il costo`;
      held.set(broker, { ...item, ...old, shares: item.shares, known: true });
      item.notes.add('costo preso dal CSV');
    }
    for (const row of rows) {
      for (const [broker, item] of row.owned) {
        const reason = held.has(broker) || !(item.shares > 0) ? null : doubt(broker, id, row.symbol);
        if (reason) return reason;
      }
    }
    return null;
  };

  const costOf = (content: RowContent): number | null => {
    const sum = Object.values(content).reduce((all, item) => add(all, item), { shares: 0, investedUsd: 0, investedEur: 0 });
    const cost = sum.investedEur + (sum.investedUsd ? sum.investedUsd * usdRate : 0);
    return Number.isFinite(cost) ? cost : null;
  };
  const sharesOf = (content: RowContent): number => Object.values(content).reduce((sum, item) => sum + item.shares, 0);

  /** Writes one row and reads it again. Null: the format cannot hold these numbers. */
  const store = (cells: string[], content: RowContent): RowContent | null => {
    writeRow(table, cells, content);
    if (same(contentOf(rowParts(table, cells)), content)) return content;
    // The columns of Trade Republic, Flatex and Others have no currency: use only EUR for them.
    const euro: RowContent = { ...content };
    for (const column of ['Trade Republic', 'Flatex', 'Others'] as const) {
      const item = content[column];
      if (!item) continue;
      euro[column] = {
        shares: item.shares, investedUsd: 0,
        investedEur: item.investedEur + (item.investedUsd ? item.investedUsd * usdRate : 0),
      };
    }
    if (costOf(euro) === null) return null;
    writeRow(table, cells, euro);
    return same(contentOf(rowParts(table, cells)), euro) ? euro : null;
  };
  const describe = (content: RowContent, held: Group['held']): Pick<CsvChange, 'brokers' | 'rest' | 'note'> => {
    const brokers = (Object.keys(COLUMN) as BrokerId[])
      .flatMap((broker): [BrokerId, number][] => (content[COLUMN[broker]] ? [[broker, content[COLUMN[broker]]!.shares]] : []));
    const notes = new Set(brokers.flatMap(([broker]) => [...held.get(broker)?.notes ?? []]));
    return { brokers, rest: content.Others?.shares ?? 0, note: [...notes].join('. ') || null };
  };
  const MIXED = 'costi in USD e in EUR che il CSV non può separare';

  // 3. The groups with a CSV row.
  for (const [id, item] of groups) {
    const { rows, held } = item;
    if (rows.length === 0 || (held.size === 0 && rows.every((row) => row.owned.size === 0))) continue;
    const symbols = [...new Set(rows.map((row) => row.symbol))];
    const reason = block(id, item);
    if (reason) {
      for (const symbol of symbols) {
        doubtful.add(symbol);
        result.kept.push({ symbol, reason });
      }
      continue;
    }
    const contents = rows.map((row) => contentOf(row.kept));
    for (const [broker, { shares, investedUsd, investedEur }] of held) {
      const home = Math.max(0, rows.findIndex((row) => row.owned.has(broker)));
      contents[home]![COLUMN[broker]] = { shares, investedUsd, investedEur };
    }
    if (rows.every((row, index) => same(contentOf(row.parts), contents[index]!))) continue;
    const written = rows.map((row, index) => store(table.rows[row.index]!, contents[index]!));
    if (written.some((content) => content === null)) {
      for (const row of rows) {
        const old = source.rows[row.index]!;
        table.rows[row.index] = table.columns.map((_, column) => old[column] ?? '');
      }
      for (const symbol of symbols) result.kept.push({ symbol, reason: MIXED });
      continue;
    }
    rows.forEach((row, index) => {
      const [before, after] = [contentOf(row.parts), written[index]!];
      if (same(before, after)) return;
      result.changes.push({
        symbol: row.symbol, kind: sharesOf(after) === 0 && sharesOf(before) > 0 ? 'sold' : 'changed',
        before: sharesOf(before), after: sharesOf(after), costBefore: costOf(before), costAfter: costOf(after),
        ...describe(after, held),
      });
    });
    // The brokers with data are now in the CSV. Only the other manual quantities stay.
    for (const symbol of symbols) {
      const manual: Partial<Record<Owner, number>> = {};
      for (const allocation of allocations.filter((entry) => entry.symbol === symbol)) {
        for (const [owner, quantity] of allocation.manual) {
          if (!present.has(owner)) manual[owner] = Number(((manual[owner] ?? 0) + quantity).toFixed(8));
        }
      }
      delete result.assignments[symbol];
      if (Object.keys(manual).length > 0) result.assignments[symbol] = { Others: manual };
    }
  }

  // 4. The positions without a CSV row.
  const used = new Set(source.rows.map((cells) => canonical(cells[symbolColumn(source)] ?? '', '')));
  const waiting = [...groups.values()].flatMap(({ rows }) => rows)
    .filter((row) => doubtful.has(row.symbol) || sharesOf(contentOf(row.kept)) > 0);
  for (const [id, item] of groups) {
    const first = item.held.values().next().value;
    if (item.rows.length > 0 || !first) continue;
    const { position } = first;
    const symbol = canonical(yahooSymbol(position, tickers), position.category);
    const twin = waiting.find((row) => base(row.symbol) === base(symbol));
    let reason: string | null;
    if (ISIN.test(symbol)) {
      reason = `${position.name}: Yahoo non conosce il ticker. Collega il ticker all'ISIN in portfolioReader.instrumentAliases`;
    } else if (twin) {
      reason = `può essere lo stesso titolo di ${twin.symbol}. Se è lo stesso, collega l'ISIN in `
        + 'portfolioReader.instrumentAliases. Altrimenti aggiungilo in Operazioni';
    } else if (used.has(symbol) || key.csv({ symbol, category: position.category }) !== id) {
      reason = 'il codice non identifica un solo titolo';
    } else reason = block(id, item);
    if (reason) {
      result.kept.push({ symbol, reason });
      continue;
    }
    const content: RowContent = {};
    for (const [broker, { shares, investedUsd, investedEur }] of item.held) {
      content[COLUMN[broker]] = { shares, investedUsd, investedEur };
    }
    const cells = table.columns.map(() => '');
    const columnOf = (name: string): number => table.columns.findIndex((column) => column.trim().toLowerCase() === name);
    cells[symbolColumn(table)] = symbol;
    const category = instrumentCategory(position.category, [market.quotes.get(yahooSymbol(position, tickers))?.type]);
    for (const [name, value] of [['name', position.name], ['category', category]] as const) {
      if (columnOf(name) >= 0) cells[columnOf(name)] = value;
    }
    table.rows.push(cells);
    const after = store(cells, content);
    if (!after) {
      table.rows.pop();
      result.kept.push({ symbol, reason: MIXED });
      continue;
    }
    used.add(symbol);
    result.changes.push({
      symbol, kind: 'new', before: 0, after: sharesOf(after), costBefore: 0, costAfter: costOf(after),
      ...describe(after, item.held),
    });
  }
  if (result.changes.length > 0) updateTotals(table);
  else result.table = source;
  return result;
}
