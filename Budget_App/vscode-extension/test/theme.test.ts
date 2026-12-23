import { afterEach, describe, expect, it, vi } from 'vitest';
import { heatmapChart } from '../src/webview-ui/charts';
import { DARK, LIGHT, readPalette } from '../src/webview-ui/theme';

function stubBody(...classes: string[]): void {
  vi.stubGlobal('document', {
    body: { classList: { contains: (name: string) => classes.includes(name) } },
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('readPalette', () => {
  it.each([
    [[], DARK],
    [['web'], DARK],
    [['vscode-dark'], DARK],
    [['vscode-high-contrast'], DARK],
    [['vscode-light'], LIGHT],
    [['vscode-high-contrast', 'vscode-high-contrast-light'], LIGHT],
  ])('selects the palette for body classes %j', (classes, palette) => {
    stubBody(...classes);
    expect(readPalette()).toBe(palette);
  });
});

describe('heatmap scale', () => {
  it('is an explicit array from low to high without reversal', () => {
    const react = vi.fn(async () => undefined);
    stubBody();
    vi.stubGlobal('window', { Plotly: { react }, innerWidth: 1000 });
    heatmapChart({ clientWidth: 800 } as unknown as HTMLElement, ['2025'], [[1, 2]]);
    const trace = (react.mock.calls[0] as unknown[])[1] as Record<string, unknown>[];
    expect(trace[0]!.colorscale).toEqual(DARK.heatScale);
    expect(trace[0]).not.toHaveProperty('reversescale');
  });
});
