import { formatNumber, toNumber, type CsvTable } from './csv';
import { shareTolerance } from './split';

export const FOREX_SYMBOL = 'USDEUR=X';
export const CURRENCIES = ['USD', 'EUR'] as const;
export type Currency = (typeof CURRENCIES)[number];
const EPS = 1e-6;
const BROKER_COLUMNS = {
  'Trade Republic': ['TR Investment', 'TR Shares', 'TR  Average Cost'],
  Flatex: ['Flatex Investment', 'Flatex Shares', 'Flatex Average Cost'],
  Others: ['Others Investment', 'Others Shares', 'Others Average Cost'],
} as const;
export type Broker = keyof typeof BROKER_COLUMNS;
export const BROKERS = Object.keys(BROKER_COLUMNS) as Broker[];
type Pair = [invested: number, shares: number];

/** API brokers inside the Others columns. Each one has its own columns for the shares and the cost. */
export const DETAIL_BROKERS = ['IBKR', 'Bitpanda', 'eToro'] as const;
export type DetailBroker = (typeof DETAIL_BROKERS)[number];
const detailColumns = (name: DetailBroker): [string, string, string] =>
  [`${name} Shares`, `${name} Invested (USD)`, `${name} Invested (EUR)`];

export interface TransactionInput {
  symbol: string; broker: Broker; currency: Currency;
  mode: 'delta' | 'absolute'; side: 'Buy' | 'Sell';
  shares: number; price: number; date: string; // YYYY-MM-DD
}

/** Returns an error text, or null when the input is valid. */
export function validateTransaction(input: TransactionInput): string | null {
  if (typeof input.symbol !== 'string' || !input.symbol.trim()) return 'Seleziona o inserisci un Ticker valido.';
  if (!Number.isFinite(input.shares) || input.shares <= 0) return 'Inserisci una quantità di quote valida (> 0).';
  if (!Number.isFinite(input.price) || input.price < 0) return 'Il prezzo non può essere negativo.';
  if (!BROKERS.includes(input.broker) || !CURRENCIES.includes(input.currency)) return 'Broker o valuta non validi.';
  if (!['delta', 'absolute'].includes(input.mode) || !['Buy', 'Sell'].includes(input.side)) return 'Operazione non valida.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) return 'Data non valida.';
  return null;
}

function findColumn(table: CsvTable, name: string): number {
  const wanted = name.trim().toLowerCase();
  const index = table.columns.findIndex((column) => column.trim().toLowerCase() === wanted);
  if (index >= 0) return index;
  table.columns.push(name);
  for (const row of table.rows) row.push('');
  return table.columns.length - 1;
}

export function symbolColumn(table: CsvTable): number {
  return Math.max(0, table.columns.indexOf('Symbol'));
}

/** The CSV does not store the currency of a broker. Null means that the data is ambiguous. */
function inferBrokerCurrencies(
  positions: Record<Broker, Pair>, buckets: Record<Currency, Pair>,
): Partial<Record<Broker, Currency>> | null {
  const held = BROKERS.filter((broker) => positions[broker][1] > EPS);
  const used = CURRENCIES.filter((currency) => buckets[currency][0] > EPS);
  if (held.length === 0) return {};
  if (used.length === 1) return Object.fromEntries(held.map((broker) => [broker, used[0]]));
  const matches: Partial<Record<Broker, Currency>>[] = [];
  for (let mask = 0; mask < 2 ** held.length; mask += 1) {
    const combo = held.map((_, index) => CURRENCIES[(mask >> index) & 1]!);
    const totals: Record<Currency, number> = { USD: 0, EUR: 0 };
    held.forEach((broker, index) => { totals[combo[index]!] += positions[broker][0]; });
    if (CURRENCIES.every((c) => Math.abs(totals[c] - buckets[c][0]) <= Math.max(0.01, 0.001 * buckets[c][0]))) {
      matches.push(Object.fromEntries(held.map((broker, index) => [broker, combo[index]])));
    }
  }
  return matches.length === 1 ? matches[0]! : null;
}

export function applyTransaction(source: CsvTable, input: TransactionInput): CsvTable {
  const { symbol, broker, currency, mode, side, shares, price, date } = input;
  const table: CsvTable = { ...source, columns: [...source.columns], rows: source.rows.map((row) => [...row]) };
  const symbolIndex = symbolColumn(table);
  let found = table.rows.find((row) => row[symbolIndex] === symbol);
  if (!found) {
    if (mode === 'delta' && side === 'Sell') throw new Error(`${symbol} non è nel portafoglio.`);
    if (!table.columns.includes('Category')) findColumn(table, 'Category');
    found = table.columns.map(() => '');
    found[symbolIndex] = symbol;
    const category = table.columns.findIndex((column) => column.trim().toLowerCase() === 'category');
    found[category] = 'Stock';
    table.rows.push(found);
  }
  const target = found;

  const sharesCol = findColumn(table, 'Shares');
  const dateCol = findColumn(table, 'Last Purchase (YY-MM-DD)');
  const bucketCols = Object.fromEntries(CURRENCIES.map((c) => [
    c, [findColumn(table, `Invested (${c})`), findColumn(table, `Share cost (${c})`)],
  ])) as unknown as Record<Currency, [number, number]>;
  const brokerCols = Object.fromEntries(BROKERS.map((name) => [
    name, BROKER_COLUMNS[name].map((column) => findColumn(table, column)),
  ])) as unknown as Record<Broker, [number, number, number]>;

  const cell = (column: number): number => toNumber(target[column]);
  let total = cell(sharesCol);
  let buckets = Object.fromEntries(CURRENCIES.map((c) => {
    const invested = cell(bucketCols[c][0]);
    const cost = cell(bucketCols[c][1]);
    return [c, [invested, cost > 0 ? invested / cost : 0]];
  })) as unknown as Record<Currency, Pair>;
  const positions = Object.fromEntries(BROKERS.map((name) => [
    name, [cell(brokerCols[name][0]), cell(brokerCols[name][1])],
  ])) as unknown as Record<Broker, Pair>;
  const currencies = inferBrokerCurrencies(positions, buckets);
  const brokerCurrency = currencies?.[broker];
  const position = positions[broker];
  const assigned = (): number => BROKERS.reduce((sum, name) => sum + positions[name][1], 0);
  const short = (value: number): string => String(Number(value.toPrecision(6)));

  if (mode === 'delta' && side === 'Buy') {
    if (brokerCurrency && brokerCurrency !== currency) {
      throw new Error(`Le quote di ${symbol} su ${broker} sono registrate in ${brokerCurrency}: usa la stessa valuta.`);
    }
    const value = shares * price;
    buckets[currency][0] += value;
    buckets[currency][1] += shares;
    position[0] += value;
    position[1] += shares;
    total += shares;
  } else if (mode === 'delta') {
    const unassigned = Math.max(0, total - assigned());
    const available = Math.min(total, position[1] + unassigned);
    if (shares > available + EPS) {
      throw new Error(`Non puoi vendere ${short(shares)} quote: su ${broker} ne risultano ${short(available)}.`);
    }
    // A sale reduces the invested capital by the average cost, not by the proceeds.
    const fromBroker = Math.min(shares, position[1]);
    if (fromBroker > 0) {
      position[0] -= (position[0] * fromBroker) / position[1];
      position[1] -= fromBroker;
    }
    const first = brokerCurrency ?? currency;
    let remaining = shares;
    for (const c of [first, ...CURRENCIES.filter((other) => other !== first)]) {
      const [invested, held] = buckets[c];
      const sold = Math.min(remaining, held);
      if (sold > 0) {
        buckets[c] = [invested - (invested * sold) / held, held - sold];
        remaining -= sold;
      }
    }
    total -= shares;
    if (total <= EPS) {
      total = 0;
      buckets = { USD: [0, 0], EUR: [0, 0] };
    }
  } else {
    if (!currencies) {
      throw new Error(`Non riesco a stabilire in quale valuta sono le quote di ${symbol} per ogni broker: usa la modalità Delta.`);
    }
    positions[broker] = [shares * price, shares];
    currencies[broker] = currency;
    buckets = { USD: [0, 0], EUR: [0, 0] };
    for (const name of BROKERS) {
      const c = currencies[name];
      if (!c) continue;
      buckets[c][0] += positions[name][0];
      buckets[c][1] += positions[name][1];
    }
    total = assigned();
  }

  const write = (column: number, value: number): void => {
    target[column] = formatNumber(Math.abs(value) > EPS ? value : 0);
  };
  write(sharesCol, total);
  for (const c of CURRENCIES) {
    const [invested, held] = buckets[c];
    write(bucketCols[c][0], invested);
    write(bucketCols[c][1], held > EPS ? invested / held : 0);
  }
  const [invested, held] = positions[broker];
  write(brokerCols[broker][0], invested);
  write(brokerCols[broker][1], held);
  write(brokerCols[broker][2], held > EPS ? invested / held : 0);
  if (broker === 'Others') {
    // After a sale, the brokers inside Others cannot have more shares than Others.
    const columns = DETAIL_BROKERS.map(detailColumns)
      .map((names) => names.map((name) => table.columns.indexOf(name))).filter(([column]) => column! >= 0);
    const sum = columns.reduce((all, [column]) => all + cell(column!), 0);
    if (sum - held > shareTolerance(held)) {
      for (const column of columns.flat()) if (column >= 0 && cell(column)) write(column, cell(column) * (held / sum));
    }
  }
  if (mode !== 'delta' || side === 'Buy') target[dateCol] = date;
  updateTotals(table);
  return table;
}

/** The totals are only on the first row, as in the Streamlit app. */
export function updateTotals(table: CsvTable): void {
  for (const c of CURRENCIES) {
    const investedCol = findColumn(table, `Invested (${c})`);
    const totalCol = findColumn(table, `Total Invested (${c})`);
    const sum = table.rows.reduce((total, row) => total + toNumber(row[investedCol]), 0);
    table.rows.forEach((row, index) => { row[totalCol] = index === 0 ? formatNumber(Number(sum.toFixed(6))) : ''; });
  }
}

/** `type` is the Yahoo instrument type, for example `ETF` or `EQUITY`. */
export interface Quote { price: number; currency: string; date?: string; type?: string }
export interface EvaluatedRow {
  symbol: string; category: string; invested: number | null; value: number | null; shares: number;
  priceUsd: number | null; priceEur: number | null; costUsd: number | null; costEur: number | null;
  gain: number | null; gainPct: number | null;
}

export function portfolioSymbols(table: CsvTable): string[] {
  const index = symbolColumn(table);
  return table.rows.map((row) => row[index] ?? '').filter((symbol) => symbol.trim() && symbol !== FOREX_SYMBOL);
}

/** The shares of one CSV row that one broker holds. `unassigned` has no broker column. */
export interface CsvPart {
  symbol: string; category: string; part: Broker | DetailBroker | 'unassigned';
  shares: number; investedUsd: number; investedEur: number;
}

/** Splits each row by broker. Read only: the table does not change. */
export const csvParts = (table: CsvTable): CsvPart[] => table.rows.flatMap((row) => rowParts(table, row));

export function rowParts(table: CsvTable, row: readonly string[]): CsvPart[] {
  const column = (name: string): number => {
    const wanted = name.trim().toLowerCase();
    return table.columns.findIndex((item) => item.trim().toLowerCase() === wanted);
  };
  const symbol = row[symbolColumn(table)] ?? '';
  if (!symbol.trim() || symbol === FOREX_SYMBOL) return [];
  const text = (name: string): string => row[column(name)] ?? '';
  const cell = (name: string): number => toNumber(text(name));
  const make = (part: CsvPart['part'], shares: number, usd = 0, eur = 0): CsvPart => ({
    symbol, category: text('Category'), part, shares, investedUsd: usd, investedEur: eur,
  });
  const buckets = Object.fromEntries(CURRENCIES.map((c) => {
    const invested = cell(`Invested (${c})`);
    const cost = cell(`Share cost (${c})`);
    return [c, [invested, cost > 0 ? invested / cost : 0]];
  })) as unknown as Record<Currency, Pair>;
  const positions = Object.fromEntries(BROKERS.map((name) => [
    name, [cell(BROKER_COLUMNS[name][0]), cell(BROKER_COLUMNS[name][1])],
  ])) as unknown as Record<Broker, Pair>;
  let total = cell('Shares');

  // The brokers inside Others come out first, with their known cost. If Others is smaller, they go down.
  const details = DETAIL_BROKERS.map((name) => ({ name, values: detailColumns(name).map(cell) as [number, number, number] }))
    .filter(({ values }) => values[0] > 0);
  const detailShares = details.reduce((sum, { values }) => sum + values[0], 0);
  const others = positions.Others[1];
  const scale = detailShares - others > shareTolerance(others) ? others / detailShares : 1;
  const own: CsvPart[] = [];
  for (const { name, values } of scale > 0 ? details : []) {
    const shares = values[0] * scale;
    const usd = Math.min(values[1] * scale, buckets.USD[0]);
    const eur = Math.min(values[2] * scale, buckets.EUR[0]);
    own.push(make(name, shares, usd, eur));
    buckets.USD[0] -= usd;
    buckets.EUR[0] -= eur;
    positions.Others[0] = Math.max(0, positions.Others[0] - usd - eur);
    positions.Others[1] = Math.max(0, positions.Others[1] - shares);
    total -= shares;
  }

  const currencies = inferBrokerCurrencies(positions, buckets);
  const rest: Record<Currency, number> = { USD: buckets.USD[0], EUR: buckets.EUR[0] };
  let left = total;
  for (const broker of BROKERS) {
    const [invested, shares] = positions[broker];
    if (!(shares > EPS)) continue;
    const item = make(broker, shares);
    const currency = currencies?.[broker];
    const used: Record<Currency, number> = { USD: 0, EUR: 0 };
    if (currency && invested > EPS) used[currency] = invested;
    else {
      const ratio = total > EPS ? Math.min(1, shares / total) : 1;
      for (const c of CURRENCIES) used[c] = buckets[c][0] * ratio;
    }
    item.investedUsd = used.USD;
    item.investedEur = used.EUR;
    for (const c of CURRENCIES) rest[c] -= used[c];
    left -= shares;
    own.push(item);
  }
  const usd = rest.USD > EPS ? rest.USD : 0;
  const eur = rest.EUR > EPS ? rest.EUR : 0;
  const last = own.at(-1);
  // A row without shares keeps one empty part, so that the live view still shows it.
  if (left > EPS || !last) own.push(make('unassigned', left > EPS ? left : 0, usd, eur));
  else {
    last.investedUsd += usd;
    last.investedEur += eur;
  }
  return own;
}

export interface Holding { shares: number; investedUsd: number; investedEur: number }
/** `Others` has only the shares that no detail broker holds. */
export type RowContent = Partial<Record<Broker | DetailBroker, Holding>>;

/** Writes all quantity and cost cells of one row. The row must be in the table: new columns can appear. */
export function writeRow(table: CsvTable, row: string[], content: RowContent): void {
  const set = (name: string, value: number, digits: number): void => {
    const exists = table.columns.some((column) => column.trim().toLowerCase() === name.trim().toLowerCase());
    if (!exists && value === 0) return;
    const index = findColumn(table, name);
    // An empty cell is already 0.
    if (value !== 0 || toNumber(row[index]) !== 0) row[index] = formatNumber(Number(value.toFixed(digits)));
  };
  const sum = (items: (Holding | undefined)[]): Holding => items.reduce<Holding>((all, item) => ({
    shares: all.shares + (item?.shares ?? 0),
    investedUsd: all.investedUsd + (item?.investedUsd ?? 0),
    investedEur: all.investedEur + (item?.investedEur ?? 0),
  }), { shares: 0, investedUsd: 0, investedEur: 0 });
  const all = sum(Object.values(content));
  set('Shares', all.shares, 8);
  // Shares with a USD cost and shares with an EUR cost have separate average costs.
  const usdShares = Object.values(content).reduce((total, item) => {
    const cost = item.investedUsd + item.investedEur;
    return total + (cost > 0 ? item.shares * (item.investedUsd / cost) : 0);
  }, 0);
  const average = (invested: number, shares: number): number => (shares > 0 ? invested / shares : 0);
  set('Invested (USD)', all.investedUsd, 6);
  set('Share cost (USD)', average(all.investedUsd, usdShares), 8);
  set('Invested (EUR)', all.investedEur, 6);
  set('Share cost (EUR)', average(all.investedEur, all.shares - usdShares), 8);
  for (const name of BROKERS) {
    const item = name === 'Others'
      ? sum([content.Others, ...DETAIL_BROKERS.map((detail) => content[detail])]) : sum([content[name]]);
    const invested = item.investedUsd + item.investedEur;
    set(BROKER_COLUMNS[name][0], invested, 6);
    set(BROKER_COLUMNS[name][1], item.shares, 8);
    set(BROKER_COLUMNS[name][2], average(invested, item.shares), 8);
  }
  for (const name of DETAIL_BROKERS) {
    const item = sum([content[name]]);
    const [shares, usd, eur] = detailColumns(name);
    set(shares, item.shares, 8);
    set(usd, item.investedUsd, 6);
    set(eur, item.investedEur, 6);
  }
}

/** A value that cannot be calculated is null, never 0. */
export function evaluatePortfolio(
  table: CsvTable, quotes: ReadonlyMap<string, Quote>, rates: Readonly<Record<string, number>>,
): EvaluatedRow[] {
  for (const name of ['Symbol', 'Category']) {
    if (!table.columns.includes(name)) throw new Error(`Colonna '${name}' mancante nel portafoglio.`);
  }
  const at = (row: string[], name: string): string => row[table.columns.indexOf(name)] ?? '';
  const known = (value: number): number | null => (Number.isFinite(value) ? value : null);
  const usd = rates.USD ?? NaN;
  return table.rows
    .filter((row) => at(row, 'Symbol').trim() && at(row, 'Symbol') !== FOREX_SYMBOL)
    .map((row) => {
      const symbol = at(row, 'Symbol');
      const shares = toNumber(at(row, 'Shares'));
      const investedUsd = toNumber(at(row, 'Invested (USD)'));
      const invested = toNumber(at(row, 'Invested (EUR)')) + (investedUsd ? investedUsd * usd : 0);
      const quote = quotes.get(symbol);
      const price = quote?.price ?? NaN;
      const priceEur = quote ? price * (rates[quote.currency] ?? NaN) : NaN;
      const value = shares ? shares * priceEur : 0;
      const gain = value - invested;
      const cost = shares ? invested / shares : 0;
      return {
        symbol, category: at(row, 'Category'), invested: known(invested), value: known(value), shares,
        priceUsd: known(quote?.currency === 'USD' ? price : priceEur / usd), priceEur: known(priceEur),
        costUsd: known(cost / usd), costEur: known(cost), gain: known(gain),
        // Python: `if invested` is true for NaN, so an unknown invested capital gives an unknown percentage.
        gainPct: invested === 0 ? 0 : known((gain / invested) * 100),
      };
    });
}
