import { describe, expect, it } from 'vitest';
import { buildPositions, type Movement } from '../src/core/positions';

const move = (kind: Movement['kind'], shares: number, cost: number | null = null, over: Partial<Movement> = {}): Movement => ({
  key: `${kind}${shares}${cost}`, date: '2026-01-02', instrument: 'XX1', isin: 'XX1', symbol: 'XX1', name: 'Alpha',
  category: 'Stock', shares, kind, cost, currency: 'EUR', issue: null, ...over,
});
const one = (...movements: Movement[]) => buildPositions(movements).positions[0]!;

describe('buildPositions', () => {
  it('uses the average cost for a sale, zero cost for a reward and no cost change for neutral rows', () => {
    const position = one(move('buy', 2, 100), move('buy', 2, 300), move('sell', -1), move('reward', 1), move('neutral', 1));
    expect(position).toMatchObject({ shares: 5, invested: 300, issue: null });
  });

  it('sorts by date and then keeps the input order', () => {
    const position = one(move('sell', -1, null, { date: '2026-01-03' }), move('buy', 2, 10, { date: '2026-01-01' }));
    expect(position).toMatchObject({ shares: 1, invested: 5, issue: null });
  });

  it('keeps the cost of an unknown row and sets an issue', () => {
    expect(one(move('buy', 1, 10), move('unknown', 1))).toMatchObject({ shares: 2, invested: 10, issue: 'Operazione da verificare' });
  });

  it('reports an incomplete history and skips a negative quantity', () => {
    expect(one(move('sell', -1), move('buy', 3, 30)).issue).toContain('Storico incompleto');
    const result = buildPositions([move('sell', -1)]);
    expect(result.positions).toEqual([]);
    expect(result.skipped[0]).toMatchObject({ instrument: 'XX1' });
  });

  it('applies an opening before the first movement', () => {
    const result = buildPositions([move('sell', -1)], { XX1: { shares: 4, invested: 40 } });
    expect(result.positions[0]).toMatchObject({ shares: 3, invested: 30, issue: null });
  });

  it('omits a closed position and gives null for two cost currencies', () => {
    expect(buildPositions([move('buy', 1, 10), move('sell', -1)]).positions).toEqual([]);
    expect(one(move('buy', 1, 10), move('buy', 1, 10, { currency: 'USD' }))).toMatchObject({ invested: null });
  });
});

describe('re-booking and split', () => {
  const day = (date: string) => ({ date });

  it('keeps the cost if a re-booking removes all the shares and adds them again', () => {
    const position = one(
      move('buy', 9, 900, day('2026-01-01')), move('neutral', -9, null, day('2026-02-01')), move('neutral', 9, null, day('2026-02-01')),
    );
    expect(position).toMatchObject({ shares: 9, invested: 900, issue: null });
  });

  it('starts again if a neutral row closes the position', () => {
    const position = one(
      move('buy', 9, 900, day('2026-01-01')), move('neutral', -9, null, day('2026-02-01')), move('buy', 1, 50, day('2026-03-01')),
    );
    expect(position).toMatchObject({ shares: 1, invested: 50 });
  });

  it('moves the cost to the new ISIN of a split', () => {
    const next = { instrument: 'XX2', isin: 'XX2', symbol: 'XX2', successor: 'XX2', ...day('2026-02-01') };
    const result = buildPositions([
      move('buy', 30, 300, day('2026-01-01')),
      move('unknown', -30, null, { ...day('2026-02-01'), successor: 'XX2', issue: 'Operazione da verificare' }),
      move('unknown', 2, null, { ...next, issue: 'Operazione da verificare' }),
    ]);
    expect(result.positions).toHaveLength(1);
    expect(result.positions[0]).toMatchObject({ isin: 'XX2', shares: 2, invested: 300, issue: null });
  });
});
