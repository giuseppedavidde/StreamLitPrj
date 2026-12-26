import { describe, expect, it } from 'vitest';
import { ibkrFlex, parseFlex } from '../src/brokers/ibkrFlex';
import { brokerFake } from './brokerFake';

const position = (over: Record<string, string>): string => {
  const values = {
    symbol: 'AAA', isin: 'XX0000000001', description: 'Alpha &amp; Co', assetCategory: 'STK', subCategory: 'COMMON',
    listingExchange: 'NASDAQ', currency: 'USD', position: '10', costBasisMoney: '1000', markPrice: '120',
    reportDate: '20260309', levelOfDetail: 'SUMMARY', ...over,
  };
  return `<OpenPosition ${Object.entries(values).map(([key, value]) => `${key}="${value}"`).join(' ')} />`;
};
const report = (rows: string): string =>
  `<FlexQueryResponse><FlexStatements><FlexStatement toDate="2026-03-08"><OpenPositions>${rows}</OpenPositions></FlexStatement></FlexStatements></FlexQueryResponse>`;
const send = '<FlexStatementResponse><Status>Success</Status><ReferenceCode>99</ReferenceCode></FlexStatementResponse>';
const wait = '<FlexStatementResponse><Status>Warn</Status><ErrorCode>1019</ErrorCode><ErrorMessage>In progress</ErrorMessage></FlexStatementResponse>';

describe('ibkrFlex', () => {
  it('polls with GET until the statement is ready', async () => {
    let polls = 0;
    const api = brokerFake((url) => {
      if (url.pathname.endsWith('SendRequest')) return [200, send];
      polls += 1;
      return [200, polls < 3 ? wait : report(position({}))];
    });
    const snapshot = await ibkrFlex.fetchSnapshot({ token: 'secret-token', queryId: '7' }, api.deps);
    expect(snapshot.positions).toHaveLength(1);
    expect(api.calls).toHaveLength(4);
    expect(api.calls.every((call) => call.method === 'GET' && call.url.protocol === 'https:'
      && call.url.host === 'ndcdyn.interactivebrokers.com' && call.headers['User-Agent'] === 'portfolio-reader')).toBe(true);
    expect(api.calls[1]!.url.searchParams.get('q')).toBe('99');
  });

  it('gives no token in an error', async () => {
    for (const answer of [
      [200, '<FlexStatementResponse><Status>Fail</Status><ErrorCode>1012</ErrorCode><ErrorMessage>Token has expired.</ErrorMessage></FlexStatementResponse>'],
      [500, 'secret-token'],
    ] as [number, string][]) {
      const api = brokerFake(() => answer);
      const error = await ibkrFlex.fetchSnapshot({ token: 'secret-token', queryId: '7' }, api.deps).catch((item: Error) => item);
      expect((error as Error).message).toContain('IBKR');
      expect((error as Error).message).not.toContain('secret-token');
    }
  });

  it('stops after 6 polls', async () => {
    const api = brokerFake((url) => [200, url.pathname.endsWith('SendRequest') ? send : wait]);
    await expect(ibkrFlex.fetchSnapshot({ token: 't', queryId: '7' }, api.deps)).rejects.toThrow('1019');
    expect(api.calls).toHaveLength(7);
  });

  it('reads SUMMARY rows, decodes entities and skips other rows', () => {
    const snapshot = parseFlex(report([
      position({ subCategory: 'ETF', listingExchange: 'IBIS2', symbol: 'BBB C', currency: 'EUR' }),
      position({ levelOfDetail: 'lot', symbol: 'LOTROW' }),
      position({ assetCategory: 'OPT', symbol: 'OPTION' }),
      position({ position: '-2', symbol: 'SHORT' }),
      position({ listingExchange: 'OTHER', isin: 'XX0000000002', symbol: 'CCC' }),
    ].join('')), '2026-03-10T00:00:00.000Z');
    expect(snapshot.asOf).toBe('2026-03-09');
    expect(snapshot.positions.map((item) => item.symbol)).toEqual(['BBB-C.DE', 'SHORT', 'XX0000000002']);
    expect(snapshot.positions[1]).toMatchObject({ shares: -2 });
    expect(snapshot.positions[0]).toMatchObject({
      name: 'Alpha & Co', category: 'ETF', shares: 10, invested: 1000, priceSource: 'yahoo',
      price: { value: 120, currency: 'EUR', date: '2026-03-09' },
    });
    expect(snapshot.skipped).toEqual([{ label: 'OPTION', reason: expect.stringContaining('Multiplier') }]);
  });

  it('reads options, from the fields or from the OCC symbol, and skips futures', () => {
    const snapshot = parseFlex(report([
      position({
        assetCategory: 'OPT', symbol: 'ZZZ   270115C00030000', underlyingSymbol: 'ZZZ', putCall: 'C', strike: '30',
        expiry: '20270115', multiplier: '100', position: '2', costBasisMoney: '500', markPrice: '3',
      }),
      position({
        assetCategory: 'OPT', symbol: 'ZZZ   270115P00030000', multiplier: '100', position: '-1', costBasisMoney: '-200',
      }),
      position({ assetCategory: 'FUT', symbol: 'FUTURE' }),
      position({ assetCategory: 'FOP', symbol: 'FUTOPT' }),
    ].join('')), '');
    expect(snapshot.positions[0]).toMatchObject({
      symbol: 'ZZZ270115C00030000', isin: null, category: 'Opzione', shares: 2, invested: 500, priceSource: 'broker',
      option: { underlying: 'ZZZ', right: 'C', strike: 30, expiry: '2027-01-15', multiplier: 100 },
    });
    expect(snapshot.positions[1]).toMatchObject({
      symbol: 'ZZZ270115P00030000', shares: -1, invested: -200,
      option: { underlying: 'ZZZ', right: 'P', strike: 30, expiry: '2027-01-15', multiplier: 100 },
    });
    expect(snapshot.skipped.map((item) => item.label)).toEqual(['FUTURE', 'FUTOPT']);
  });

  it.each([
    ['NYSE', 'AAA'], ['BVME.ETF', 'AAA.MI'], ['AEB', 'AAA.AS'], ['SBF', 'AAA.PA'], ['LSEETF', 'AAA.L'], ['EBS', 'AAA.SW'],
  ])('adds the suffix of %s', (listingExchange, symbol) => {
    expect(parseFlex(report(position({ listingExchange })), '').positions[0]!.symbol).toBe(symbol);
  });

  it('rejects a report without the section, with only lots or with a bad quantity', () => {
    expect(() => parseFlex('<FlexQueryResponse/>', '')).toThrow('non contiene la sezione Open Positions');
    expect(parseFlex(report(''), '')).toMatchObject({ positions: [], asOf: '2026-03-08' });
    expect(() => parseFlex(report(position({ levelOfDetail: 'LOT' })), '')).toThrow('Summary');
    expect(() => parseFlex(report(position({ position: 'x' })), '')).toThrow('quantità');
    expect(() => parseFlex(report(position({ currency: '' })), '')).toThrow('valuta');
  });
});
