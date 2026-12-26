/** eToro public API (read only). */
import { randomUUID } from 'node:crypto';
import { chunks, get, list, num, parseJson, type Json } from './http';
import type { ApiAdapter, BrokerDeps, BrokerPosition, BrokerSnapshot } from './types';

const BASE = 'https://public-api.etoro.com/api/v1';
const NAME = 'eToro';
const MESSAGES = {
  401: 'Chiavi eToro non valide: controlla Public API Key e User Key.',
  403: 'Chiavi eToro senza il permesso Read per l\'ambiente Real.',
  429: 'eToro: troppe richieste. Riprova tra qualche minuto.',
};

const request = async (credentials: Record<string, string>, deps: BrokerDeps, path: string): Promise<Json> =>
  parseJson(NAME, await get(deps, NAME, BASE + path, {
    'x-api-key': credentials.apiKey ?? '', 'x-user-key': credentials.userKey ?? '', 'x-request-id': randomUUID(),
  }, MESSAGES));

async function fetchSnapshot(credentials: Record<string, string>, deps: BrokerDeps): Promise<BrokerSnapshot> {
  const body = await request(credentials, deps, '/trading/info/portfolio');
  const portfolio = body.clientportfolio as Json | undefined;
  if (!portfolio) throw new Error('eToro: risposta senza clientPortfolio.');
  const mirrors = (portfolio.mirrors ?? []) as Json[];
  const unique = new Map<string, Json>();
  for (const position of [
    ...list(NAME, portfolio.positions, 'positions'),
    ...mirrors.flatMap((mirror) => (mirror.positions ?? []) as Json[]),
  ]) {
    unique.set(String(num(NAME, position.positionid, 'positionID')), position);
  }

  const skipped: BrokerSnapshot['skipped'] = [];
  const cash = (value: unknown, label: string): void => {
    if (value !== undefined && value !== null && num(NAME, value, label) !== 0) skipped.push({ label, reason: 'liquidità' });
  };
  cash(portfolio.credit, 'Credito disponibile');
  for (const mirror of mirrors) cash(mirror.availableamount, 'Disponibile in copy trading');

  const totals = new Map<number, { units: number; invested: number }>();
  const excluded: { id: number; reason: string }[] = [];
  for (const position of unique.values()) {
    const id = num(NAME, position.instrumentid, 'instrumentID');
    const leverage = num(NAME, position.leverage, 'leverage');
    const real = position.settlementtypeid === undefined
      ? position.issettled === true
      : num(NAME, position.settlementtypeid, 'settlementTypeID') === 1;
    if (position.isbuy !== true || leverage !== 1 || !real) {
      excluded.push({ id, reason: position.isbuy !== true ? 'short' : leverage !== 1 ? 'leva' : 'CFD' });
      continue;
    }
    const total = totals.get(id) ?? { units: 0, invested: 0 };
    total.units += num(NAME, position.units, 'units');
    total.invested += num(NAME, position.amount, 'amount');
    totals.set(id, total);
  }

  const instruments = new Map<number, Json>();
  const rates = new Map<number, Json>();
  const ids = [...new Set([...totals.keys(), ...excluded.map((item) => item.id)])];
  for (const group of chunks(ids, 50)) {
    const data = await request(credentials, deps, `/market-data/instruments?instrumentIds=${group.join(',')}`);
    for (const item of list(NAME, data.instrumentdisplaydatas, 'instrumentDisplayDatas')) {
      instruments.set(Number(item.instrumentid), item);
    }
  }
  for (const group of chunks([...totals.keys()], 50)) {
    const data = await request(credentials, deps, `/market-data/instruments/rates?instrumentIds=${group.join(',')}`);
    for (const item of list(NAME, data.rates, 'rates')) rates.set(Number(item.instrumentid), item);
  }
  const types = new Map<number, string>();
  if (totals.size > 0) {
    const data = await request(credentials, deps, '/market-data/instrument-types');
    for (const item of list(NAME, data.instrumenttypes, 'instrumentTypes')) {
      types.set(Number(item.instrumenttypeid), String(item.instrumenttypedescription ?? ''));
    }
  }

  for (const item of excluded) {
    skipped.push({ label: String(instruments.get(item.id)?.symbolfull ?? 'strumento sconosciuto'), reason: item.reason });
  }
  const positions: BrokerPosition[] = [];
  for (const [id, total] of totals) {
    const instrument = instruments.get(id);
    if (!instrument?.symbolfull) throw new Error('eToro: mancano i dati di uno strumento del portafoglio.');
    if (!(total.units > 0)) continue;
    const code = String(instrument.symbolfull);
    const type = (types.get(Number(instrument.instrumenttypeid)) ?? '').toLowerCase();
    const category = type.includes('crypto') ? 'Crypto' : type.includes('etf') ? 'ETF' : type.includes('stock') ? 'Stock' : 'Altro';
    const rate = rates.get(id);
    const price = rate?.bid !== undefined && rate.conversionratebid !== undefined
      ? num(NAME, rate.bid, 'bid') * num(NAME, rate.conversionratebid, 'conversionRateBid')
      : null;
    positions.push({
      symbol: category === 'Crypto' ? `${code.toUpperCase()}-EUR` : code,
      isin: null,
      name: String(instrument.instrumentdisplayname ?? code),
      category,
      shares: total.units,
      currency: 'USD',
      invested: total.invested,
      price: price === null ? null : { value: price, currency: 'USD' },
      priceSource: 'broker',
      issue: null,
    });
  }
  const syncedAt = deps.now().toISOString();
  return { broker: 'etoro', asOf: syncedAt.slice(0, 10), syncedAt, positions, skipped };
}

export const etoro: ApiAdapter = {
  id: 'etoro',
  fields: [
    { key: 'apiKey', prompt: 'eToro: Public API Key', secret: true },
    { key: 'userKey', prompt: 'eToro: User Key (ambiente Real, permesso Read)', secret: true },
  ],
  fetchSnapshot,
};
