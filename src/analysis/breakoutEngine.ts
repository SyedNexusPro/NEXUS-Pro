import type {
  BreakoutAssessment,
  FuturesCandle,
  OrderFlowSummary,
  SRZone,
  TimeframeAnalysis,
} from '../shared/types';

/**
 * Breakout & Fakeout Engine.
 * Never classifies a breakout from a temporary wick alone — strictly checks closed candle,
 * RVOL, ATR expansion, follow-through, retest, order-flow, and structure alignment.
 */
export function evaluateBreakout(
  candles: FuturesCandle[],
  tf15: TimeframeAnalysis | null,
  srZones: SRZone[],
  orderFlow: OrderFlowSummary,
): BreakoutAssessment {
  const closed = candles.filter((c) => c.isClosed);
  const empty: BreakoutAssessment = {
    classification: 'NONE',
    levelPrice: null,
    closedBeyondLevel: false,
    rvolConfirmed: false,
    atrExpanded: false,
    followThroughConfirmed: false,
    retestHeld: false,
    orderFlowConfirmed: false,
    structureAligned: false,
    rationale: 'Price is trading between major zones without a confirmed breakout or fakeout event.',
  };

  if (closed.length < 10 || !tf15 || srZones.length === 0) return empty;

  const curr = closed[closed.length - 1];
  const prev = closed[closed.length - 2];
  const prev2 = closed[closed.length - 3];
  const rvolConfirmed = (tf15.relativeVolume ?? 0) >= 1.25;
  const atrExpanded = tf15.atr14 !== null && curr.high - curr.low >= tf15.atr14 * 1.1;

  for (const zone of srZones) {
    // 1. Bullish liquidity grab (wick below support, close back inside/above)
    if (
      zone.type === 'SUPPORT' &&
      curr.low < zone.priceLow &&
      curr.close > zone.priceLow &&
      prev.close > zone.priceLow
    ) {
      return {
        classification: 'LIQUIDITY_GRAB_LOW',
        levelPrice: zone.priceLow,
        closedBeyondLevel: false,
        rvolConfirmed,
        atrExpanded,
        followThroughConfirmed: curr.close > curr.open,
        retestHeld: true,
        orderFlowConfirmed: orderFlow.aggressiveBias === 'AGGRESSIVE_BUY',
        structureAligned: tf15.trend !== 'BEARISH',
        rationale: `Wick probed beneath support zone (${zone.priceLow.toFixed(4)}) and closed back above — sell-side liquidity sweep candidate.`,
      };
    }

    // 2. Bearish liquidity grab (wick above resistance, close back inside/below)
    if (
      zone.type === 'RESISTANCE' &&
      curr.high > zone.priceHigh &&
      curr.close < zone.priceHigh &&
      prev.close < zone.priceHigh
    ) {
      return {
        classification: 'LIQUIDITY_GRAB_HIGH',
        levelPrice: zone.priceHigh,
        closedBeyondLevel: false,
        rvolConfirmed,
        atrExpanded,
        followThroughConfirmed: curr.close < curr.open,
        retestHeld: true,
        orderFlowConfirmed: orderFlow.aggressiveBias === 'AGGRESSIVE_SELL',
        structureAligned: tf15.trend !== 'BULLISH',
        rationale: `Wick probed above resistance zone (${zone.priceHigh.toFixed(4)}) and rejected back inside — buy-side liquidity sweep candidate.`,
      };
    }

    // 3. Confirmed bullish breakout (closed beyond resistance + follow-through)
    if (
      (prev.close > zone.priceHigh && prev2.close <= zone.priceHigh && curr.close > zone.priceHigh) ||
      (curr.close > zone.priceHigh && prev.close <= zone.priceHigh && rvolConfirmed && atrExpanded)
    ) {
      const followThrough = curr.close >= prev.close;
      const retestHeld = curr.low <= zone.priceHigh * 1.003 && curr.close > zone.priceHigh;
      const flowOk = orderFlow.aggressiveBias === 'AGGRESSIVE_BUY';
      const structOk = tf15.trend === 'BULLISH';
      return {
        classification: retestHeld ? 'BREAKOUT_RETEST_BULL' : 'CONFIRMED_BULLISH_BREAKOUT',
        levelPrice: zone.priceHigh,
        closedBeyondLevel: true,
        rvolConfirmed,
        atrExpanded,
        followThroughConfirmed: followThrough,
        retestHeld,
        orderFlowConfirmed: flowOk,
        structureAligned: structOk,
        rationale: retestHeld
          ? `Retested broken resistance ${zone.priceHigh.toFixed(4)} and held above on closed candle.`
          : `Candle closed above resistance ${zone.priceHigh.toFixed(4)} (${rvolConfirmed ? 'RVOL ok' : 'weak vol'}, ${atrExpanded ? 'ATR expanding' : 'normal ATR'}).`,
      };
    }

    // 4. Failed upside breakout
    if (prev.close > zone.priceHigh && curr.close < zone.priceHigh) {
      return {
        classification: 'FAILED_BREAKOUT',
        levelPrice: zone.priceHigh,
        closedBeyondLevel: false,
        rvolConfirmed,
        atrExpanded,
        followThroughConfirmed: false,
        retestHeld: false,
        orderFlowConfirmed: orderFlow.aggressiveBias === 'AGGRESSIVE_SELL',
        structureAligned: tf15.trend !== 'BULLISH',
        rationale: `Prior bar closed above ${zone.priceHigh.toFixed(4)} but current bar closed back inside — failed breakout.`,
      };
    }

    // 5. Confirmed bearish breakdown
    if (
      (prev.close < zone.priceLow && prev2.close >= zone.priceLow && curr.close < zone.priceLow) ||
      (curr.close < zone.priceLow && prev.close >= zone.priceLow && rvolConfirmed && atrExpanded)
    ) {
      const followThrough = curr.close <= prev.close;
      const retestHeld = curr.high >= zone.priceLow * 0.997 && curr.close < zone.priceLow;
      const flowOk = orderFlow.aggressiveBias === 'AGGRESSIVE_SELL';
      const structOk = tf15.trend === 'BEARISH';
      return {
        classification: retestHeld ? 'BREAKOUT_RETEST_BEAR' : 'CONFIRMED_BEARISH_BREAKDOWN',
        levelPrice: zone.priceLow,
        closedBeyondLevel: true,
        rvolConfirmed,
        atrExpanded,
        followThroughConfirmed: followThrough,
        retestHeld,
        orderFlowConfirmed: flowOk,
        structureAligned: structOk,
        rationale: retestHeld
          ? `Retested broken support ${zone.priceLow.toFixed(4)} and rejected lower on closed candle.`
          : `Candle closed below support ${zone.priceLow.toFixed(4)} (${rvolConfirmed ? 'RVOL ok' : 'weak vol'}, ${atrExpanded ? 'ATR expanding' : 'normal ATR'}).`,
      };
    }

    // 6. Failed downside breakdown
    if (prev.close < zone.priceLow && curr.close > zone.priceLow) {
      return {
        classification: 'FAILED_BREAKDOWN',
        levelPrice: zone.priceLow,
        closedBeyondLevel: false,
        rvolConfirmed,
        atrExpanded,
        followThroughConfirmed: false,
        retestHeld: false,
        orderFlowConfirmed: orderFlow.aggressiveBias === 'AGGRESSIVE_BUY',
        structureAligned: tf15.trend !== 'BEARISH',
        rationale: `Prior bar closed below ${zone.priceLow.toFixed(4)} but current bar reclaimed inside — failed breakdown.`,
      };
    }
  }

  return empty;
}
