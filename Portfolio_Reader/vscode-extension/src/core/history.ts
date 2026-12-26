export interface Bar { date: string; close: number; volume: number }
export interface HistoryRow { date: string; price: number | null; volume: number | null; ma: number | null; obv: number | null }

/** Indicators use trading days only. Then each calendar day repeats the last known values. */
export function buildHistory(bars: readonly Bar[], start: string, end: string, maPeriod: number): HistoryRow[] {
  const byDate = new Map<string, HistoryRow>();
  let obv = 0;
  bars.forEach((bar, index) => {
    const previous = bars[index - 1];
    if (previous) obv += Math.sign(bar.close - previous.close) * bar.volume;
    const window = index + 1 >= maPeriod ? bars.slice(index + 1 - maPeriod, index + 1) : null;
    const ma = window ? window.reduce((sum, item) => sum + item.close, 0) / maPeriod : null;
    byDate.set(bar.date, { date: bar.date, price: bar.close, volume: bar.volume, ma, obv });
  });
  const rows: HistoryRow[] = [];
  let last: HistoryRow = { date: '', price: null, volume: null, ma: null, obv: null };
  const stop = Date.parse(`${end}T00:00:00Z`);
  for (let time = Date.parse(`${start}T00:00:00Z`); time <= stop; time += 86_400_000) {
    const date = new Date(time).toISOString().slice(0, 10);
    last = { ...(byDate.get(date) ?? last), date };
    rows.push(last);
  }
  return rows;
}
