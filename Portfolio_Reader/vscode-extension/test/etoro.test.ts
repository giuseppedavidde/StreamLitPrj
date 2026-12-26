import { describe, expect, it } from 'vitest';
import { etoro } from '../src/brokers/etoro';
import { brokerFake } from './brokerFake';

const position = (over: object) => ({
  positionID: 1, instrumentID: 10, isBuy: true, leverage: 1, settlementTypeID: 1, amount: 100, units: 2, ...over,
});

function service(status = 200) {
  return brokerFake((url) => {
    if (status !== 200) return [status, {}];
    if (url.pathname.endsWith('/portfolio')) {
      return [200, { ClientPortfolio: {
        Credit: 5,
        positions: [
          position({}), position({ PositionID: 2, positionID: undefined, amount: 50, units: 1 }),
          position({ positionID: 3, instrumentID: 20 }), position({ positionID: 4, settlementTypeID: 0 }),
          position({ positionID: 5, leverage: 2 }), position({ positionID: 6, isBuy: false }),
          position({ positionID: 7, instrumentID: 30, settlementTypeID: undefined, isSettled: true }),
        ],
        mirrors: [{ availableAmount: 3, positions: [position({}), position({ positionID: 8 })] }],
      } }];
    }
    if (url.pathname.endsWith('/instruments')) {
      return [200, { instrumentDisplayDatas: [
        { instrumentID: 10, symbolFull: 'AAA', instrumentDisplayName: 'Alpha', instrumentTypeID: 1 },
        { instrumentID: 20, symbolFull: 'btc', instrumentDisplayName: 'Bitcoin', instrumentTypeID: 2 },
        { instrumentID: 30, symbolFull: 'ETFX.DE', instrumentDisplayName: 'Etf', instrumentTypeID: 3 },
      ] }];
    }
    if (url.pathname.endsWith('/rates')) {
      return [200, { Rates: [{ instrumentID: 10, bid: 100, conversionRateBid: 1.5 }, { instrumentID: 20, bid: 9, conversionRateBid: 1 }] }];
    }
    return [200, { instrumentTypes: [
      { instrumentTypeID: 1, instrumentTypeDescription: 'Stocks' }, { instrumentTypeID: 2, instrumentTypeDescription: 'Crypto' },
      { instrumentTypeID: 3, instrumentTypeDescription: 'ETF' },
    ] }];
  });
}

describe('etoro', () => {
  it('adds mirrors without duplicates and skips CFD, leverage and short positions', async () => {
    const api = service();
    const snapshot = await etoro.fetchSnapshot({ apiKey: 'a', userKey: 'u' }, api.deps);
    expect(snapshot.positions).toEqual([
      expect.objectContaining({
        symbol: 'AAA', category: 'Stock', shares: 5, invested: 250, currency: 'USD',
        price: { value: 150, currency: 'USD' }, priceSource: 'broker',
      }),
      expect.objectContaining({ symbol: 'BTC-EUR', category: 'Crypto', shares: 2 }),
      expect.objectContaining({ symbol: 'ETFX.DE', category: 'ETF', price: null }),
    ]);
    expect(snapshot.skipped.map((item) => item.reason)).toEqual(['liquidità', 'liquidità', 'CFD', 'leva', 'short']);
    expect(api.calls.every((call) => call.method === 'GET' && call.url.host === 'public-api.etoro.com')).toBe(true);
    expect(new Set(api.calls.map((call) => call.headers['x-request-id'])).size).toBe(api.calls.length);
  });

  it.each([[401, 'non valide'], [403, 'permesso Read'], [429, 'troppe richieste']])('explains HTTP %i', async (status, text) => {
    await expect(etoro.fetchSnapshot({ apiKey: 'a', userKey: 'u' }, service(status).deps)).rejects.toThrow(text);
  });
});
