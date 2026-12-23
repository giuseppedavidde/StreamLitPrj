import { describe, expect, it } from 'vitest';
import { buildInsights } from '../src/insights';
import { calculateMetrics, prepareTimeseries, type DerivedRow } from '../src/metrics';
import { EXPENSE_COLUMNS, MONTHS_EN, type MonthlyRow } from '../src/types';

function series(months: number, last: Record<string, number> = {}, base: Record<string, number> = {}): DerivedRow[] {
  const rows = Array.from({ length: months }, (_, index) => {
    const zero = Object.fromEntries(EXPENSE_COLUMNS.map((column) => [column, 0]));
    return {
      ...zero,
      Year: 2025,
      MonthNum: index + 1,
      Month: MONTHS_EN[index],
      Stipendio: 2000,
      'Reddito aggiuntivo': 0,
      'Acquisto Auto': 0,
      Alimentari: 300,
      ...base,
      ...(index === months - 1 ? last : {}),
    } as unknown as MonthlyRow;
  });
  return prepareTimeseries(calculateMetrics(rows).rows).asc;
}

const insights = (asc: DerivedRow[]) => buildInsights(asc, asc.length - 1, EXPENSE_COLUMNS);
const category = (asc: DerivedRow[], title: string) =>
  insights(asc).find((entry) => entry.kind === 'category' && entry.title === title);

describe('buildInsights', () => {
  it('reports a spike with a bad tone', () => {
    const found = category(series(12, { Alimentari: 560 }), 'Alimentari');
    expect(found).toMatchObject({ tone: 'bad', impact: 260 });
    expect(found!.detail).toBe('€ 560, +€ 260 rispetto alla tua mediana');
  });

  it('reports no category for a flat series', () => {
    expect(insights(series(12)).filter((entry) => entry.kind === 'category')).toEqual([]);
  });

  it('skips the category comparison for a short history', () => {
    expect(category(series(6, { Alimentari: 900 }), 'Alimentari')).toBeUndefined();
    expect(category(series(7, { Alimentari: 900 }), 'Alimentari')).toBeDefined();
  });

  it('uses the 50 euro limit when the median is 0', () => {
    expect(category(series(12, { Medicinali: 50 }), 'Medicinali')).toBeUndefined();
    expect(category(series(12, { Medicinali: 51 }), 'Medicinali')).toMatchObject({ impact: 51 });
  });

  it('reports a negative value (refund) with a good tone', () => {
    const found = category(series(12, { Alimentari: -20 }), 'Alimentari');
    expect(found).toMatchObject({ tone: 'good', impact: 320 });
  });

  it('gives investments a neutral tone', () => {
    expect(category(series(12, { Investimenti: 800 }), 'Investimenti')).toMatchObject({ tone: 'neutral' });
  });

  it('ignores rows after the selected month', () => {
    const asc = series(12, { 'Reddito aggiuntivo': 5000 });
    expect(buildInsights(asc, 10, EXPENSE_COLUMNS).some((entry) => entry.kind === 'record')).toBe(false);
    expect(insights(asc).some((entry) => entry.kind === 'record')).toBe(true);
    expect(buildInsights(asc, 7, EXPENSE_COLUMNS).find((entry) => entry.kind === 'streak')!.title).toBe(
      '8 mesi positivi di fila',
    );
  });

  it('sorts by euro effect and gives at most five entries', () => {
    const result = insights(
      series(12, { Alimentari: 900, Medicinali: 100, Bancomat: 200, Carburante: 300, Trasporti: 400, 'Reddito aggiuntivo': 4000 }),
    );
    expect(result).toHaveLength(5);
    const impacts = result.map((entry) => entry.impact);
    expect(impacts).toEqual([...impacts].sort((a, b) => b - a));
  });
});
