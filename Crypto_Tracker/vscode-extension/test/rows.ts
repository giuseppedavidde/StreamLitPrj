import { evaluate, type Row } from '../src/core/holdings';

/** A synthetic row: average cost 100, so the price is 100 plus the percent. */
export function row(symbol: string, price: number | null, shares = 1, cost: number | null = 100): Row {
  const holding = { symbol, name: symbol, shares, cost, invested: (cost ?? 0) * shares, lastBuy: '', lastStaking: '' };
  return evaluate([holding], new Map(price === null ? [] : [[symbol, price]]))[0]!;
}
