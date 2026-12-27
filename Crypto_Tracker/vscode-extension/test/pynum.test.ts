import { describe, expect, it } from 'vitest';
import { pyFloat, pyRound } from '../src/core/pynum';

describe('Python numbers', () => {
  it('writes floats as repr does', () => {
    expect([2, 0.1 + 0.2, 2.645e-5, 1e-4, 1e16, -3, 0].map(pyFloat))
      .toEqual(['2.0', '0.30000000000000004', '2.645e-05', '0.0001', '1e+16', '-3.0', '0.0']);
  });

  it('rounds half to even, as NumPy does', () => {
    expect([pyRound(2.5), pyRound(3.5), pyRound(0.125, 2), pyRound(-2.5), pyRound(1.005, 2)]).toEqual([2, 4, 0.12, -2, 1]);
  });
});
