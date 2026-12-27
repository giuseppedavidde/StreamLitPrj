/** Port of `modules/crypto_ta_utils.py`, without the network parts. */
import { pyFloat, pyRound } from './pynum';

export interface Bar { date: string; close: number; high: number; low: number; volume: number }

export interface DcaParams {
  btcWmaProx: number; btcMayerLow: number; btcMayerHigh: number; btcRsiLow: number; btcRsiHigh: number;
  altRsiExt: number; altRsiLow: number; altRsiHigh: number; altMayerLow: number; altMayerHigh: number;
}

export const DEFAULT_PARAMS: DcaParams = {
  btcWmaProx: 1.05, btcMayerLow: 0.8, btcMayerHigh: 2.4, btcRsiLow: 40, btcRsiHigh: 75,
  altRsiExt: 30, altRsiLow: 40, altRsiHigh: 70, altMayerLow: 0.8, altMayerHigh: 2.0,
};

/** pandas `ewm().mean()` with `ignore_na=False`. */
export function ewm(values: readonly number[], alpha: number, adjust: boolean, minPeriods: number): number[] {
  if (values.length === 0) return [];
  let weighted = values[0]!;
  let count = Number.isNaN(weighted) ? 0 : 1;
  let oldWeight = 1;
  const newWeight = adjust ? 1 : alpha;
  const out = [count >= minPeriods ? weighted : NaN];
  for (let i = 1; i < values.length; i += 1) {
    const current = values[i]!;
    const seen = !Number.isNaN(current);
    if (!Number.isNaN(weighted)) {
      oldWeight *= 1 - alpha;
      if (seen) {
        if (weighted !== current) weighted = (oldWeight * weighted + newWeight * current) / (oldWeight + newWeight);
        oldWeight = adjust ? oldWeight + newWeight : 1;
      }
    } else if (seen) weighted = current;
    if (seen) count += 1;
    out.push(count >= minPeriods ? weighted : NaN);
  }
  return out;
}

export const ema = (values: readonly number[], span: number): number[] => ewm(values, 2 / (span + 1), false, 1);

export function rsi(closes: readonly number[], periods = 14): number[] {
  // The first delta is NaN and stays NaN, as in pandas.
  const delta = closes.map((close, i) => (i === 0 ? NaN : close - closes[i - 1]!));
  const up = ewm(delta.map((d) => Math.max(d, 0)), 1 / periods, true, periods);
  const down = ewm(delta.map((d) => -1 * Math.min(d, 0)), 1 / periods, true, periods);
  return up.map((value, i) => 100 - 100 / (1 + value / down[i]!));
}

/** A window with a NaN gives NaN. */
export function sma(values: readonly number[], window: number): number[] {
  return values.map((_, i) => {
    if (i + 1 < window) return NaN;
    let sum = 0;
    for (let j = i + 1 - window; j <= i; j += 1) sum += values[j]!;
    return sum / window;
  });
}

/** Monday-to-Sunday weeks. The value is the last close. An empty week gives NaN. */
export function weeklyCloses(bars: readonly Bar[]): number[] {
  const out: number[] = [];
  let previous: number | null = null;
  for (const bar of bars) {
    // 1970-01-01 was a Thursday.
    const week = Math.floor((Date.parse(`${bar.date}T00:00:00Z`) / 86_400_000 + 3) / 7);
    if (previous === week) out[out.length - 1] = bar.close;
    else {
      for (let gap = previous === null ? week : previous + 1; gap < week; gap += 1) out.push(NaN);
      out.push(bar.close);
    }
    previous = week;
  }
  return out;
}

export interface Multiplier { multiplier: number; signals: string[] }

export function dcaMultiplier(
  symbol: string, price: number, rsiW: number, ema20W: number, wma200W: number, mayer: number,
  params: DcaParams = DEFAULT_PARAMS,
): Multiplier {
  let multiplier = 1;
  const signals: string[] = [];
  const valid = (value: number): boolean => !Number.isNaN(value);
  const show = (value: number, digits: number): string => pyFloat(pyRound(value, digits));
  // Thresholds that are floats in Python keep the `.0`.
  const threshold = (value: number): string => pyFloat(value);

  if (/BTC|ETH/.test(symbol.toUpperCase())) {
    if (valid(wma200W) && price <= wma200W * params.btcWmaProx) {
      multiplier += 1;
      signals.push('Vicino/Sotto 200WMA');
    }
    if (valid(mayer)) {
      if (mayer < params.btcMayerLow) {
        multiplier += 1;
        signals.push(`Mayer < ${threshold(params.btcMayerLow)} (${show(mayer, 2)})`);
      } else if (mayer > params.btcMayerHigh) {
        multiplier -= 1;
        signals.push(`Mayer > ${threshold(params.btcMayerHigh)} (${show(mayer, 2)}) - Rischio Bolla`);
      }
    }
    if (valid(rsiW)) {
      if (rsiW < params.btcRsiLow) {
        multiplier += 0.5;
        signals.push(`Weekly RSI Sottovalutato (${show(rsiW, 1)})`);
      } else if (rsiW > params.btcRsiHigh) {
        multiplier -= 0.5;
        signals.push(`Weekly RSI Ipercomprato (${show(rsiW, 1)})`);
      }
    }
  } else {
    if (valid(rsiW)) {
      if (rsiW < params.altRsiExt) {
        multiplier += 1;
        signals.push(`Weekly RSI Estremo Ipervenduto (${show(rsiW, 1)})`);
      } else if (rsiW < params.altRsiLow) {
        multiplier += 0.5;
        signals.push(`Weekly RSI Sottovalutato (${show(rsiW, 1)})`);
      } else if (rsiW > params.altRsiHigh) {
        multiplier -= 1;
        signals.push(`Weekly RSI Ipercomprato (${show(rsiW, 1)})`);
      }
    }
    if (valid(ema20W) && price < ema20W) {
      multiplier += 0.5;
      signals.push('Sotto EMA20 Weekly');
    }
    if (valid(mayer)) {
      if (mayer < params.altMayerLow) {
        multiplier += 0.5;
        signals.push(`Mayer < ${threshold(params.altMayerLow)} (${show(mayer, 2)})`);
      } else if (mayer > params.altMayerHigh) {
        multiplier -= 0.5;
        signals.push(`Mayer > ${threshold(params.altMayerHigh)} (${show(mayer, 2)})`);
      }
    }
  }
  return { multiplier: Math.max(0, multiplier), signals: signals.length ? signals : ['Nessun segnale macro di rilievo'] };
}

export interface VolumeInfo { trend: 'HIGH' | 'LOW'; text: string; pattern: string | null }

export function volumeInfo(current: number, average: number, source: string): VolumeInfo {
  const amount = Number.isFinite(current) ? pyRound(current).toLocaleString('en-US') : 'nan';
  let trend: VolumeInfo['trend'] = 'LOW';
  let text = `${amount} [${source}]`;
  let pattern: string | null = null;
  if (current === 0 && (Number.isNaN(average) || average === 0)) {
    text = 'Non Disponibile (Missing Volume Data)';
  } else if (!Number.isNaN(average) && average > 0) {
    const ratio = current / average;
    if (ratio >= 1.2) trend = 'HIGH';
    if (ratio > 1.5) {
      pattern = `Volume Spike! (${pyFloat(pyRound(ratio, 1))}x la media a 20g)`;
      text += ` (Sopra la media, ${pyFloat(pyRound(ratio, 1))}x)`;
    } else if (ratio < 0.7) text += ' (Sotto la media)';
    else text += ' (Nella media)';
  }
  return { trend, text, pattern };
}

export interface Analysis {
  currentPrice: number;
  trend: string;
  rsi: number | null;
  ema20: number | null;
  ema50: number | null;
  sma200: number;
  dailyVolatility: string;
  volumeInfo: string;
  volumeTrend: 'HIGH' | 'LOW';
  patterns: string[];
  smartDca: Multiplier;
}

/** Sample standard deviation of the daily returns, in percent. */
function volatility(closes: readonly number[]): number {
  const returns = closes.slice(1).map((close, i) => close / closes[i]! - 1).filter((value) => !Number.isNaN(value));
  if (returns.length < 2) return NaN;
  const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
  return Math.sqrt(returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (returns.length - 1)) * 100;
}

export function analyze(symbol: string, bars: readonly Bar[], params: DcaParams = DEFAULT_PARAMS): Analysis | null {
  if (bars.length < 50) return null;
  const closes = bars.map((bar) => bar.close);
  const last = bars[bars.length - 1]!;
  const at = (series: number[]): number => series[series.length - 1]!;
  const round = (value: number, digits: number): number | null => (Number.isNaN(value) ? null : pyRound(value, digits));

  const price = pyRound(last.close, 4);
  const dayRsi = round(at(rsi(closes)), 2);
  const ema20 = round(at(ema(closes, 20)), 4);
  const ema50 = round(at(ema(closes, 50)), 4);
  const sma200 = at(sma(closes, 200));
  const mayer = last.close / sma200;

  const weekly = weeklyCloses(bars);
  const smartDca = dcaMultiplier(symbol, price, at(rsi(weekly)), at(ema(weekly, 20)), at(sma(weekly, 200)), mayer, params);

  let trend = 'Unknown';
  if (ema20 !== null && ema50 !== null) {
    trend = ema20 > ema50 ? 'Bullish (EMA20 > EMA50)' : ema20 < ema50 ? 'Bearish (EMA20 < EMA50)' : 'Neutral';
  }
  const patterns: string[] = [];
  if (dayRsi !== null) {
    if (dayRsi < 30) patterns.push('Oversold (Ipervenduto)');
    else if (dayRsi > 70) patterns.push('Overbought (Ipercomprato)');
  }
  const deviation = volatility(closes);
  const today = ((last.high - last.low) / last.close) * 100;
  if (today > 5) patterns.push(`Spike Volatilita' Giornaliera (${pyFloat(pyRound(today, 1))}%)`);

  const volume = volumeInfo(last.volume, at(sma(bars.map((bar) => bar.volume), 20)), 'Yahoo Finance');
  if (volume.pattern) patterns.push(volume.pattern);

  return {
    currentPrice: price, trend, rsi: dayRsi, ema20, ema50, sma200: pyRound(sma200, 4),
    dailyVolatility: `${pyFloat(Number.isNaN(deviation) ? 0 : pyRound(deviation, 2))}%`,
    volumeInfo: volume.text, volumeTrend: volume.trend, patterns, smartDca,
  };
}
