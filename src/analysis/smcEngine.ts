import type {
  FuturesCandle,
  FVGZone,
  OrderBlockZone,
  SMCAnalysis,
  TimeframeAnalysis,
} from '../shared/types';

/**
 * Liquidity & SMC Engine.
 * Clearly separates confirmed structural/imbalance observations from inferred Order Blocks.
 * Never claims knowledge of exact hidden stop-loss order locations.
 */
export function analyzeSMC(
  candles: FuturesCandle[],
  tf15: TimeframeAnalysis | null,
): SMCAnalysis {
  const closed = candles.filter((c) => c.isClosed);
  const disclaimer =
    'BSL/SSL pools and Order Blocks represent structural interpretations of public price data — hidden stop-loss order locations cannot be known directly.';

  if (closed.length < 20 || !tf15) {
    return {
      equalHighs: [],
      equalLows: [],
      buySideLiquidity: [],
      sellSideLiquidity: [],
      sweeps: [],
      displacementDetected: 'NONE',
      fvgs: [],
      orderBlocks: [],
      dealingRange: null,
      disclaimer,
    };
  }

  const eqTol = 0.0022;
  const highs = tf15.pivots.filter((p) => p.type === 'HIGH');
  const lows = tf15.pivots.filter((p) => p.type === 'LOW');

  const equalHighs: SMCAnalysis['equalHighs'] = [];
  for (let i = 1; i < highs.length; i++) {
    if (Math.abs(highs[i].price - highs[i - 1].price) / Math.max(highs[i - 1].price, 1e-9) <= eqTol) {
      equalHighs.push({ price: (highs[i].price + highs[i - 1].price) / 2, count: 2, time: highs[i].time });
    }
  }
  const equalLows: SMCAnalysis['equalLows'] = [];
  for (let i = 1; i < lows.length; i++) {
    if (Math.abs(lows[i].price - lows[i - 1].price) / Math.max(lows[i - 1].price, 1e-9) <= eqTol) {
      equalLows.push({ price: (lows[i].price + lows[i - 1].price) / 2, count: 2, time: lows[i].time });
    }
  }

  const lastPrice = closed[closed.length - 1].close;
  const buySideLiquidity = [...equalHighs, ...highs.slice(-2).map((h) => ({ price: h.price, count: 1, time: h.time }))]
    .filter((x) => x.price > lastPrice)
    .slice(-3)
    .map((x) => ({
      price: x.price,
      note: x.count >= 2 ? 'Equal highs (inferred buy-side liquidity cluster)' : 'Recent swing high',
    }));

  const sellSideLiquidity = [...equalLows, ...lows.slice(-2).map((l) => ({ price: l.price, count: 1, time: l.time }))]
    .filter((x) => x.price < lastPrice)
    .slice(-3)
    .map((x) => ({
      price: x.price,
      note: x.count >= 2 ? 'Equal lows (inferred sell-side liquidity cluster)' : 'Recent swing low',
    }));

  // Confirmed sweep observations on last 12 bars
  const sweeps: SMCAnalysis['sweeps'] = [];
  const lastHigh = highs[highs.length - 2] ?? highs[highs.length - 1];
  const lastLow = lows[lows.length - 2] ?? lows[lows.length - 1];
  const scanBars = closed.slice(-12);
  for (const b of scanBars) {
    if (lastHigh && b.high > lastHigh.price && b.close < lastHigh.price) {
      sweeps.push({
        side: 'BSL_SWEEP',
        level: lastHigh.price,
        wickPrice: b.high,
        closePrice: b.close,
        time: b.closeTime,
        observationType: 'CONFIRMED_OBSERVATION',
      });
    }
    if (lastLow && b.low < lastLow.price && b.close > lastLow.price) {
      sweeps.push({
        side: 'SSL_SWEEP',
        level: lastLow.price,
        wickPrice: b.low,
        closePrice: b.close,
        time: b.closeTime,
        observationType: 'CONFIRMED_OBSERVATION',
      });
    }
  }

  // Displacement detection on last closed candle
  const atrVal = tf15.atr14 ?? Math.max(closed[closed.length - 1].high - closed[closed.length - 1].low, 1e-6);
  const lastC = closed[closed.length - 1];
  const body = lastC.close - lastC.open;
  let displacementDetected: SMCAnalysis['displacementDetected'] = 'NONE';
  if (Math.abs(body) >= atrVal * 1.35) {
    displacementDetected = body > 0 ? 'BULLISH' : 'BEARISH';
  }

  // Fair Value Gaps (3-candle confirmed imbalance)
  const fvgs: FVGZone[] = [];
  for (let i = Math.max(2, closed.length - 45); i < closed.length; i++) {
    const c1 = closed[i - 2];
    const c3 = closed[i];
    if (c3.low > c1.high && (c3.low - c1.high) / Math.max(c1.high, 1e-9) >= 0.001) {
      const filled = closed.slice(i + 1).some((x) => x.low <= c1.high);
      fvgs.push({
        id: `fvg-b-${i}`,
        type: 'BULLISH_FVG',
        priceLow: c1.high,
        priceHigh: c3.low,
        time: c3.closeTime,
        filled,
        origin: 'CONFIRMED_IMBALANCE',
      });
    } else if (c3.high < c1.low && (c1.low - c3.high) / Math.max(c1.low, 1e-9) >= 0.001) {
      const filled = closed.slice(i + 1).some((x) => x.high >= c1.low);
      fvgs.push({
        id: `fvg-s-${i}`,
        type: 'BEARISH_FVG',
        priceLow: c3.high,
        priceHigh: c1.low,
        time: c3.closeTime,
        filled,
        origin: 'CONFIRMED_IMBALANCE',
      });
    }
  }

  // Order Blocks (explicitly inferred from opposite candle preceding displacement)
  const orderBlocks: OrderBlockZone[] = [];
  for (let i = Math.max(2, closed.length - 40); i < closed.length; i++) {
    const prev = closed[i - 1];
    const curr = closed[i];
    const cBody = curr.close - curr.open;
    if (Math.abs(cBody) < atrVal * 1.35) continue;
    if (cBody > 0 && prev.close < prev.open) {
      const mitigated = closed.slice(i + 1).some((x) => x.low <= prev.high);
      orderBlocks.push({
        id: `ob-b-${i}`,
        type: 'BULLISH_OB',
        priceLow: prev.low,
        priceHigh: prev.high,
        time: prev.closeTime,
        mitigated,
        classification: 'INFERRED_INTERPRETATION',
      });
    } else if (cBody < 0 && prev.close > prev.open) {
      const mitigated = closed.slice(i + 1).some((x) => x.high >= prev.low);
      orderBlocks.push({
        id: `ob-s-${i}`,
        type: 'BEARISH_OB',
        priceLow: prev.low,
        priceHigh: prev.high,
        time: prev.closeTime,
        mitigated,
        classification: 'INFERRED_INTERPRETATION',
      });
    }
  }

  // Dealing range (Premium / Discount / Equilibrium)
  const win = closed.slice(-60);
  const rangeHigh = Math.max(...win.map((c) => c.high));
  const rangeLow = Math.min(...win.map((c) => c.low));
  const equilibrium = (rangeHigh + rangeLow) / 2;
  const band = (rangeHigh - rangeLow) * 0.08;
  const currentZone: 'PREMIUM' | 'DISCOUNT' | 'EQUILIBRIUM' =
    lastPrice > equilibrium + band
      ? 'PREMIUM'
      : lastPrice < equilibrium - band
        ? 'DISCOUNT'
        : 'EQUILIBRIUM';

  return {
    equalHighs: equalHighs.slice(-4),
    equalLows: equalLows.slice(-4),
    buySideLiquidity,
    sellSideLiquidity,
    sweeps: sweeps.slice(-6).reverse(),
    displacementDetected,
    fvgs: fvgs.filter((f) => !f.filled).slice(-6).reverse(),
    orderBlocks: orderBlocks.filter((o) => !o.mitigated).slice(-4).reverse(),
    dealingRange: { high: rangeHigh, low: rangeLow, equilibrium, currentZone },
    disclaimer,
  };
}
