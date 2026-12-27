/** Number functions that give the same results as Python and NumPy. */

/** NumPy rounding: scale, round half to even, divide. */
export function pyRound(x: number, n = 0): number {
  if (!Number.isFinite(x)) return x;
  const factor = 10 ** n;
  const scaled = x * factor;
  const floor = Math.floor(scaled);
  const rest = scaled - floor;
  const rounded = rest > 0.5 ? floor + 1 : rest < 0.5 ? floor : floor % 2 === 0 ? floor : floor + 1;
  return rounded / factor;
}

/** Python `repr` of a float. */
export function pyFloat(x: number): string {
  if (Number.isNaN(x)) return 'nan';
  if (!Number.isFinite(x)) return x > 0 ? 'inf' : '-inf';
  if (x === 0) return Object.is(x, -0) ? '-0.0' : '0.0';
  const size = Math.abs(x);
  if (size < 1e-4 || size >= 1e16) {
    return x.toExponential().replace(/e([+-])(\d)$/, 'e$10$2');
  }
  const text = String(x);
  return text.includes('.') ? text : `${text}.0`;
}
