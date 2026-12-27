import type {
  DerivativesMetrics,
  EstimatedLiquidationZone,
  LiquidationIntelligence,
  LiquidationPrint,
  OrderFlowSummary,
} from '../shared/types';

/**
 * Module 6 — Liquidation & Squeeze Intelligence.
 * Strictly separates directly observed !forceOrder@arr prints from model-estimated leverage tiers.
 */
export function analyzeLiquidationIntel(params: {
  currentPrice: number | null;
  liquidations: LiquidationPrint[];
  derivatives: DerivativesMetrics;
  orderFlow: OrderFlowSummary;
}): LiquidationIntelligence {
  const { currentPrice, liquidations, derivatives, orderFlow } = params;
  const disclaimer =
    'Observed prints come directly from Binance !forceOrder@arr. Estimated leverage zones are simple reference bands around current price — not actual exchange liquidation books.';

  const observedLongLiqUsd = liquidations
    .filter((l) => l.side === 'LONG_LIQ')
    .reduce((s, l) => s + l.notionalUsd, 0);
  const observedShortLiqUsd = liquidations
    .filter((l) => l.side === 'SHORT_LIQ')
    .reduce((s, l) => s + l.notionalUsd, 0);
  const totalObs = observedLongLiqUsd + observedShortLiqUsd;

  const fr = derivatives.fundingRate ?? 0;
  const oi1h = derivatives.oiChangePct1h ?? 0;

  const overcrowdedSide: LiquidationIntelligence['overcrowdedSide'] =
    derivatives.fundingRateExtreme === 'LONG_CROWDED'
      ? 'LONGS'
      : derivatives.fundingRateExtreme === 'SHORT_CROWDED'
        ? 'SHORTS'
        : 'NONE';

  const longSqueezeCandidate =
    (overcrowdedSide === 'LONGS' && (orderFlow.aggressiveBias === 'AGGRESSIVE_SELL' || oi1h <= -0.8)) ||
    (observedLongLiqUsd >= 250_000 && observedLongLiqUsd > observedShortLiqUsd * 2);

  const shortSqueezeCandidate =
    (overcrowdedSide === 'SHORTS' && (orderFlow.aggressiveBias === 'AGGRESSIVE_BUY' || oi1h <= -0.8)) ||
    (observedShortLiqUsd >= 250_000 && observedShortLiqUsd > observedLongLiqUsd * 2);

  const cascadeDetected = liquidations.length >= 6 && totalObs >= 500_000;

  let postLiquidationExhaustion: LiquidationIntelligence['postLiquidationExhaustion'] = 'NONE';
  if (observedLongLiqUsd >= 200_000 && orderFlow.aggressiveBias === 'AGGRESSIVE_BUY') {
    postLiquidationExhaustion = 'BULLISH_EXHAUSTION';
  } else if (observedShortLiqUsd >= 200_000 && orderFlow.aggressiveBias === 'AGGRESSIVE_SELL') {
    postLiquidationExhaustion = 'BEARISH_EXHAUSTION';
  }

  // Model-estimated reference liquidation tiers (clearly tagged *_EST)
  const estimatedZones: EstimatedLiquidationZone[] = [];
  if (currentPrice && currentPrice > 0) {
    const tiers: { tier: '25x' | '50x' | '100x'; dist: number }[] = [
      { tier: '100x', dist: 0.009 },
      { tier: '50x', dist: 0.0185 },
      { tier: '25x', dist: 0.037 },
    ];
    for (const t of tiers) {
      estimatedZones.push({
        side: 'LONG_LIQ_EST',
        leverageTier: t.tier,
        price: currentPrice * (1 - t.dist),
        basisNote: `Model-estimated ${t.tier} long band (~-${(t.dist * 100).toFixed(2)}% from live price)`,
      });
      estimatedZones.push({
        side: 'SHORT_LIQ_EST',
        leverageTier: t.tier,
        price: currentPrice * (1 + t.dist),
        basisNote: `Model-estimated ${t.tier} short band (~+${(t.dist * 100).toFixed(2)}% from live price)`,
      });
    }
  }

  const summaryParts: string[] = [];
  if (cascadeDetected) summaryParts.push('Active liquidation cascade detected in live stream.');
  else if (longSqueezeCandidate) summaryParts.push('Long squeeze candidate (crowded longs / unwind pressure).');
  else if (shortSqueezeCandidate) summaryParts.push('Short squeeze candidate (crowded shorts / squeeze pressure).');
  else summaryParts.push('No active squeeze or cascade detected.');
  if (postLiquidationExhaustion !== 'NONE') {
    summaryParts.push(`Possible ${postLiquidationExhaustion.replace('_', ' ').toLowerCase()} following forced flow.`);
  }
  if (derivatives.available) {
    summaryParts.push(`Funding ${(fr * 100).toFixed(4)}% · OI 1h ${oi1h.toFixed(2)}%.`);
  }

  return {
    observedLongLiqUsd,
    observedShortLiqUsd,
    observedCount: liquidations.length,
    longSqueezeCandidate,
    shortSqueezeCandidate,
    cascadeDetected,
    overcrowdedSide,
    postLiquidationExhaustion,
    summary: summaryParts.join(' '),
    estimatedZones,
    disclaimer,
  };
}
