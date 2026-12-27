import { readFileSync } from 'node:fs';
import { expect } from 'vitest';

export const golden = JSON.parse(readFileSync(new URL('./fixtures/golden.json', import.meta.url), 'utf8'));

/** JSON has no NaN: the golden file holds null. Relative tolerance 1e-9. */
export function close(actual: number | null | undefined, expected: number | null, label = ''): void {
  if (expected === null) {
    expect(actual === null || actual === undefined || !Number.isFinite(actual), `${label}: ${actual}`).toBe(true);
    return;
  }
  expect(Math.abs((actual as number) - expected), `${label}: ${actual} != ${expected}`)
    .toBeLessThanOrEqual(1e-9 * Math.max(1, Math.abs(expected)));
}
