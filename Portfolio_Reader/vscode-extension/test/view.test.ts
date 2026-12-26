import { describe, expect, it } from 'vitest';
import type { BrokerSnapshot } from '../src/brokers/types';
import { brokersState, withoutExcluded } from '../src/core/view';

const snapshot: BrokerSnapshot = {
  broker: 'bitpanda', asOf: '2020-01-01', syncedAt: '2020-01-01T00:00:00Z', skipped: [],
  positions: [{
    symbol: 'BCI5', isin: null, name: 'Index', category: 'Altro', shares: 1, currency: 'EUR', invested: 1,
    price: null, priceSource: 'broker', issue: null,
  }],
};

describe('view', () => {
  it('moves an excluded position to the skipped rows', () => {
    const [result] = withoutExcluded([snapshot], [' bci5 ']);
    expect(result!.positions).toEqual([]);
    expect(result!.skipped).toEqual([{ label: 'Index', reason: 'escluso per tua scelta' }]);
  });

  it('marks an old Bitpanda snapshot as stale', () => {
    const state = brokersState({
      view: 'live', snapshots: [snapshot], market: null, assignments: {}, configured: new Set(['bitpanda']),
      syncing: new Set(), errors: {}, found: [], preview: null, auto: null,
      git: { path: null, problem: null, branch: 'main', ahead: 0, behind: 0, changes: [], otherChanges: 0 },
    });
    expect(state.brokers.find((card) => card.id === 'bitpanda')).toMatchObject({ stale: true, configured: true });
  });
});
