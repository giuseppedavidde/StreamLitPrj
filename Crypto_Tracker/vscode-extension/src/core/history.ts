/** Value of the present quantities at past prices. */
export interface HistoryPoint { date: string; value: number }

export function portfolioHistory(
  series: ReadonlyMap<string, readonly { date: string; close: number }[]>,
  shares: ReadonlyMap<string, number>,
): HistoryPoint[] {
  const assets = [...series]
    .filter(([symbol]) => (shares.get(symbol) ?? 0) > 0)
    .map(([symbol, bars]) => ({ shares: shares.get(symbol)!, closes: new Map(bars.map((bar) => [bar.date, bar.close])), last: null as number | null }));
  const dates = [...new Set(assets.flatMap((asset) => [...asset.closes.keys()]))].sort();
  return dates.map((date) => {
    let value = 0;
    for (const asset of assets) {
      // A missing date keeps the last close, so the last day does not fall without a reason.
      asset.last = asset.closes.get(date) ?? asset.last;
      if (asset.last !== null) value += asset.last * asset.shares;
    }
    return { date, value };
  });
}
