import { describe, expect, it } from 'vitest';
import { analyze, dcaMultiplier, ema, rsi, sma, weeklyCloses, type Bar } from '../src/core/ta';
import { close, golden } from './golden';

type Series = [number, number | null][];

describe('parity with crypto_ta_utils.py', () => {
  for (const item of golden.ta as { name: string; bars: Bar[]; series: Record<string, Series>; results: Record<string, any> }[]) {
    it(item.name, () => {
      const closes = item.bars.map((bar) => bar.close);
      const weekly = weeklyCloses(item.bars);
      const mine: Record<string, number[]> = {
        rsi: rsi(closes), ema20: ema(closes, 20), ema50: ema(closes, 50), sma200: sma(closes, 200),
        weekly, rsiW: rsi(weekly), ema20W: ema(weekly, 20), sma200W: sma(weekly, 200),
      };
      for (const [name, series] of Object.entries(item.series)) {
        for (const [index, value] of series) close(mine[name]![index], value, `${name}[${index}]`);
      }
      for (const [symbol, expected] of Object.entries(item.results)) {
        const got = analyze(symbol, item.bars);
        if (expected.smart_dca === undefined) {
          expect(got).toBeNull();
          continue;
        }
        expect(got!.trend).toBe(expected.trend);
        close(got!.currentPrice, expected.current_price, 'price');
        close(got!.rsi, expected.rsi === 'N/A' ? null : expected.rsi, 'rsi');
        close(got!.ema20, expected.ema_20, 'ema20');
        close(got!.ema50, expected.ema_50, 'ema50');
        close(got!.sma200, expected.sma_200, 'sma200');
        expect(got!.dailyVolatility).toBe(expected.daily_volatility);
        expect(got!.volumeInfo).toBe(expected.volume_info);
        expect(got!.volumeTrend).toBe(expected.volume_trend);
        expect(got!.patterns).toEqual(expected.patterns);
        expect(got!.smartDca.signals).toEqual(expected.smart_dca.signals);
        close(got!.smartDca.multiplier, expected.smart_dca.multiplier, 'multiplier');
      }
    });
  }

  it('gives the same multiplier on each side of each threshold', () => {
    for (const item of golden.multipliers as { symbol: string; args: (number | null)[]; expected: { multiplier: number; signals: string[] } }[]) {
      const [price, rsiW, ema20W, wma200W, mayer] = item.args.map((value) => value ?? NaN) as [number, number, number, number, number];
      expect(dcaMultiplier(item.symbol, price, rsiW, ema20W, wma200W, mayer), JSON.stringify(item)).toEqual(item.expected);
    }
  });
});
