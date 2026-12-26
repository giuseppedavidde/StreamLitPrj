/** Shared broker types. No VS Code and no Node dependency. */
export const BROKER_IDS = ['ibkr', 'bitpanda', 'etoro', 'traderepublic', 'flatex'] as const;
export type BrokerId = (typeof BROKER_IDS)[number];
export type Owner = BrokerId | 'manual';
/** One owner has all shares of the part, or each owner has a quantity. */
export type OwnerSplit = Owner | Partial<Record<Owner, number>>;
/** Owners of the CSV shares that have no broker column of their own. */
export type Assignments = Record<string, { Others?: OwnerSplit; unassigned?: OwnerSplit }>;
/** Manual correction, applied before the first movement. Key: broker + '|' + instrument. */
/** `date` is YYYY-MM-DD. A sale has negative `shares`; a reward has `cost` 0. */
export interface Movement { date: string; shares: number; cost: number }
export type Openings = Record<string, { shares: number; invested: number }>;

export interface OptionDetails {
  underlying: string; right: 'C' | 'P'; strike: number;
  expiry: string;            // ISO date
  multiplier: number;
}
export interface BrokerPosition {
  symbol: string;            // Yahoo symbol, ISIN, or BTC-EUR for crypto
  isin: string | null;
  name: string;
  category: string;          // Stock, ETF, Crypto, Altro
  shares: number;            // negative = short; contracts for an option
  currency: string;          // currency of `invested`
  invested: number | null;   // total cost
  price: { value: number; currency: string; date?: string | null } | null; // broker price
  priceSource: 'yahoo' | 'broker';                   // preferred source
  issue: string | null;      // Italian text for the user
  history?: Movement[];      // Bitpanda crypto only: dated changes, `cost` in EUR of a buy
  option?: OptionDetails;    // set only for an option; `invested` includes the multiplier
}
export interface BrokerSnapshot {
  broker: BrokerId;
  asOf: string | null;       // date of the data
  syncedAt: string;          // ISO time of sync or import
  positions: BrokerPosition[];
  /** `instrument` is set when a manual opening balance can fix the row. */
  skipped: { label: string; reason: string; instrument?: string }[];
}
export interface BrokerDeps {
  fetch: typeof fetch; now: () => Date; wait: (ms: number) => Promise<void>;
  depositCosts: Readonly<Record<string, number>>; // EUR for each unit, by crypto symbol
}
export interface ApiAdapter {
  id: 'ibkr' | 'bitpanda' | 'etoro';
  fields: { key: string; prompt: string; secret: boolean }[];
  fetchSnapshot(credentials: Record<string, string>, deps: BrokerDeps): Promise<BrokerSnapshot>;
}
