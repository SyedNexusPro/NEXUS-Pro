import type { FuturesCandle, VolatilityRegime } from '../shared/types';

export function ema(values: number[], period: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  if (values.length < period || period <= 0) return out;
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let curr = sum / period;
  out[period - 1] = curr;
  for (let i = period; i < values.length; i++) {
    curr = values[i] * k + curr * (1 - k);
    out[i] = curr;
  }
  return out;
}

export function rsi(closes: number[], period = 14): (number | null)[] {
  const out: (number | null)[] = new Array(closes.length).fill(null);
  if (closes.length <= period) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gain += diff;
    else loss -= diff;
  }
  gain /= period;
  loss /= period;
  out[period] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    gain = (gain * (period - 1) + Math.max(diff, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-diff, 0)) / period;
    out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  }
  return out;
}

export function macd(closes: number[], fast = 12, slow = 26, signal = 9) {
  const ef = ema(closes, fast);
  const es = ema(closes, slow);
  const line: (number | null)[] = closes.map((_, i) =>
    ef[i] !== null && es[i] !== null ? ef[i]! - es[i]! : null,
  );
  const valid: number[] = [];
  const idx: number[] = [];
  line.forEach((v, i) => {
    if (v !== null) {
      valid.push(v);
      idx.push(i);
    }
  });
  const sigRaw = ema(valid, signal);
  const sig: (number | null)[] = new Array(closes.length).fill(null);
  const hist: (number | null)[] = new Array(closes.length).fill(null);
  sigRaw.forEach((s, j) => {
    const i = idx[j];
    sig[i] = s;
    if (s !== null && line[i] !== null) hist[i] = line[i]! - s;
  });
  return { line, signal: sig, histogram: hist };
}

export function atr(candles: FuturesCandle[], period = 14): (number | null)[] {
  const out: (number | null)[] = new Array(candles.length).fill(null);
  if (candles.length <= period) return out;
  const tr: number[] = [candles[0].high - candles[0].low];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const pc = candles[i - 1].close;
    tr.push(Math.max(c.high - c.low, Math.abs(c.high - pc), Math.abs(c.low - pc)));
  }
  let val = tr.slice(1, period + 1).reduce((a, b) => a + b, 0) / period;
  out[period] = val;
  for (let i = period + 1; i < candles.length; i++) {
    val = (val * (period - 1) + tr[i]) / period;
    out[i] = val;
  }
  return out;
}

export function adx(candles: FuturesCandle[], period = 14): number | null {
  if (candles.length < period * 2 + 2) return null;
  const plus: number[] = [];
  const minus: number[] = [];
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const p = candles[i - 1];
    const up = c.high - p.high;
    const dn = p.low - c.low;
    plus.push(up > dn && up > 0 ? up : 0);
    minus.push(dn > up && dn > 0 ? dn : 0);
    trs.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close)));
  }
  let sTR = trs.slice(0, period).reduce((a, b) => a + b, 0);
  let sP = plus.slice(0, period).reduce((a, b) => a + b, 0);
  let sM = minus.slice(0, period).reduce((a, b) => a + b, 0);
  const dx: number[] = [];
  for (let i = period; i < trs.length; i++) {
    sTR = sTR - sTR / period + trs[i];
    sP = sP - sP / period + plus[i];
    sM = sM - sM / period + minus[i];
    const pdi = sTR > 0 ? (100 * sP) / sTR : 0;
    const mdi = sTR > 0 ? (100 * sM) / sTR : 0;
    const den = pdi + mdi;
    dx.push(den > 0 ? (100 * Math.abs(pdi - mdi)) / den : 0);
  }
  if (dx.length < period) return null;
  let val = dx.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < dx.length; i++) val = (val * (period - 1) + dx[i]) / period;
  return Number.isFinite(val) ? val : null;
}

export function classifyVolatility(atrPct: number | null, atrRatio: number | null): VolatilityRegime {
  if (atrPct !== null && atrPct >= 3.5) return 'EXTREME';
  if (atrRatio !== null && atrRatio >= 1.45) return 'HIGH_EXPANSION';
  if (atrRatio !== null && atrRatio <= 0.72) return 'LOW_COMPRESSION';
  return 'NORMAL';
}

export function pearsonCorrelation(a: number[], b: number[]): number | null {
  const n = Math.min(a.length, b.length);
  if (n < 12) return null;
  const x = a.slice(-n);
  const y = b.slice(-n);
  const rx: number[] = [];
  const ry: number[] = [];
  for (let i = 1; i < n; i++) {
    if (x[i - 1] > 0 && y[i - 1] > 0) {
      rx.push((x[i] - x[i - 1]) / x[i - 1]);
      ry.push((y[i] - y[i - 1]) / y[i - 1]);
    }
  }
  if (rx.length < 10) return null;
  const meanX = rx.reduce((s, v) => s + v, 0) / rx.length;
  const meanY = ry.reduce((s, v) => s + v, 0) / ry.length;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < rx.length; i++) {
    const dx = rx[i] - meanX;
    const dy = ry[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  const den = Math.sqrt(denX * denY);
  return den > 0 ? Math.max(-1, Math.min(1, num / den)) : null;
}
