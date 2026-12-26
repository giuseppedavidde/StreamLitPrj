/** Bitpanda public API (read only). Field names: docs.public.bitpanda.com. */
import { chunks, get, list, num, parseJson, type Json } from './http';
import type { ApiAdapter, BrokerDeps, BrokerPosition, BrokerSnapshot, Movement } from './types';

const BASE = 'https://api.public.bitpanda.com/v1';
const NAME = 'Bitpanda';
const MAX_PAGES = 500;
const UNAUTHORIZED = 'Chiave Bitpanda non valida o senza i permessi balance, trading e transaction.';
const BOOKED = 'BOOKED_BALANCE_CHANGED';
const DEPOSIT_ISSUE = 'Inserisci il costo dei depositi';

const request = async (credentials: Record<string, string>, deps: BrokerDeps, path: string): Promise<Json> =>
  parseJson(NAME, await get(deps, NAME, BASE + path, { 'x-api-key': credentials.apiKey ?? '' }, { 401: UNAUTHORIZED }));

async function pages(credentials: Record<string, string>, deps: BrokerDeps, path: string): Promise<Json[]> {
  const items: Json[] = [];
  const seen = new Set<string>();
  let cursor = '';
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const body = await request(credentials, deps, path + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''));
    items.push(...list(NAME, body.data, 'data'));
    if (body.has_next_page !== true) return items;
    cursor = String(body.next_cursor ?? '');
    if (!cursor || seen.has(cursor)) throw new Error('Bitpanda: paginazione non valida (cursore ripetuto).');
    seen.add(cursor);
  }
  throw new Error(`Bitpanda: più di ${MAX_PAGES} pagine.`);
}

const amount = (value: unknown): unknown => (value as Json | undefined)?.value;
const optional = (value: unknown, field: string): number | null =>
  amount(value) === undefined || amount(value) === '' ? null : num(NAME, amount(value), field);
const close = (a: number, b: number, tolerance: number): boolean =>
  Math.abs(a - b) <= tolerance * Math.max(Math.abs(a), Math.abs(b));

interface Event { at: string; net: number; fee: number; trade: Json | null; types: string }

/** One event for each operation: a transfer between wallets has a net quantity of zero. */
function events(operations: readonly Json[], assetId: string): Event[] {
  const result: Event[] = [];
  for (const operation of operations) {
    const event: Event = { at: '', net: 0, fee: 0, trade: null, types: String(operation.operation_type ?? '') };
    let size = 0;
    for (const tx of (operation.transactions ?? []) as Json[]) {
      if (tx.status !== BOOKED || tx.asset_id !== assetId) continue;
      const quantity = Math.abs(num(NAME, amount(tx.asset_amount), 'asset_amount'));
      const flow = String(tx.flow ?? '').toUpperCase();
      if (flow !== 'INCOMING' && flow !== 'OUTGOING') throw new Error('Bitpanda: valore non valido nel campo "flow".');
      event.net += flow === 'INCOMING' ? quantity : -quantity;
      size += quantity;
      const fee = optional(tx.fee_amount, 'fee_amount');
      const feeAsset = (tx.fee_amount as Json | undefined)?.asset_id;
      if (fee !== null && (feeAsset === undefined || feeAsset === assetId)) event.fee += Math.abs(fee);
      if (tx.trade) event.trade = tx.trade as Json;
      event.types += ` ${String(tx.transaction_type ?? '')}`;
      const at = String(tx.credited_at ?? '');
      if (!event.at || at < event.at) event.at = at;
    }
    if (Math.abs(event.net) <= size * 1e-12) event.net = 0;
    if (event.net !== 0 || event.fee !== 0) result.push(event);
  }
  return result.sort((a, b) => a.at.localeCompare(b.at));
}

interface Ledger { quantity: number; cost: number; problem: string | null; earned: boolean }

function ledger(items: readonly Event[], withFee: boolean, depositCost: number | undefined): Ledger {
  let quantity = 0;
  let cost = 0;
  let problem: string | null = null;
  let earned = false;
  const remove = (units: number): void => {
    if (quantity > 0) cost -= cost * Math.min(1, units / quantity);
    quantity -= units;
  };
  for (const event of items) {
    const types = event.types.toLowerCase();
    if (event.net > 0) {
      quantity += event.net;
      if (event.trade) {
        const rate = num(NAME, event.trade.rate_with_fee, 'rate_with_fee');
        const toEur = event.trade.to_eur_rate ? num(NAME, event.trade.to_eur_rate, 'to_eur_rate') : 1;
        cost += event.net * rate * toEur;
      } else if (/reward|stak|earn|airdrop|bonus/.test(types)) {
        earned = true;
      } else if (/deposit|transfer|receive/.test(types)) {
        earned = true;
        if (depositCost === undefined) problem ??= DEPOSIT_ISSUE;
        else cost += event.net * depositCost;
      } else problem ??= 'Operazione in entrata di tipo sconosciuto';
    } else if (event.net < 0) {
      if (!event.trade && !/withdraw|transfer|send|fee/.test(types)) problem ??= 'Operazione in uscita di tipo sconosciuto';
      remove(-event.net);
    }
    if (withFee && event.fee > 0) remove(event.fee);
  }
  return { quantity, cost, problem, earned };
}

export function reconstructCost(
  operations: readonly Json[], asset: { id: string }, quantity: number,
  investedAmount: number | null, depositCost: number | undefined,
): { invested: number | null; issue: string | null } {
  const fallback = (reason: string): { invested: number | null; issue: string } => ({
    invested: investedAmount, issue: `${reason}: uso il capitale investito indicato da Bitpanda`,
  });
  const items = events(operations, asset.id);
  const variants = [ledger(items, false, depositCost), ledger(items, true, depositCost)];
  const found = variants.find((variant) => close(variant.quantity, quantity, 1e-6));
  if (!found) return fallback('Lo storico non coincide con la quantità');
  if (found.problem) return fallback(found.problem);
  if (!found.earned && investedAmount !== null && !close(found.cost, investedAmount, 0.02)) {
    return fallback('Il costo calcolato differisce di oltre il 2%');
  }
  return { invested: found.cost, issue: null };
}

/** Dated changes of one asset. A buy has its EUR cost, a reward or a sale has none. */
export function history(operations: readonly Json[], assetId: string): Movement[] {
  return events(operations, assetId).filter((event) => event.net !== 0).map((event) => {
    const trade = event.net > 0 ? event.trade : null;
    const rate = trade ? num(NAME, trade.rate_with_fee, 'rate_with_fee') : 0;
    const toEur = trade?.to_eur_rate ? num(NAME, trade.to_eur_rate, 'to_eur_rate') : 1;
    return { date: event.at.slice(0, 10), shares: event.net, cost: event.net * rate * toEur };
  });
}

/** Distinct type combinations, without amounts and IDs. */
export async function operationTypes(credentials: Record<string, string>, deps: BrokerDeps): Promise<string[]> {
  const operations = await pages(credentials, deps, '/operations?page_size=100');
  const found = new Set<string>();
  for (const operation of operations) {
    for (const tx of (operation.transactions ?? []) as Json[]) {
      found.add([operation.operation_type, tx.transaction_type, tx.flow, tx.wallet_type, tx.status]
        .map((value) => String(value ?? '-')).join(' | '));
    }
  }
  return [...found].sort();
}

async function fetchSnapshot(credentials: Record<string, string>, deps: BrokerDeps): Promise<BrokerSnapshot> {
  const portfolio = list(NAME, (await request(credentials, deps, '/portfolio?include=BREAKDOWN')).data, 'data');
  const skipped: BrokerSnapshot['skipped'] = [];
  const held: { row: Json; quantity: number; balance: number; issue: string | null }[] = [];
  for (const row of portfolio) {
    if (!row.asset_id) {
      skipped.push({ label: 'Saldo in valuta', reason: 'liquidità' });
      continue;
    }
    const balance = num(NAME, amount(row.balance), 'balance');
    const wallets = (row.breakdown ?? []) as Json[];
    const sum = wallets.reduce((total, wallet) => total + num(NAME, amount(wallet.balance), 'breakdown.balance'), 0);
    const quantity = sum > balance ? sum : balance;
    if (quantity === 0) continue;
    let issue: string | null = null;
    if (wallets.length > 0 && !close(sum, balance, 1e-6)) issue = 'Saldo e dettaglio dei wallet non coincidono';
    if (wallets.some((wallet) => ['MARGIN', 'MARGIN_CREDIT'].includes(String(wallet.wallet_type)))) {
      issue = 'La posizione include un wallet a margine';
    }
    held.push({ row, quantity, balance, issue });
  }
  const assets = new Map<string, Json>();
  for (const group of chunks([...new Set(held.map((item) => String(item.row.asset_id)))], 50)) {
    const path = `/assets?id=${group.map(encodeURIComponent).join(',')}&page_size=100`;
    for (const asset of await pages(credentials, deps, path)) assets.set(String(asset.id), asset);
  }
  const operations = held.length > 0 ? await pages(credentials, deps, '/operations?page_size=100') : [];
  const positions: BrokerPosition[] = held.map(({ row, quantity, balance, issue }) => {
    const id = String(row.asset_id);
    const asset = assets.get(id);
    if (!asset?.symbol) throw new Error('Bitpanda: mancano i dati di un asset del portafoglio.');
    const code = String(asset.symbol).toUpperCase();
    const isCrypto = /^crypto/i.test(String(asset.type ?? ''));
    const isin = !isCrypto && asset.isin ? String(asset.isin) : null;
    const value = optional(row.currency_balance, 'currency_balance');
    const cost = reconstructCost(
      operations, { id }, quantity, optional(row.invested_amount, 'invested_amount'), deps.depositCosts[code],
    );
    return {
      symbol: isCrypto ? `${code}-EUR` : isin ?? code,
      isin,
      name: String(asset.name ?? code),
      category: isCrypto ? 'Crypto' : isin ? 'Stock' : 'Altro',
      shares: quantity,
      currency: 'EUR',
      invested: cost.invested,
      price: value !== null && balance > 0 ? { value: value / balance, currency: 'EUR' } : null,
      priceSource: 'broker',
      ...(isCrypto ? { history: history(operations, id) } : {}),
      issue: [issue, cost.issue].filter(Boolean).join('. ') || null,
    };
  });
  const syncedAt = deps.now().toISOString();
  return { broker: 'bitpanda', asOf: syncedAt.slice(0, 10), syncedAt, positions, skipped };
}

export const bitpanda: ApiAdapter = {
  id: 'bitpanda',
  fields: [{ key: 'apiKey', prompt: 'Bitpanda: API key (permessi balance, trading, transaction)', secret: true }],
  fetchSnapshot,
};
