/** Short sentences about what changed in the selected month. Pure: no AI and no network. */
import { median, num, type DerivedRow } from './metrics';
import { MONTHS_IT } from './types';
import { fmtEur0, fmtPct } from './webview-ui/dom';

export interface Insight {
  kind: 'category' | 'record' | 'streak' | 'yoy';
  tone: 'good' | 'bad' | 'neutral';
  title: string;
  detail: string;
  /** Euro effect. The list is sorted by this value. */
  impact: number;
}

const HISTORY_MONTHS = 12;
const MIN_HISTORY = 6;
const MIN_DIFFERENCE = 50;
const MIN_STREAK = 3;
const MAX_INSIGHTS = 5;
const INVESTMENTS = 'Investimenti';

const signed = (value: number): string => `${value >= 0 ? '+' : '-'}${fmtEur0(Math.abs(value))}`;

/** `asc` must be in ascending month order. The function ignores rows after `selectedIndex`. */
export function buildInsights(
  asc: readonly DerivedRow[],
  selectedIndex: number,
  expenseColumns: readonly string[],
): Insight[] {
  const selected = asc[selectedIndex];
  if (!selected) return [];
  const past = asc.slice(0, selectedIndex);
  const insights: Insight[] = [];

  const recent = past.slice(-HISTORY_MONTHS);
  if (recent.length >= MIN_HISTORY) {
    for (const column of expenseColumns) {
      const history = recent.map((row) => num(row, column));
      const typical = median(history);
      const mad = median(history.map((value) => Math.abs(value - typical)));
      const value = num(selected, column);
      const diff = value - typical;
      if (Math.abs(diff) <= Math.max(MIN_DIFFERENCE, 0.2 * Math.abs(typical), 3 * mad)) continue;
      insights.push({
        kind: 'category',
        tone: column === INVESTMENTS ? 'neutral' : diff > 0 ? 'bad' : 'good',
        title: column,
        detail: `${fmtEur0(value)}, ${signed(diff)} rispetto alla tua mediana`,
        impact: Math.abs(diff),
      });
    }
  }

  if (past.length >= MIN_HISTORY) {
    const record = (title: string, value: number, previous: number, detail: string): boolean => {
      if (value <= previous || value <= 0) return false;
      insights.push({ kind: 'record', tone: 'good', title, detail, impact: value - previous });
      return true;
    };
    const bestSavings = Math.max(...past.map((row) => row.redditoMenoSpese));
    const savingsRecord = record(
      'Record di risparmio',
      selected.redditoMenoSpese,
      bestSavings,
      `${fmtEur0(selected.redditoMenoSpese)}, il mese migliore finora`,
    );
    if (!savingsRecord && selected.redditoMenoSpese > 0 && selected.risparmioPct > Math.max(...past.map((row) => row.risparmioPct))) {
      insights.push({
        kind: 'record',
        tone: 'good',
        title: 'Record del tasso di risparmio',
        detail: `${fmtPct(selected.risparmioPct)}, il valore più alto finora`,
        impact: selected.redditoMenoSpese,
      });
    }
    const bestIncome = Math.max(...past.map((row) => row.totaleEntrate));
    record(
      'Record di entrate',
      selected.totaleEntrate,
      bestIncome,
      `${fmtEur0(selected.totaleEntrate)}, ${signed(selected.totaleEntrate - bestIncome)} sul record precedente`,
    );
  }

  let streak = 0;
  let streakSum = 0;
  for (let index = selectedIndex; index >= 0 && asc[index]!.redditoMenoSpese > 0; index -= 1) {
    streak += 1;
    streakSum += asc[index]!.redditoMenoSpese;
  }
  if (streak >= MIN_STREAK) {
    insights.push({
      kind: 'streak',
      tone: 'good',
      title: `${streak} mesi positivi di fila`,
      detail: `${fmtEur0(streakSum)} risparmiati nella serie`,
      impact: selected.redditoMenoSpese,
    });
  }

  // Investments are not spend, so they stay out of this comparison.
  const spend = (row: DerivedRow): number =>
    expenseColumns.reduce((sum, column) => (column === INVESTMENTS ? sum : sum + num(row, column)), 0);
  const lastYear = past.find((row) => row.Year === selected.Year - 1 && row.MonthNum === selected.MonthNum);
  if (lastYear) {
    const diff = spend(selected) - spend(lastYear);
    if (Math.abs(diff) > MIN_DIFFERENCE) {
      insights.push({
        kind: 'yoy',
        tone: diff > 0 ? 'bad' : 'good',
        title: `Spese rispetto a ${MONTHS_IT[lastYear.DateObj.getMonth()]} ${lastYear.Year}`,
        detail: `${fmtEur0(spend(selected))}, ${signed(diff)} (investimenti esclusi)`,
        impact: Math.abs(diff),
      });
    }
  }

  return insights.sort((a, b) => b.impact - a.impact).slice(0, MAX_INSIGHTS);
}
