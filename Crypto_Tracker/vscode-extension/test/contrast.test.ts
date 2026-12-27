import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../media/styles.css', import.meta.url), 'utf8');

function tokens(selector: string): Record<string, string> {
  const block = css.slice(css.indexOf(selector));
  return Object.fromEntries([...block.slice(0, block.indexOf('}')).matchAll(/--([\w-]+):\s*(#[0-9A-Fa-f]{6});/g)].map((m) => [m[1]!, m[2]!]));
}

function luminance(color: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(color.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const ratio = (a: string, b: string): number => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
};

describe('contrast', () => {
  const themes = [
    { name: 'dark', values: tokens(':root, body.vscode-dark'), surfaces: ['#1f1f1f', '#252526'] },
    { name: 'light', values: tokens('body.vscode-light'), surfaces: ['#ffffff', '#f3f3f3'] },
  ];
  it.each(themes)('$name graphics are at least 3:1, button text 4.5:1', ({ values, surfaces }) => {
    for (const name of ['cobalt', 'teal', 'coral', 'ochre']) {
      for (const surface of surfaces) expect(ratio(values[name]!, surface), `${name} on ${surface}`).toBeGreaterThanOrEqual(3);
    }
    expect(ratio('#ffffff', values['cobalt-fill']!)).toBeGreaterThanOrEqual(4.5);
  });
});
