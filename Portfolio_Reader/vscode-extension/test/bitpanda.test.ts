import { describe, expect, it } from 'vitest';
import { bitpanda, operationTypes, reconstructCost } from '../src/brokers/bitpanda';
import { lowerKeys, type Json } from '../src/brokers/http';
import { brokerFake } from './brokerFake';

const value = (amount: number) => ({ value: String(amount) });
interface Tx { qty: number; type?: string; rate?: number; toEur?: number; fee?: number; status?: string; wallet?: string }
let order = 0;
const operation = (type: string, ...txs: Tx[]): Json => lowerKeys({
  operation_id: `op-${(order += 1)}`,
  operation_type: type,
  transactions: txs.map((tx) => ({
    status: tx.status ?? 'BOOKED_BALANCE_CHANGED', asset_id: 'btc', asset_amount: value(Math.abs(tx.qty)),
    flow: tx.qty > 0 ? 'INCOMING' : 'OUTGOING', transaction_type: tx.type ?? type, wallet_type: tx.wallet ?? 'MAIN',
    credited_at: `2026-01-01T00:00:${String(order).padStart(2, '0')}Z`,
    ...(tx.fee ? { fee_amount: { value: String(tx.fee), asset_id: 'btc' } } : {}),
    ...(tx.rate ? { trade: { rate_with_fee: String(tx.rate), ...(tx.toEur ? { to_eur_rate: String(tx.toEur) } : {}) } } : {}),
  })),
}) as Json;
const cost = (operations: Json[], quantity: number, invested: number | null = null, deposit?: number) =>
  reconstructCost(operations, { id: 'btc' }, quantity, invested, deposit);

describe('reconstructCost', () => {
  it('handles buy, sell at average cost, reward and a staking transfer', () => {
    const operations = [
      operation('buy', { qty: 2, rate: 100 }),
      operation('buy', { qty: 2, rate: 200, toEur: 0.5 }),
      operation('sell', { qty: -1, rate: 500 }),
      operation('staking', { qty: -3 }, { qty: 3, wallet: 'STAKING' }),
      operation('reward', { qty: 1 }),
      operation('buy', { qty: 9, rate: 1, status: 'CANCELLED' }),
    ];
    expect(cost(operations, 4, 999)).toEqual({ invested: 300, issue: null });
  });

  it('uses the deposit cost, or the fallback without it', () => {
    const operations = [operation('deposit', { qty: 2 })];
    expect(cost(operations, 2, 5, 50)).toEqual({ invested: 100, issue: null });
    const fallback = cost(operations, 2, 5);
    expect(fallback.invested).toBe(5);
    expect(fallback.issue).toContain('Inserisci il costo dei depositi');
  });

  it('selects the fee variant that agrees with the real quantity', () => {
    const operations = [operation('buy', { qty: 1, rate: 100, fee: 0.01 })];
    expect(cost(operations, 1)).toEqual({ invested: 100, issue: null });
    expect(cost(operations, 0.99).invested).toBeCloseTo(99);
    expect(cost(operations, 0.99).issue).toBeNull();
    expect(cost(operations, 0.5, 7)).toMatchObject({ invested: 7 });
  });

  it('falls back for an unknown type and for a cost that differs by more than 2%', () => {
    expect(cost([operation('mystery', { qty: 1 })], 1, 3).issue).toContain('sconosciuto');
    expect(cost([operation('buy', { qty: 1, rate: 100 }), operation('mystery', { qty: -0.5 })], 0.5, 3).invested).toBe(3);
    expect(cost([operation('buy', { qty: 1, rate: 100 })], 1, 103).issue).toContain('2%');
    expect(cost([operation('buy', { qty: 1, rate: 100 })], 1, 101).invested).toBe(100);
    expect(cost([operation('buy', { qty: 1, rate: 100 }), operation('withdraw', { qty: -1 })], 0, null).issue).toBeNull();
  });
});

function service(options: { balance: number; staked: number; status?: number }) {
  return brokerFake((url) => {
    if (options.status) return [options.status, {}];
    if (url.pathname.endsWith('/portfolio')) {
      return [200, { Data: [
        { currency_id: 'eur', balance: value(10) },
        { asset_id: 'btc', balance: value(options.balance), currency_balance: value(options.balance * 300), invested_amount: value(200),
          breakdown: [{ wallet_type: 'MAIN', balance: value(1) }, { wallet_type: 'STAKING', balance: value(options.staked) }] },
        { asset_id: 'gone', balance: value(0) },
      ] }];
    }
    if (url.pathname.endsWith('/assets')) {
      return [200, { data: [{ id: 'btc', symbol: 'btc', name: 'Bitcoin', type: 'CRYPTOCOIN' }], has_next_page: false }];
    }
    return url.searchParams.get('cursor')
      ? [200, { data: [operation('buy', { qty: 1, rate: 100 })], has_next_page: false }]
      : [200, { data: [operation('buy', { qty: 1, rate: 100 })], has_next_page: true, next_cursor: 'next' }];
  });
}

describe('bitpanda', () => {
  it('reads all pages with GET and uses the sum of the wallets if it is larger', async () => {
    const api = service({ balance: 1, staked: 1 });
    const snapshot = await bitpanda.fetchSnapshot({ apiKey: 'k' }, api.deps);
    expect(snapshot.positions).toEqual([expect.objectContaining({
      symbol: 'BTC-EUR', isin: null, category: 'Crypto', shares: 2, invested: 200, price: { value: 300, currency: 'EUR' },
      priceSource: 'broker', issue: 'Saldo e dettaglio dei wallet non coincidono',
    })]);
    expect(snapshot.skipped).toEqual([{ label: 'Saldo in valuta', reason: 'liquidità' }]);
    expect(api.calls.filter((call) => call.url.pathname.endsWith('/operations'))).toHaveLength(2);
    expect(api.calls.every((call) => call.method === 'GET' && call.url.host === 'api.public.bitpanda.com'
      && call.headers['x-api-key'] === 'k')).toBe(true);
  });

  it('uses the balance if the sum of the wallets is not larger', async () => {
    const snapshot = await bitpanda.fetchSnapshot({ apiKey: 'k' }, service({ balance: 2, staked: 1 }).deps);
    expect(snapshot.positions[0]).toMatchObject({ shares: 2, issue: null });
  });

  it('gives a clear text for HTTP 401', async () => {
    await expect(bitpanda.fetchSnapshot({ apiKey: 'k' }, service({ balance: 1, staked: 0, status: 401 }).deps))
      .rejects.toThrow('senza i permessi balance, trading e transaction');
  });

  it('stops at a repeated cursor', async () => {
    const api = brokerFake(() => [200, { data: [], has_next_page: true, next_cursor: 'same' }]);
    await expect(operationTypes({ apiKey: 'k' }, api.deps)).rejects.toThrow('cursore');
  });

  it('lists the types without amounts', async () => {
    expect(await operationTypes({ apiKey: 'k' }, service({ balance: 1, staked: 0 }).deps))
      .toEqual(['buy | buy | INCOMING | MAIN | BOOKED_BALANCE_CHANGED']);
  });
});
