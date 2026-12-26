import { describe, expect, it } from 'vitest';
import { normalizeSplit, parseQuantity, shareTolerance, splitShares } from '../src/core/split';

describe('splitShares', () => {
  it('gives all shares to a text owner', () => {
    expect(splitShares('ibkr', 10)).toEqual({ owners: [['ibkr', 10]], free: 0, excess: 0 });
  });

  it('reports the free quantity of a partial split', () => {
    expect(splitShares({ ibkr: 6 }, 10)).toEqual({ owners: [['ibkr', 6]], free: 4, excess: 0 });
  });

  it('treats a rounding rest as 0', () => {
    expect(splitShares({ ibkr: 0.1, bitpanda: 0.2 }, 0.3)).toMatchObject({ free: 0, excess: 0 });
  });

  it('reduces all quantities in proportion', () => {
    expect(splitShares({ ibkr: 6, manual: 4 }, 5)).toEqual({ owners: [['ibkr', 3], ['manual', 2]], free: 0, excess: 5 });
  });

  it('treats almost equal quantities as equal, also for crypto', () => {
    expect(splitShares({ etoro: 1.513026 }, 1.51303)).toMatchObject({ free: 0, excess: 0 });
    expect(splitShares({ etoro: 1.51304 }, 1.51303)).toMatchObject({ free: 0, excess: 0 });
    expect(splitShares({ bitpanda: 0.4999 }, 0.5).free).toBeCloseTo(0.0001);
    expect(shareTolerance(0.0001)).toBeCloseTo(1e-6, 12);
  });
});

describe('normalizeSplit', () => {
  it('rejects bad input', () => {
    for (const value of [{ other: 1 }, { ibkr: -1 }, { ibkr: NaN }, { ibkr: '1' }, { ibkr: 8, manual: 3 }, 'other', [1], 5]) {
      expect(() => normalizeSplit(value, 10), String(JSON.stringify(value))).toThrow();
    }
  });

  it('simplifies the stored value', () => {
    expect(normalizeSplit({ ibkr: 10 }, 10)).toBe('ibkr');
    expect(normalizeSplit({ ibkr: 0 }, 10)).toBeNull();
    expect(normalizeSplit(null, 10)).toBeNull();
    expect(normalizeSplit({ ibkr: 6 }, 10)).toEqual({ ibkr: 6 });
  });
});

describe('parseQuantity', () => {
  it('reads comma or point, without thousands separator', () => {
    expect(parseQuantity('1,5')).toBe(1.5);
    expect(parseQuantity('1.5')).toBe(1.5);
    expect(parseQuantity('0,00000001')).toBe(1e-8);
    expect(parseQuantity('')).toBe(0);
    for (const text of ['1.234,5', '-1', '1e3', '0,000000001']) expect(parseQuantity(text), text).toBeNull();
  });
});
