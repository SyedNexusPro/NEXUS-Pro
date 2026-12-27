import type {
  DevelopingStructure,
  FuturesCandle,
  FuturesTimeframe,
  TimeframeAnalysis,
  VolumeProfile,
  VolumeProfileBin,
  WyckoffAnalysis,
  WyckoffEvent,
} from '../shared/types';

/**
 * Separates developing/unclosed structure from confirmed non-repainting closed-candle pivots.
 * Also detects active range formation and trend exhaustion candidates.
 */
export function analyzeDevelopingStructure(
  candles15m: FuturesCandle[],
  tf15: TimeframeAnalysis | null,
  swingLookbackBars = 3,
): DevelopingStructure {
  const disclaimer =
    'Developing structure reflects the live forming candle and recent swing compression; it is unconfirmed until candle close and must never repaint confirmed pivots.';
  const swingMethodLabel = `Confirmed symmetric pivot (${swingLookbackBars}L / ${swingLookbackBars}R closed bars)`;

  if (candles15m.length === 0) {
    return {
      formingCandleBullish: null,
      formingCandleRangePct: null,
      developingBias: 'NEUTRAL',
      rangeFormationActive: false,
      rangeHigh: null,
      rangeLow: null,
      trendExhaustionCandidate: false,
      exhaustionReason: null,
      swingMethodLabel,
      disclaimer,
    };
  }

  const tail = candles15m[candles15m.length - 1];
  const formingCandleBullish = !tail.isClosed ? tail.close >= tail.open : null;
  const formingCandleRangePct =
    !tail.isClosed && tail.open > 0 ? ((tail.high - tail.low) / tail.open) * 100 : null;

  const closed = candles15m.filter((c) => c.isClosed).slice(-36);
  let rangeFormationActive = false;
  let rangeHigh: number | null = null;
  let rangeLow: number | null = null;
  if (closed.length >= 20) {
    const hi = Math.max(...closed.map((c) => c.high));
    const lo = Math.min(...closed.map((c) => c.low));
    const mid = (hi + lo) / 2;
    const widthPct = mid > 0 ? ((hi - lo) / mid) * 100 : 0;
    rangeHigh = hi;
    rangeLow = lo;
    rangeFormationActive =
      (tf15?.adx14 ?? 20) < 20 && widthPct > 0.4 && widthPct < 4.5;
  }

  let trendExhaustionCandidate = false;
  let exhaustionReason: string | null = null;
  if (tf15 && closed.length >= 10) {
    if (
      tf15.trend === 'BULLISH' &&
      tf15.rsi14 !== null &&
      tf15.rsi14 >= 72 &&
      tf15.macdHistogramDelta !== null &&
      tf15.macdHistogramDelta < 0
    ) {
      trendExhaustionCandidate = true;
      exhaustionReason = `Bullish momentum fading (RSI ${tf15.rsi14.toFixed(1)}, declining MACD histogram).`;
    } else if (
      tf15.trend === 'BEARISH' &&
      tf15.rsi14 !== null &&
      tf15.rsi14 <= 28 &&
      tf15.macdHistogramDelta !== null &&
      tf15.macdHistogramDelta > 0
    ) {
      trendExhaustionCandidate = true;
      exhaustionReason = `Bearish momentum fading (RSI ${tf15.rsi14.toFixed(1)}, rising MACD histogram).`;
    }
  }

  let developingBias: DevelopingStructure['developingBias'] = 'NEUTRAL';
  if (formingCandleBullish === true) developingBias = 'BULLISH';
  else if (formingCandleBullish === false) developingBias = 'BEARISH';
  else if (tf15?.trend === 'BULLISH') developingBias = 'BULLISH';
  else if (tf15?.trend === 'BEARISH') developingBias = 'BEARISH';

  return {
    formingCandleBullish,
    formingCandleRangePct,
    developingBias,
    rangeFormationActive,
    rangeHigh,
    rangeLow,
    trendExhaustionCandidate,
    exhaustionReason,
    swingMethodLabel,
    disclaimer,
  };
}

/**
 * Fixed-bin Volume Profile (Auction Market Theory):
 * Computes Point of Control (POC), Value Area High/Low (70% volume), HVNs, and LVNs.
 */
export function computeVolumeProfile(candles: FuturesCandle[], numBins = 24): VolumeProfile {
  const closed = candles.filter((c) => c.isClosed).slice(-120);
  const note =
    'Volume profile is approximated from candle OHLCV quote volume distributed across price bins (not tick-level TPO).';

  if (closed.length < 15) {
    return {
      available: false,
      poc: null,
      vah: null,
      val: null,
      hvns: [],
      lvns: [],
      bins: [],
      totalVolume: 0,
      note,
    };
  }

  const globalLow = Math.min(...closed.map((c) => c.low));
  const globalHigh = Math.max(...closed.map((c) => c.high));
  const span = globalHigh - globalLow;
  if (span <= 0) {
    return {
      available: false,
      poc: null,
      vah: null,
      val: null,
      hvns: [],
      lvns: [],
      bins: [],
      totalVolume: 0,
      note,
    };
  }

  const step = span / numBins;
  const vols = new Array<number>(numBins).fill(0);
  let totalVolume = 0;

  for (const c of closed) {
    const typical = (c.high + c.low + c.close) / 3;
    const rawIdx = Math.floor((typical - globalLow) / step);
    const idx = Math.max(0, Math.min(numBins - 1, rawIdx));
    const v = c.quoteVolume > 0 ? c.quoteVolume : c.volume;
    vols[idx] += v;
    totalVolume += v;
  }

  if (totalVolume <= 0) {
    return {
      available: false,
      poc: null,
      vah: null,
      val: null,
      hvns: [],
      lvns: [],
      bins: [],
      totalVolume: 0,
      note,
    };
  }

  let pocIdx = 0;
  for (let i = 1; i < numBins; i++) {
    if (vols[i] > vols[pocIdx]) pocIdx = i;
  }

  // Expand value area outward from POC until 70% of total volume is covered
  let vaLowIdx = pocIdx;
  let vaHighIdx = pocIdx;
  let vaVol = vols[pocIdx];
  const target = totalVolume * 0.7;

  while (vaVol < target && (vaLowIdx > 0 || vaHighIdx < numBins - 1)) {
    const nextLowVol = vaLowIdx > 0 ? vols[vaLowIdx - 1] : -1;
    const nextHighVol = vaHighIdx < numBins - 1 ? vols[vaHighIdx + 1] : -1;
    if (nextHighVol >= nextLowVol && vaHighIdx < numBins - 1) {
      vaHighIdx += 1;
      vaVol += vols[vaHighIdx];
    } else if (vaLowIdx > 0) {
      vaLowIdx -= 1;
      vaVol += vols[vaLowIdx];
    } else break;
  }

  const avgBinVol = totalVolume / numBins;
  const hvns: number[] = [];
  const lvns: number[] = [];

  const bins: VolumeProfileBin[] = vols.map((volume, i) => {
    const priceLow = globalLow + i * step;
    const priceHigh = priceLow + step;
    const priceMid = (priceLow + priceHigh) / 2;
    let classification: VolumeProfileBin['classification'] = 'NORMAL';
    if (i === pocIdx) {
      classification = 'POC';
    } else if (volume >= avgBinVol * 1.45) {
      classification = 'HVN';
      hvns.push(priceMid);
    } else if (volume <= avgBinVol * 0.45 && volume > 0) {
      classification = 'LVN';
      lvns.push(priceMid);
    } else if (i >= vaLowIdx && i <= vaHighIdx) {
      classification = 'VAH_AREA';
    }
    return {
      priceLow,
      priceHigh,
      priceMid,
      volume,
      pctOfTotal: (volume / totalVolume) * 100,
      classification,
    };
  });

  return {
    available: true,
    poc: bins[pocIdx].priceMid,
    vah: bins[vaHighIdx].priceHigh,
    val: bins[vaLowIdx].priceLow,
    hvns,
    lvns,
    bins,
    totalVolume,
    note,
  };
}

/**
 * Rule-based Wyckoff candidate/developing/confirmed recognizer.
 * Never claims certainty from visual resemblance alone.
 */
export function analyzeWyckoff(
  candles15m: FuturesCandle[],
  tf15: TimeframeAnalysis | null,
  tf1h: TimeframeAnalysis | null,
  timeframe: FuturesTimeframe = '15m',
): WyckoffAnalysis {
  const disclaimer =
    'Rule-based Wyckoff phase labels are analytical candidates derived from closed-candle range bounds, volume, and breaks — not guaranteed institutional footprints.';
  const closed = candles15m.filter((c) => c.isClosed).slice(-60);

  if (closed.length < 30 || !tf15) {
    return {
      available: false,
      primaryPhase: 'UNCLASSIFIED',
      stage: 'CANDIDATE',
      events: [],
      disclaimer,
    };
  }

  const events: WyckoffEvent[] = [];
  const base = closed.slice(0, -10);
  const recent = closed.slice(-10);
  const rangeHigh = Math.max(...base.map((c) => c.high));
  const rangeLow = Math.min(...base.map((c) => c.low));
  const rangeWidthPct = rangeLow > 0 ? ((rangeHigh - rangeLow) / rangeLow) * 100 : 0;
  const avgVol = base.reduce((s, c) => s + c.volume, 0) / Math.max(1, base.length);
  const last = closed[closed.length - 1];
  const prev = closed[closed.length - 2];

  const isTightRange = rangeWidthPct > 0.6 && rangeWidthPct < 7.5 && (tf15.adx14 ?? 20) < 23;
  const htfBull = tf1h?.trend === 'BULLISH';
  const htfBear = tf1h?.trend === 'BEARISH';

  // Accumulation / Reaccumulation vs Distribution / Redistribution
  if (isTightRange) {
    if (htfBull) {
      events.push({
        type: 'REACCUMULATION',
        stage: 'DEVELOPING',
        timeframe,
        priceLevel: (rangeHigh + rangeLow) / 2,
        time: last.closeTime,
        evidence: `Tight ${rangeWidthPct.toFixed(2)}% consolidation within bullish 1H trend.`,
      });
    } else if (htfBear) {
      events.push({
        type: 'REDISTRIBUTION',
        stage: 'DEVELOPING',
        timeframe,
        priceLevel: (rangeHigh + rangeLow) / 2,
        time: last.closeTime,
        evidence: `Tight ${rangeWidthPct.toFixed(2)}% consolidation within bearish 1H trend.`,
      });
    } else if (last.close >= (rangeHigh + rangeLow) / 2) {
      events.push({
        type: 'ACCUMULATION',
        stage: 'CANDIDATE',
        timeframe,
        priceLevel: rangeLow,
        time: last.closeTime,
        evidence: `Trading range (${rangeWidthPct.toFixed(2)}%) holding upper half with ADX ${tf15.adx14?.toFixed(1) ?? 'N/A'}.`,
      });
    } else {
      events.push({
        type: 'DISTRIBUTION',
        stage: 'CANDIDATE',
        timeframe,
        priceLevel: rangeHigh,
        time: last.closeTime,
        evidence: `Trading range (${rangeWidthPct.toFixed(2)}%) pressing lower half with ADX ${tf15.adx14?.toFixed(1) ?? 'N/A'}.`,
      });
    }
  }

  // Spring (undercut rangeLow & reclaim above on close)
  const springBar = recent.find((c) => c.low < rangeLow && c.close > rangeLow);
  if (springBar) {
    const highVol = springBar.volume >= avgVol * 1.2;
    events.push({
      type: 'SPRING',
      stage: highVol ? 'CONFIRMED' : 'DEVELOPING',
      timeframe,
      priceLevel: rangeLow,
      time: springBar.closeTime,
      evidence: `Wick swept below range low ${rangeLow.toFixed(4)} and reclaimed (${highVol ? 'elevated volume' : 'moderate volume'}).`,
    });
  }

  // Upthrust (pierce rangeHigh & close back below)
  const utBar = recent.find((c) => c.high > rangeHigh && c.close < rangeHigh);
  if (utBar) {
    const highVol = utBar.volume >= avgVol * 1.2;
    events.push({
      type: 'UPTHRUST',
      stage: highVol ? 'CONFIRMED' : 'DEVELOPING',
      timeframe,
      priceLevel: rangeHigh,
      time: utBar.closeTime,
      evidence: `Wick pierced above range high ${rangeHigh.toFixed(4)} and rejected back inside (${highVol ? 'elevated volume' : 'moderate volume'}).`,
    });
  }

  // Sign of Strength / Weakness (decisive break outside range with RVOL)
  if (last.close > rangeHigh && last.volume >= avgVol * 1.25) {
    events.push({
      type: 'SIGN_OF_STRENGTH',
      stage: prev.close > rangeHigh ? 'CONFIRMED' : 'DEVELOPING',
      timeframe,
      priceLevel: rangeHigh,
      time: last.closeTime,
      evidence: `Closed above range high ${rangeHigh.toFixed(4)} on ${(last.volume / Math.max(avgVol, 1e-9)).toFixed(2)}x avg volume.`,
    });
  } else if (last.close < rangeLow && last.volume >= avgVol * 1.25) {
    events.push({
      type: 'SIGN_OF_WEAKNESS',
      stage: prev.close < rangeLow ? 'CONFIRMED' : 'DEVELOPING',
      timeframe,
      priceLevel: rangeLow,
      time: last.closeTime,
      evidence: `Closed below range low ${rangeLow.toFixed(4)} on ${(last.volume / Math.max(avgVol, 1e-9)).toFixed(2)}x avg volume.`,
    });
  }

  // Test after spring or upthrust
  if (springBar && Math.abs(last.low - rangeLow) / Math.max(rangeLow, 1e-9) <= 0.008 && last.close > rangeLow && last.volume < avgVol * 0.9) {
    events.push({
      type: 'TEST',
      stage: 'CANDIDATE',
      timeframe,
      priceLevel: rangeLow,
      time: last.closeTime,
      evidence: 'Lower-volume retest holding above prior range low.',
    });
  }

  // Markup / Markdown
  if (!isTightRange && tf15.trend === 'BULLISH' && (tf15.adx14 ?? 0) >= 24) {
    events.push({
      type: 'MARKUP',
      stage: htfBull ? 'CONFIRMED' : 'DEVELOPING',
      timeframe,
      priceLevel: last.close,
      time: last.closeTime,
      evidence: `Trending higher above range with ADX ${tf15.adx14?.toFixed(1) ?? 'N/A'}.`,
    });
  } else if (!isTightRange && tf15.trend === 'BEARISH' && (tf15.adx14 ?? 0) >= 24) {
    events.push({
      type: 'MARKDOWN',
      stage: htfBear ? 'CONFIRMED' : 'DEVELOPING',
      timeframe,
      priceLevel: last.close,
      time: last.closeTime,
      evidence: `Trending lower below range with ADX ${tf15.adx14?.toFixed(1) ?? 'N/A'}.`,
    });
  }

  const primary = events[events.length - 1];
  return {
    available: true,
    primaryPhase: primary?.type ?? 'UNCLASSIFIED',
    stage: primary?.stage ?? 'CANDIDATE',
    events,
    disclaimer,
  };
}
