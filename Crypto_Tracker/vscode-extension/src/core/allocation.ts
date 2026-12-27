/** Splits a budget by the Smart DCA multipliers. Works in cents. */

export interface AllocationItem {
  symbol: string;
  multiplier: number;
  price: number | null;
  shares: number | null;
  invested: number | null;
}

export interface AllocationLine {
  symbol: string;
  multiplier: number;
  eur: number;
  reason: string | null;
  avgBefore: number | null;
  avgAfter: number | null;
}

export function allocate(budget: number, items: readonly AllocationItem[]): AllocationLine[] {
  const total = Number.isFinite(budget) && budget > 0 ? Math.round(budget * 100) : 0;
  const weights = items.map((item) => (item.price !== null && item.price > 0 ? Math.max(0, item.multiplier) : 0));
  const sum = weights.reduce((a, b) => a + b, 0);
  const exact = weights.map((weight) => (sum > 0 ? (total * weight) / sum : 0));
  const cents = exact.map(Math.floor);
  let left = sum > 0 ? total - cents.reduce((a, b) => a + b, 0) : 0;
  // Largest remainders first. The sort is stable, so the input order decides a tie.
  const order = exact.map((value, i) => i).filter((i) => weights[i]! > 0)
    .sort((a, b) => (exact[b]! - cents[b]!) - (exact[a]! - cents[a]!));
  for (let i = 0; left > 0 && order.length > 0; i += 1, left -= 1) cents[order[i % order.length]!]! += 1;

  return items.map((item, i) => {
    const eur = cents[i]! / 100;
    const priced = item.price !== null && item.price > 0;
    const known = item.shares !== null && item.invested !== null;
    const avgBefore = known && item.shares! > 0 ? item.invested! / item.shares! : null;
    const shares = priced && known ? item.shares! + eur / item.price! : 0;
    return {
      symbol: item.symbol,
      multiplier: item.multiplier,
      eur,
      reason: !priced ? 'Prezzo non disponibile' : item.multiplier <= 0 ? 'Moltiplicatore 0: nessun acquisto' : null,
      avgBefore,
      avgAfter: shares > 0 ? (item.invested! + eur) / shares : null,
    };
  });
}
