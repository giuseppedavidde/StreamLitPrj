import { describe, expect, it } from 'vitest';
import {
  baseLayout,
  categoryAxis,
  compactLayout,
  donutTexts,
  monthAxis,
  monthTickStep,
  shortLabel,
  uniqueShortLabels,
  yAxis,
} from '../src/webview-ui/charts';

describe('monthTickStep', () => {
  it('returns the month step for each range', () => {
    expect(monthTickStep(3)).toBe(1);
    expect(monthTickStep(12)).toBe(1);
    expect(monthTickStep(24)).toBe(2);
    expect(monthTickStep(48)).toBe(3);
    expect(monthTickStep(96)).toBe(6);
    expect(monthTickStep(120)).toBe(12);
  });
});

describe('monthAxis', () => {
  it('uses one tick for each month for 3 months', () => {
    const axis = monthAxis(3);
    expect(axis.dtick).toBe('M1');
    expect(axis.tickformat).toBe('%b %Y');
  });
});

describe('shortLabel', () => {
  it('removes the text in parentheses', () => {
    expect(shortLabel('Immobili (affitto, mutuo, tasse, assicurazione)')).toBe('Immobili');
  });

  it('keeps a short label', () => {
    expect(shortLabel('Risparmio Netto')).toBe('Risparmio Netto');
  });

  it('cuts a long label with an ellipsis', () => {
    const result = shortLabel('PayPal + Abbonamenti mensili');
    expect(result).toHaveLength(16);
    expect(result.endsWith('…')).toBe(true);
  });
});

describe('uniqueShortLabels', () => {
  it('returns the full labels when short labels are equal', () => {
    expect(uniqueShortLabels(['A (x)', 'A (y)'])).toEqual(['A (x)', 'A (y)']);
  });
});

describe('donutTexts', () => {
  it('shows a percent only for large slices', () => {
    expect(donutTexts([90, 9, 1])).toEqual(['90.0%', '9.0%', '']);
  });

  it('returns empty texts when the total is 0', () => {
    expect(donutTexts([0, 0])).toEqual(['', '']);
  });
});

describe('layout helpers', () => {
  it('baseLayout has no template and has a dark hover label', () => {
    const layout = baseLayout();
    expect(layout).not.toHaveProperty('template');
    expect((layout.hoverlabel as Record<string, unknown>).bgcolor).toBe('#1b222c');
  });

  it('yAxis on the right has automargin', () => {
    const axis = yAxis('x', 'right');
    expect(axis.automargin).toBe(true);
    expect(axis.side).toBe('right');
  });

  it('categoryAxis has automargin', () => {
    expect(categoryAxis().automargin).toBe(true);
  });
});

describe('compactLayout', () => {
  it('returns the same object on wide screens', () => {
    const layout = baseLayout();
    expect(compactLayout(layout, 800)).toBe(layout);
  });

  it('shrinks margins and moves the legend on narrow screens', () => {
    const compact = compactLayout(baseLayout(), 360) as {
      margin: { l: number; r: number };
      dragmode: boolean;
      legend: { y: number };
    };
    expect(compact.margin.l).toBeLessThanOrEqual(40);
    expect(compact.margin.r).toBeLessThanOrEqual(12);
    expect(compact.dragmode).toBe(false);
    expect(compact.legend.y).toBe(-0.2);
  });

  it('keeps the legend when it is hidden', () => {
    const compact = compactLayout(baseLayout({ showlegend: false }), 360) as {
      legend: { y: number };
    };
    expect(compact.legend.y).toBe(1.02);
  });
});
