import type {
  DerivativesMetrics,
  DevelopingStructure,
  FuturesTimeframe,
  LiquidationIntelligence,
  MarketRegimeState,
  OrderFlowSummary,
  TimeframeAnalysis,
  WyckoffAnalysis,
} from '../shared/types';

/**
 * Module 8 — Adaptive 10-State Market Regime Classifier.
 * Explicitly reports conflicts and uncertainty when sources disagree.
 */
export function classifyMarketRegime(params: {
  mtf: Record<FuturesTimeframe, TimeframeAnalysis | null>;
  orderFlow: OrderFlowSummary;
  derivatives: DerivativesMetrics;
  wyckoff: WyckoffAnalysis;
  liquidationIntel: LiquidationIntelligence;
  developing: DevelopingStructure;
}): MarketRegimeState {
  const { mtf, orderFlow, derivatives, wyckoff, liquidationIntel, developing } = params;
  const tf4h = mtf['4h'];
  const tf1h = mtf['1h'];
  const tf15 = mtf['15m'];

  const reasons: string[] = [];
  const conflicts: string[] = [];

  if (!tf15) {
    return {
      regime: 'UNCERTAIN_CONFLICTING',
      confidence: 'LOW',
      uncertaintyScore: 95,
      reasons: ['Insufficient closed 15M candles for regime classification.'],
      conflicts: ['Missing primary timeframe analysis.'],
      summary: 'UNCERTAIN / CONFLICTING — Live candle history insufficient.',
    };
  }

  // Check cross-source conflicts
  if (tf4h && tf1h && tf4h.trend !== tf1h.trend && tf4h.trend !== 'RANGING' && tf1h.trend !== 'RANGING') {
    conflicts.push(`HTF conflict: 4H ${tf4h.trend} vs 1H ${tf1h.trend}.`);
  }
  if (tf15.trend === 'BULLISH' && orderFlow.aggressiveBias === 'AGGRESSIVE_SELL') {
    conflicts.push('15M structure is bullish while taker flow is aggressive sell.');
  } else if (tf15.trend === 'BEARISH' && orderFlow.aggressiveBias === 'AGGRESSIVE_BUY') {
    conflicts.push('15M structure is bearish while taker flow is aggressive buy.');
  }
  if (!derivatives.available) {
    conflicts.push('Derivatives (funding/OI) unavailable for regime confirmation.');
  }

  let regime: MarketRegimeState['regime'] = 'SIDEWAYS_RANGE';

  if (liquidationIntel.longSqueezeCandidate || liquidationIntel.shortSqueezeCandidate || liquidationIntel.cascadeDetected) {
    regime = 'SQUEEZE_CANDIDATE';
    reasons.push(liquidationIntel.summary);
  } else if (tf15.volatilityRegime === 'EXTREME' || tf15.volatilityRegime === 'HIGH_EXPANSION') {
    regime = 'VOLATILITY_EXPANSION';
    reasons.push(`Volatility regime ${tf15.volatilityRegime} (ATR ${tf15.atrPct?.toFixed(2) ?? 'N/A'}%).`);
  } else if (tf15.volatilityRegime === 'LOW_COMPRESSION') {
    regime = 'VOLATILITY_COMPRESSION';
    reasons.push(`Volatility compressed (ATR ${tf15.atrPct?.toFixed(2) ?? 'N/A'}%).`);
  } else if (developing.trendExhaustionCandidate) {
    regime = 'EXHAUSTION_CANDIDATE';
    if (developing.exhaustionReason) reasons.push(developing.exhaustionReason);
  } else if (conflicts.length >= 2) {
    regime = 'UNCERTAIN_CONFLICTING';
    reasons.push('Multiple analytical sources conflict.');
  } else if (
    tf4h?.trend === 'BULLISH' &&
    tf1h?.trend === 'BULLISH' &&
    tf15.trend === 'BULLISH' &&
    (tf15.adx14 ?? 0) >= 22
  ) {
    regime = 'STRONG_UPTREND';
    reasons.push(`4H/1H/15M aligned bullish with ADX ${tf15.adx14?.toFixed(1) ?? 'N/A'}.`);
  } else if (
    tf4h?.trend === 'BEARISH' &&
    tf1h?.trend === 'BEARISH' &&
    tf15.trend === 'BEARISH' &&
    (tf15.adx14 ?? 0) >= 22
  ) {
    regime = 'STRONG_DOWNTREND';
    reasons.push(`4H/1H/15M aligned bearish with ADX ${tf15.adx14?.toFixed(1) ?? 'N/A'}.`);
  } else if (wyckoff.primaryPhase === 'ACCUMULATION' || wyckoff.primaryPhase === 'REACCUMULATION' || wyckoff.primaryPhase === 'SPRING') {
    regime = 'ACCUMULATION_CANDIDATE';
    reasons.push(`Wyckoff candidate phase: ${wyckoff.primaryPhase}.`);
  } else if (wyckoff.primaryPhase === 'DISTRIBUTION' || wyckoff.primaryPhase === 'REDISTRIBUTION' || wyckoff.primaryPhase === 'UPTHRUST') {
    regime = 'DISTRIBUTION_CANDIDATE';
    reasons.push(`Wyckoff candidate phase: ${wyckoff.primaryPhase}.`);
  } else {
    regime = 'SIDEWAYS_RANGE';
    reasons.push(`Non-trending regime (ADX ${tf15.adx14?.toFixed(1) ?? 'N/A'}).`);
  }

  const uncertaintyScore = Math.min(
    100,
    Math.max(10, conflicts.length * 28 + (tf15.trend === 'RANGING' ? 20 : 0) + (derivatives.available ? 0 : 15)),
  );
  const confidence: MarketRegimeState['confidence'] =
    uncertaintyScore <= 25 ? 'HIGH' : uncertaintyScore <= 55 ? 'MEDIUM' : 'LOW';

  return {
    regime,
    confidence,
    uncertaintyScore,
    reasons,
    conflicts,
    summary: `${regime.replace(/_/g, ' ')} (${confidence} confidence · ${uncertaintyScore}% uncertainty)`,
  };
}
