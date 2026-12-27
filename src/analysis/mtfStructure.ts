import type {
  FuturesCandle,
  FuturesTimeframe,
  MarketTrend,
  StructureSignalEvent,
  SwingPivot,
  TimeframeAnalysis,
} from '../shared/types';
import { adx, atr, classifyVolatility, ema, macd, rsi } from './indicators';

/**
 * Multi-timeframe non-repainting structure analyzer.
 * Strictly evaluates closed candles only for confirmed signals and pivots.
 */
export function analyzeTimeframe(
  candles: FuturesCandle[],
  timeframe: FuturesTimeframe,
  leftBars = 3,
  rightBars = 3,
): TimeframeAnalysis | null {
  const closed = candles.filter((c) => c.isClosed);
  if (closed.length < 25) return null;

  const closes = closed.map((c) => c.close);
  const last = closed[closed.length - 1];
  const lastPrice = last.close;

  const ema20Arr = ema(closes, 20);
  const ema50Arr = ema(closes, 50);
  const ema200Arr = ema(closes, 200);
  const rsiArr = rsi(closes, 14);
  const macdRes = macd(closes, 12, 26, 9);
  const atrArr = atr(closed, 14);
  const adxVal = adx(closed, 14);

  const i = closed.length - 1;
  const ema20 = ema20Arr[i];
  const ema50 = ema50Arr[i];
  const ema200 = ema200Arr[i];
  const rsi14 = rsiArr[i];
  const atr14 = atrArr[i];
  const atrPct = atr14 !== null && lastPrice > 0 ? (atr14 / lastPrice) * 100 : null;
  const validAtrs = atrArr.slice(-50).filter((v): v is number => v !== null);
  const avgAtr = validAtrs.length >= 10 ? validAtrs.reduce((a, b) => a + b, 0) / validAtrs.length : null;
  const atrRatio = atr14 !== null && avgAtr && avgAtr > 0 ? atr14 / avgAtr : null;

  const volWin = closed.slice(Math.max(0, i - 20), i).map((c) => c.volume);
  const avgVol = volWin.length >= 5 ? volWin.reduce((a, b) => a + b, 0) / volWin.length : null;
  const relativeVolume = avgVol && avgVol > 0 ? last.volume / avgVol : null;

  const macdHistogram = macdRes.histogram[i];
  const macdHistogramPrev = i > 0 ? macdRes.histogram[i - 1] : null;
  const macdHistogramDelta =
    macdHistogram !== null && macdHistogramPrev !== null ? macdHistogram - macdHistogramPrev : null;

  // Non-repainting confirmed pivots
  const pivots: SwingPivot[] = [];
  let prevH: number | null = null;
  let prevL: number | null = null;
  const eqTol = 0.0018;

  for (let p = leftBars; p <= closed.length - 1 - rightBars; p++) {
    const c = closed[p];
    let isH = true;
    let isL = true;
    for (let j = p - leftBars; j <= p + rightBars; j++) {
      if (j === p) continue;
      if (closed[j].high >= c.high) isH = false;
      if (closed[j].low <= c.low) isL = false;
      if (!isH && !isL) break;
    }
    if (isH) {
      let label: SwingPivot['label'] = 'START';
      if (prevH !== null) {
        const diff = (c.high - prevH) / Math.max(prevH, 1e-9);
        label = Math.abs(diff) <= eqTol ? 'EQH' : diff > 0 ? 'HH' : 'LH';
      }
      prevH = c.high;
      pivots.push({
        index: p,
        time: c.closeTime,
        price: c.high,
        type: 'HIGH',
        label,
        confirmed: true,
        confirmedAtIndex: p + rightBars,
      });
    }
    if (isL) {
      let label: SwingPivot['label'] = 'START';
      if (prevL !== null) {
        const diff = (c.low - prevL) / Math.max(prevL, 1e-9);
        label = Math.abs(diff) <= eqTol ? 'EQL' : diff > 0 ? 'HL' : 'LL';
      }
      prevL = c.low;
      pivots.push({
        index: p,
        time: c.closeTime,
        price: c.low,
        type: 'LOW',
        label,
        confirmed: true,
        confirmedAtIndex: p + rightBars,
      });
    }
  }

  // Chronological BOS / CHoCH replay
  const structureEvents: StructureSignalEvent[] = [];
  const byConfirm = new Map<number, SwingPivot[]>();
  for (const pv of pivots) {
    if (pv.confirmedAtIndex !== undefined) {
      const arr = byConfirm.get(pv.confirmedAtIndex) ?? [];
      arr.push(pv);
      byConfirm.set(pv.confirmedAtIndex, arr);
    }
  }
  let trend: MarketTrend = 'RANGING';
  let refH: SwingPivot | null = null;
  let refL: SwingPivot | null = null;

  for (let idx = 1; idx < closed.length; idx++) {
    const nc = byConfirm.get(idx);
    if (nc) {
      for (const pv of nc) {
        if (pv.type === 'HIGH') refH = pv;
        else refL = pv;
      }
    }
    if (!refH || !refL) continue;
    const c = closed[idx];
    const prev = closed[idx - 1];
    if (c.close > refH.price && prev.close <= refH.price) {
      const isChoch = trend === 'BEARISH';
      structureEvents.push({
        id: `${timeframe}-${isChoch ? 'choch' : 'bos'}-b-${idx}`,
        type: isChoch ? 'CHOCH_BULL' : 'BOS_BULL',
        price: refH.price,
        time: c.closeTime,
        barIndex: idx,
        description: `${timeframe.toUpperCase()} ${isChoch ? 'Bullish CHoCH' : 'Bullish BOS'} above ${refH.price.toFixed(4)}`,
      });
      trend = 'BULLISH';
    } else if (c.close < refL.price && prev.close >= refL.price) {
      const isChoch = trend === 'BULLISH';
      structureEvents.push({
        id: `${timeframe}-${isChoch ? 'choch' : 'bos'}-s-${idx}`,
        type: isChoch ? 'CHOCH_BEAR' : 'BOS_BEAR',
        price: refL.price,
        time: c.closeTime,
        barIndex: idx,
        description: `${timeframe.toUpperCase()} ${isChoch ? 'Bearish CHoCH' : 'Bearish BOS'} below ${refL.price.toFixed(4)}`,
      });
      trend = 'BEARISH';
    }
  }

  // Fallback blend with EMA alignment when swings haven't resolved clearly
  const lastH = [...pivots].reverse().find((p) => p.type === 'HIGH');
  const lastL = [...pivots].reverse().find((p) => p.type === 'LOW');
  if (lastH?.label === 'HH' && lastL?.label === 'HL') trend = 'BULLISH';
  else if (lastH?.label === 'LH' && lastL?.label === 'LL') trend = 'BEARISH';
  else if (ema20 !== null && ema50 !== null) {
    if (lastPrice > ema20 && ema20 > ema50 && (adxVal ?? 20) >= 20) trend = 'BULLISH';
    else if (lastPrice < ema20 && ema20 < ema50 && (adxVal ?? 20) >= 20) trend = 'BEARISH';
    else if ((adxVal ?? 20) < 16) trend = 'RANGING';
  }

  const volatilityRegime = classifyVolatility(atrPct, atrRatio);
  const lastEvt = structureEvents[structureEvents.length - 1];

  let phase: TimeframeAnalysis['phase'] = 'TRANSITIONAL';
  if (volatilityRegime === 'HIGH_EXPANSION') phase = 'RANGE_EXPANSION';
  else if (lastEvt?.type.startsWith('CHOCH') && closed.length - lastEvt.barIndex <= 6) phase = 'TREND_REVERSAL';
  else if (trend !== 'RANGING' && (adxVal ?? 0) >= 22) phase = 'TREND_CONTINUATION';
  else if (trend === 'RANGING' || volatilityRegime === 'LOW_COMPRESSION') phase = 'CONSOLIDATION';

  return {
    timeframe,
    candleCount: closed.length,
    lastClosedTime: last.closeTime,
    lastPrice,
    trend,
    ema20,
    ema50,
    ema200,
    rsi14,
    atr14,
    atrPct,
    adx14: adxVal,
    relativeVolume,
    macdHistogram,
    macdHistogramDelta,
    volatilityRegime,
    phase,
    pivots: pivots.slice(-24),
    structureEvents: structureEvents.slice(-12).reverse(),
    lastClosedCandleBullish: last.close >= last.open,
  };
}
