/** IBKR Flex Web Service: the Open Positions section of one Activity Flex Query. */
import { get } from './http';
import type { ApiAdapter, BrokerDeps, BrokerPosition, BrokerSnapshot, OptionDetails } from './types';

const BASE = 'https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService';
const NAME = 'IBKR';
const HEADERS = { 'User-Agent': 'portfolio-reader' };
const ATTEMPTS = 6;
const WAIT_MS = 5000;

const SUFFIX: Record<string, string> = {
  NASDAQ: '', NYSE: '', ARCA: '', AMEX: '', BATS: '', IBIS: '.DE', IBIS2: '.DE', BVME: '.MI', 'BVME.ETF': '.MI',
  AEB: '.AS', SBF: '.PA', LSE: '.L', LSEETF: '.L', EBS: '.SW',
};

export function decodeXml(text: string): string {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (match, entity: string) => {
    if (entity[0] !== '#') return named[entity]!;
    const code = entity[1] === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return code <= 0x10ffff ? String.fromCodePoint(code) : match;
  });
}

function attributes(source: string): Record<string, string> {
  return Object.fromEntries([...source.matchAll(/([\w:.-]+)="([^"]*)"/g)].map((match) => [match[1]!, decodeXml(match[2]!)]));
}

const element = (xml: string, tag: string): string =>
  decodeXml(new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(xml)?.[1]?.trim() ?? '');

const failure = (xml: string): Error =>
  new Error(`IBKR: errore ${element(xml, 'ErrorCode') || 'sconosciuto'}: ${element(xml, 'ErrorMessage') || 'nessun messaggio'}`);

async function statement(token: string, queryId: string, deps: BrokerDeps): Promise<string> {
  const url = (path: string, q: string): string => `${BASE}/${path}?${new URLSearchParams({ t: token, q, v: '3' })}`;
  const first = await get(deps, NAME, url('SendRequest', queryId), HEADERS);
  const reference = element(first, 'ReferenceCode');
  if (element(first, 'Status') !== 'Success' || !reference) throw failure(first);
  let last = first;
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    last = await get(deps, NAME, url('GetStatement', reference), HEADERS);
    if (!/<FlexStatementResponse[\s>]/.test(last)) return last;
    if (element(last, 'ErrorCode') !== '1019' && element(last, 'Status') !== 'Warn') throw failure(last);
    if (attempt < ATTEMPTS - 1) await deps.wait(WAIT_MS);
  }
  throw failure(last);
}

function isoDate(value: string | undefined): string | null {
  const match = /^(\d{4})-?(\d{2})-?(\d{2})/.exec(value ?? '');
  return match ? `${match[1]}-${match[2]}-${match[3]}` : null;
}

const OCC = /^([A-Z0-9.]+?)\s*(\d{2})(\d{2})(\d{2})([CP])(\d{8})$/;

/** Option fields of a row. The OCC symbol fills the missing ones. A text is the reason to skip the row. */
function optionDetails(row: Record<string, string>): OptionDetails | string {
  const occ = OCC.exec(row.symbol ?? '');
  const right = row.putCall?.[0]?.toUpperCase() ?? occ?.[5];
  const strike = Number(row.strike) || (occ ? Number(occ[6]) / 1000 : 0);
  const expiry = isoDate(row.expiry) ?? (occ ? `20${occ[2]}-${occ[3]}-${occ[4]}` : null);
  const multiplier = Number(row.multiplier);
  if (!(multiplier > 0)) return 'manca il campo Multiplier nella Flex Query';
  if ((right !== 'C' && right !== 'P') || !(strike > 0) || !expiry) {
    return 'mancano i campi Put/Call, Strike o Expiry nella Flex Query';
  }
  return { underlying: row.underlyingSymbol || occ?.[1] || row.symbol || '', right, strike, expiry, multiplier };
}

export function parseFlex(xml: string, syncedAt: string): BrokerSnapshot {
  if (!/<OpenPositions[\s/>]/.test(xml)) throw new Error('La Flex Query non contiene la sezione Open Positions.');
  const all = [...xml.matchAll(/<OpenPosition((?:\s+[\w:.-]+="[^"]*")*)\s*\/?>/g)].map((match) => attributes(match[1]!));
  const level = (row: Record<string, string>): string => (row.levelOfDetail ?? '').toUpperCase();
  const rows = all.filter((row) => level(row) === '' || level(row) === 'SUMMARY');
  if (rows.length === 0 && all.some((row) => level(row) === 'LOT')) {
    throw new Error('La Flex Query contiene solo righe "Lot": seleziona l\'opzione Summary.');
  }
  const positions: BrokerPosition[] = [];
  const skipped: BrokerSnapshot['skipped'] = [];
  let reportDate: string | null = null;
  const header = /<FlexStatement((?:\s+[\w:.-]+="[^"]*")*)\s*\/?>/.exec(xml);
  const headerDate = isoDate(header ? attributes(header[1]!).toDate : undefined);
  for (const row of rows) {
    reportDate ??= isoDate(row.reportDate);
    const label = row.symbol || row.isin || row.description || 'senza simbolo';
    const shares = row.position?.trim() ? Number(row.position) : NaN;
    if (!Number.isFinite(shares)) throw new Error(`IBKR: quantità non valida per ${label}.`);
    if (!row.currency) throw new Error(`IBKR: valuta mancante per ${label}.`);
    if (row.assetCategory !== 'STK' && row.assetCategory !== 'OPT') {
      skipped.push({ label, reason: `tipo non gestito (${row.assetCategory || 'sconosciuto'})` });
      continue;
    }
    if (shares === 0) {
      skipped.push({ label, reason: 'posizione nulla' });
      continue;
    }
    const invested = row.costBasisMoney?.trim() ? Number(row.costBasisMoney) : NaN;
    const mark = row.markPrice?.trim() ? Number(row.markPrice) : NaN;
    const common = {
      name: row.description || label, shares, currency: row.currency,
      // Flex gives a negative cost for a short position: it is the premium or the sale amount.
      invested: Number.isFinite(invested) ? invested : null,
      price: Number.isFinite(mark) ? { value: mark, currency: row.currency, date: isoDate(row.reportDate) ?? headerDate } : null,
      issue: Number.isFinite(invested) ? null : 'Costo non presente nel report',
    };
    if (row.assetCategory === 'OPT') {
      const option = optionDetails(row);
      if (typeof option === 'string') skipped.push({ label, reason: option });
      else {
        positions.push({
          ...common, symbol: (row.symbol || label).replace(/\s+/g, ''), isin: null, category: 'Opzione',
          priceSource: 'broker', option,
        });
      }
      continue;
    }
    const suffix = SUFFIX[row.listingExchange ?? ''];
    const symbol = suffix !== undefined && row.symbol
      ? row.symbol.replace(/ /g, '-') + suffix
      : row.isin || row.symbol || label;
    positions.push({
      ...common, symbol, isin: row.isin || null,
      category: row.subCategory === 'ETF' ? 'ETF' : 'Stock', priceSource: 'yahoo',
    });
  }
  const asOf = reportDate ?? headerDate;
  return { broker: 'ibkr', asOf, syncedAt, positions, skipped };
}

export const ibkrFlex: ApiAdapter = {
  id: 'ibkr',
  fields: [
    { key: 'token', prompt: 'IBKR: Current Token del Flex Web Service', secret: true },
    { key: 'queryId', prompt: 'IBKR: Query ID della Activity Flex Query', secret: false },
  ],
  async fetchSnapshot(credentials, deps) {
    const xml = await statement(credentials.token ?? '', credentials.queryId ?? '', deps);
    return parseFlex(xml, deps.now().toISOString());
  },
};
