/** View logic shared by the extension and the web app. No Node and no VS Code. */
import { GUIDES } from '../brokers/guides';
import { BROKER_IDS, type Assignments, type BrokerId, type BrokerSnapshot } from '../brokers/types';
import type { BrokerCard, BrokersState, ImportPreview, PortfolioView } from '../types';
import type { RepoStatus } from '../git/dataRepo';
import type { AutoInfo } from './autoState';
import type { CsvTable } from './csv';
import { allocate, evaluateLive, heldShares, quantityDifferences, remainingParts, type LiveMarket } from './live';
import { evaluateOptions, today, type EvaluatedOption } from './options';
import { evaluatePortfolio, type CsvPart, type EvaluatedRow } from './portfolio';

export const HOUR = 3_600_000;
const STALE: Record<BrokerId, number> = {
  ibkr: 96 * HOUR, bitpanda: 24 * HOUR, etoro: 24 * HOUR, traderepublic: 35 * 24 * HOUR, flatex: 35 * 24 * HOUR,
};

/** Positions the user does not want in the portfolio. They stay visible as skipped rows. */
export function withoutExcluded(snapshots: readonly BrokerSnapshot[], excluded: readonly string[]): BrokerSnapshot[] {
  const names = new Set(excluded.map((item) => item.trim().toUpperCase()));
  return snapshots.map((snapshot) => {
    const out = (symbol: string): boolean => names.has(symbol.toUpperCase());
    const dropped = snapshot.positions.filter((position) => out(position.symbol));
    return dropped.length === 0 ? snapshot : {
      ...snapshot,
      positions: snapshot.positions.filter((position) => !out(position.symbol)),
      skipped: [...snapshot.skipped, ...dropped.map((position) => ({ label: position.name, reason: 'escluso per tua scelta' }))],
    };
  });
}

/** Rows and options of the dashboard, for the live view or the CSV view. */
export function analyse(
  table: CsvTable, market: LiveMarket, assignments: Assignments, live: boolean,
): { rows: EvaluatedRow[]; options: EvaluatedOption[] } {
  const { snapshots } = market;
  const rows = live
    ? evaluateLive(
      remainingParts(market.parts, allocate(market, assignments), snapshots),
      snapshots, market.aliases, market.tickers,
      market.quotes, market.rates,
    )
    : evaluatePortfolio(table, market.quotes, market.rates);
  const options = live ? evaluateOptions(snapshots, market.quotes, market.rates, today()) : [];
  return { rows, options };
}

export interface BrokersInput {
  view: PortfolioView; snapshots: readonly BrokerSnapshot[]; market: LiveMarket | null; assignments: Assignments;
  configured: ReadonlySet<BrokerId>; syncing: ReadonlySet<BrokerId>; errors: Partial<Record<BrokerId, string>>;
  git: RepoStatus; found: BrokersState['found']; preview: ImportPreview | null;
  auto: AutoInfo | null;
}

/** State of the Broker page. */
export function brokersState(input: BrokersInput): BrokersState {
  const { snapshots, market, assignments } = input;
  const value = (parts: CsvPart[], own: BrokerSnapshot[]): number | null => {
    if (!market) return null;
    const rows = [
      ...evaluateLive(parts, own, market.aliases, market.tickers, market.quotes, market.rates),
      ...evaluateOptions(own, market.quotes, market.rates, today()).filter((option) => !option.expired),
    ];
    const known = rows.filter((row) => row.value !== null);
    return known.length === 0 && rows.length > 0 ? null : known.reduce((sum, row) => sum + row.value!, 0);
  };
  const brokers: BrokerCard[] = [];
  for (const id of BROKER_IDS) {
    const snapshot = snapshots.find((item) => item.broker === id) ?? null;
    const date = snapshot ? (id === 'bitpanda' || id === 'etoro' ? snapshot.syncedAt : snapshot.asOf) : null;
    const instrument = (position: BrokerSnapshot['positions'][number]): string => position.isin ?? position.symbol;
    brokers.push({
      id,
      configured: input.configured.has(id),
      syncing: input.syncing.has(id),
      stale: date !== null && Date.now() - Date.parse(date) > STALE[id],
      asOf: snapshot?.asOf ?? null,
      syncedAt: snapshot?.syncedAt ?? null,
      error: input.errors[id] ?? null,
      positions: snapshot?.positions.length ?? 0,
      value: snapshot ? value([], [snapshot]) : null,
      issues: (snapshot?.positions ?? []).filter((position) => position.issue)
        .map((position) => ({ instrument: instrument(position), name: position.name, text: position.issue! })),
      skipped: snapshot?.skipped ?? [],
    });
  }
  const data = market ? { ...market, snapshots } : null;
  const allocations = data ? allocate(data, assignments) : [];
  const csv = data ? remainingParts(data.parts, allocations, snapshots).filter((part) => part.shares > 0) : [];
  return {
    view: input.view,
    brokers,
    csvValue: csv.length > 0 ? value(csv, []) : null,
    assignments,
    allocations,
    held: data ? heldShares(data) : {},
    differences: data ? quantityDifferences(data, allocations) : [],
    git: input.git,
    found: input.found,
    preview: input.preview,
    auto: input.auto,
  };
}
