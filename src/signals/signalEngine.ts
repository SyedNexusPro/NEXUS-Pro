import type {
  BTCETHContext,
  BreakoutAssessment,
  ConfluenceFactor,
  ConfluenceWeights,
  DerivativesMetrics,
  EntryStyle,
  FuturesTimeframe,
  MandatoryGateResult,
  OrderFlowSummary,
  RiskConfig,
  SignalCandidate,
  SignalSide,
  SMCAnalysis,
  SRZone,
  TimeframeAnalysis,
} from '../shared/types';

function clamp(v: number, lo = 0, hi = 100): number {
  return Math.max(lo, Math.min(hi, Math.round(v)));
}

export function evaluateSignalCandidate(params: {
  symbol: string;
  currentPrice: number;
  exchangeEventTime: number;
  staleLocked: boolean;
  mtf: Record<FuturesTimeframe, TimeframeAnalysis | null>;
  srZones: SRZone[];
  breakout: BreakoutAssessment;
  smc: SMCAnalysis;
  derivatives: DerivativesMetrics;
  orderFlow: OrderFlowSummary;
  context: BTCETHContext;
  weights: ConfluenceWeights;
  risk: RiskConfig;
  enabledEntryStyles: EntryStyle[];
  signalExpiryMinutes: number;
  existingActiveDedupKeys?: string[];
}): SignalCandidate | null {
  const {
    symbol,
    currentPrice,
    exchangeEventTime,
    staleLocked,
    mtf,
    srZones,
    breakout,
    smc,
    derivatives,
    orderFlow,
    context,
    weights,
    risk,
    enabledEntryStyles,
    signalExpiryMinutes,
    existingActiveDedupKeys = [],
  } = params;

  const tf4h = mtf['4h'];
  const tf1h = mtf['1h'];
  const tf15 = mtf['15m'];
  const tf5 = mtf['5m'];

  if (!tf15 || !currentPrice || currentPrice <= 0) return null;

  // Determine candidate direction & entry style from closed-candle evidence
  let side: SignalSide | null = null;
  let setupType: EntryStyle | null = null;

  if (
    enabledEntryStyles.includes('BREAKOUT_RETEST') &&
    (breakout.classification === 'BREAKOUT_RETEST_BULL' || breakout.classification === 'CONFIRMED_BULLISH_BREAKOUT')
  ) {
    side = 'LONG';
    setupType = 'BREAKOUT_RETEST';
  } else if (
    enabledEntryStyles.includes('BREAKOUT_RETEST') &&
    (breakout.classification === 'BREAKOUT_RETEST_BEAR' || breakout.classification === 'CONFIRMED_BEARISH_BREAKDOWN')
  ) {
    side = 'SHORT';
    setupType = 'BREAKOUT_RETEST';
  } else if (
    enabledEntryStyles.includes('LIQUIDITY_SWEEP_REVERSAL') &&
    (breakout.classification === 'LIQUIDITY_GRAB_LOW' || breakout.classification === 'FAILED_BREAKDOWN')
  ) {
    side = 'LONG';
    setupType = 'LIQUIDITY_SWEEP_REVERSAL';
  } else if (
    enabledEntryStyles.includes('LIQUIDITY_SWEEP_REVERSAL') &&
    (breakout.classification === 'LIQUIDITY_GRAB_HIGH' || breakout.classification === 'FAILED_BREAKOUT')
  ) {
    side = 'SHORT';
    setupType = 'LIQUIDITY_SWEEP_REVERSAL';
  } else if (enabledEntryStyles.includes('TREND_CONTINUATION')) {
    if (tf4h?.trend === 'BULLISH' && tf1h?.trend === 'BULLISH' && tf15.trend !== 'BEARISH') {
      side = 'LONG';
      setupType = 'TREND_CONTINUATION';
    } else if (tf4h?.trend === 'BEARISH' && tf1h?.trend === 'BEARISH' && tf15.trend !== 'BULLISH') {
      side = 'SHORT';
      setupType = 'TREND_CONTINUATION';
    }
  }

  if (!side && enabledEntryStyles.includes('SR_REJECTION')) {
    const nearSup = srZones.find(
      (z) => z.type === 'SUPPORT' && currentPrice >= z.priceLow && currentPrice <= z.priceHigh * 1.006,
    );
    const nearRes = srZones.find(
      (z) => z.type === 'RESISTANCE' && currentPrice <= z.priceHigh && currentPrice >= z.priceLow * 0.994,
    );
    if (nearSup && tf15.lastClosedCandleBullish) {
      side = 'LONG';
      setupType = 'SR_REJECTION';
    } else if (nearRes && !tf15.lastClosedCandleBullish) {
      side = 'SHORT';
      setupType = 'SR_REJECTION';
    }
  }

  if (!side || !setupType) return null;

  const dir = side === 'LONG' ? 1 : -1;
  const atrRef = tf15.atr14 ?? currentPrice * 0.008;
  const entryZoneHalf = atrRef * 0.2;
  const stopDist = Math.max(atrRef * 1.6, currentPrice * 0.0045);

  // Anchor stop slightly beyond nearby opposing zone or ATR distance
  const stopLoss = Number((currentPrice - dir * stopDist).toFixed(currentPrice >= 100 ? 2 : 5));
  const tp1 = Number((currentPrice + dir * stopDist * 1.2).toFixed(currentPrice >= 100 ? 2 : 5));
  const tp2 = Number((currentPrice + dir * stopDist * 2.0).toFixed(currentPrice >= 100 ? 2 : 5));
  const tp3 = Number((currentPrice + dir * stopDist * 3.2).toFixed(currentPrice >= 100 ? 2 : 5));
  const riskRewardTp1 = 1.2;
  const riskRewardTp2 = 2.0;
  const riskRewardTp3 = 3.2;

  const zoneBucket = Math.round(currentPrice / Math.max(atrRef * 0.8, 1e-6));
  const dedupKey = `${symbol}:${side}:${setupType}:${zoneBucket}`;

  // Build 10-factor confluence score (weights normalized safely if user customized them)
  const weightSum = Object.values(weights).reduce((a, b) => a + b, 0) || 100;
  const mkFactor = (
    key: keyof ConfluenceWeights,
    label: string,
    rawScore: number,
    available: boolean,
    detail: string,
  ): ConfluenceFactor => {
    const w = weights[key];
    const score = available ? clamp(rawScore) : 0;
    const weightedPoints = available ? (score / 100) * (w / weightSum) * 100 : 0;
    return { key, label, weight: w, rawScore: score, weightedPoints: Number(weightedPoints.toFixed(2)), available, detail };
  };

  // 1. Higher-timeframe structure (15)
  let htfRaw = 40;
  if (tf4h && tf1h) {
    const h4Match = (side === 'LONG' && tf4h.trend === 'BULLISH') || (side === 'SHORT' && tf4h.trend === 'BEARISH');
    const h1Match = (side === 'LONG' && tf1h.trend === 'BULLISH') || (side === 'SHORT' && tf1h.trend === 'BEARISH');
    const h4Opp = (side === 'LONG' && tf4h.trend === 'BEARISH') || (side === 'SHORT' && tf4h.trend === 'BULLISH');
    if (h4Match && h1Match) htfRaw = 95;
    else if (h4Match || h1Match) htfRaw = 70;
    else if (h4Opp) htfRaw = 20;
    else htfRaw = 50;
  }
  const fHtf = mkFactor(
    'htfStructure',
    'Higher-Timeframe Structure',
    htfRaw,
    Boolean(tf4h || tf1h),
    `4H: ${tf4h?.trend ?? 'UNAVAIL'} · 1H: ${tf1h?.trend ?? 'UNAVAIL'}`,
  );

  // 2. Support / Resistance (10)
  const nearestZone = srZones.find((z) =>
    side === 'LONG'
      ? z.type === 'SUPPORT' && currentPrice - z.priceHigh <= atrRef * 2.5
      : z.type === 'RESISTANCE' && z.priceLow - currentPrice <= atrRef * 2.5,
  );
  const srRaw = nearestZone ? Math.min(100, nearestZone.strength + (nearestZone.tier === 'PRIMARY' ? 10 : 0)) : 40;
  const fSr = mkFactor(
    'supportResistance',
    'Support / Resistance Zone',
    srRaw,
    srZones.length > 0,
    nearestZone ? `${nearestZone.tier} ${nearestZone.timeframe.toUpperCase()} zone (${nearestZone.strength}/100)` : 'No close S/R band',
  );

  // 3. Liquidity sweep evidence (15)
  const alignedSweep = smc.sweeps.find(
    (sw) => (side === 'LONG' && sw.side === 'SSL_SWEEP') || (side === 'SHORT' && sw.side === 'BSL_SWEEP'),
  );
  const liqRaw = alignedSweep
    ? 92
    : breakout.classification.startsWith('LIQUIDITY_GRAB')
      ? 85
      : smc.equalHighs.length > 0 || smc.equalLows.length > 0
        ? 55
        : 35;
  const fLiq = mkFactor(
    'liquiditySweep',
    'Liquidity Sweep Evidence',
    liqRaw,
    true,
    alignedSweep ? `Confirmed ${alignedSweep.side} at ${alignedSweep.level.toFixed(4)}` : 'No recent opposing sweep confirmed',
  );

  // 4. Breakout / Fakeout confirmation (10)
  let boRaw = 45;
  if (
    (side === 'LONG' && (breakout.classification === 'BREAKOUT_RETEST_BULL' || breakout.classification === 'CONFIRMED_BULLISH_BREAKOUT')) ||
    (side === 'SHORT' && (breakout.classification === 'BREAKOUT_RETEST_BEAR' || breakout.classification === 'CONFIRMED_BEARISH_BREAKDOWN'))
  ) {
    boRaw = breakout.rvolConfirmed && breakout.atrExpanded ? 92 : 74;
  } else if (
    (side === 'LONG' && breakout.classification === 'FAILED_BREAKDOWN') ||
    (side === 'SHORT' && breakout.classification === 'FAILED_BREAKOUT')
  ) {
    boRaw = 80;
  }
  const fBo = mkFactor('breakoutFakeout', 'Breakout / Fakeout', boRaw, true, breakout.rationale);

  // 5. SMC confluence (10)
  const alignedFvg = smc.fvgs.some((f) => (side === 'LONG' ? f.type === 'BULLISH_FVG' : f.type === 'BEARISH_FVG'));
  const alignedOb = smc.orderBlocks.some((o) => (side === 'LONG' ? o.type === 'BULLISH_OB' : o.type === 'BEARISH_OB'));
  const zoneFav =
    smc.dealingRange &&
    ((side === 'LONG' && smc.dealingRange.currentZone === 'DISCOUNT') ||
      (side === 'SHORT' && smc.dealingRange.currentZone === 'PREMIUM'));
  let smcRaw = 35;
  if (alignedFvg) smcRaw += 22;
  if (alignedOb) smcRaw += 18;
  if (zoneFav) smcRaw += 20;
  if (smc.displacementDetected === (side === 'LONG' ? 'BULLISH' : 'BEARISH')) smcRaw += 12;
  const fSmc = mkFactor(
    'smcConfluence',
    'SMC Confluence',
    smcRaw,
    smc.dealingRange !== null,
    `Zone: ${smc.dealingRange?.currentZone ?? 'N/A'} · FVG: ${alignedFvg ? 'Yes' : 'No'} · OB: ${alignedOb ? 'Yes' : 'No'}`,
  );

  // 6. Funding & Open Interest (10)
  let derivRaw = 50;
  if (derivatives.available && derivatives.fundingRate !== null) {
    const fr = derivatives.fundingRate * 100;
    const crowdedAgainst = (side === 'LONG' && fr >= 0.04) || (side === 'SHORT' && fr <= -0.03);
    const tailwind = (side === 'LONG' && fr < 0) || (side === 'SHORT' && fr > 0.015);
    derivRaw = crowdedAgainst ? 20 : tailwind ? 88 : 68;
    if (
      (side === 'LONG' && derivatives.priceOiDivergence === 'BULLISH_ACCUMULATION') ||
      (side === 'SHORT' && derivatives.priceOiDivergence === 'BEARISH_DISTRIBUTION')
    ) {
      derivRaw = Math.min(100, derivRaw + 12);
    }
  }
  const fDeriv = mkFactor(
    'fundingOi',
    'Funding & Open Interest',
    derivRaw,
    derivatives.available,
    derivatives.available
      ? `Funding ${(derivatives.fundingRate! * 100).toFixed(4)}% · OI div: ${derivatives.priceOiDivergence}`
      : 'Derivatives DATA UNAVAILABLE',
  );

  // 7. Volume & taker flow (10)
  let volRaw = 45;
  if (orderFlow.available && orderFlow.takerBuyRatio !== null) {
    const aligned =
      (side === 'LONG' && orderFlow.aggressiveBias === 'AGGRESSIVE_BUY') ||
      (side === 'SHORT' && orderFlow.aggressiveBias === 'AGGRESSIVE_SELL');
    const opposed =
      (side === 'LONG' && orderFlow.aggressiveBias === 'AGGRESSIVE_SELL') ||
      (side === 'SHORT' && orderFlow.aggressiveBias === 'AGGRESSIVE_BUY');
    volRaw = aligned ? 86 : opposed ? 24 : 55;
    if ((tf15.relativeVolume ?? 0) >= 1.25) volRaw = Math.min(100, volRaw + 12);
  }
  const fVol = mkFactor(
    'volumeTakerFlow',
    'Volume & Taker Flow',
    volRaw,
    orderFlow.available,
    `Taker buy ${orderFlow.takerBuyRatio !== null ? `${(orderFlow.takerBuyRatio * 100).toFixed(1)}%` : 'N/A'} · RVOL ${tf15.relativeVolume?.toFixed(2) ?? 'N/A'}x`,
  );

  // 8. Entry confirmation (5M / 15M momentum & close alignment) (10)
  const m5Match = !tf5 || (side === 'LONG' ? tf5.lastClosedCandleBullish : !tf5.lastClosedCandleBullish);
  const rsiOk =
    tf15.rsi14 !== null &&
    ((side === 'LONG' && tf15.rsi14 >= 42 && tf15.rsi14 <= 72) ||
      (side === 'SHORT' && tf15.rsi14 <= 58 && tf15.rsi14 >= 28));
  const macdOk =
    tf15.macdHistogramDelta !== null &&
    ((side === 'LONG' && tf15.macdHistogramDelta > 0) || (side === 'SHORT' && tf15.macdHistogramDelta < 0));
  let entryRaw = 40;
  if (m5Match) entryRaw += 22;
  if (rsiOk) entryRaw += 20;
  if (macdOk) entryRaw += 18;
  const fEntry = mkFactor(
    'entryConfirmation',
    'Entry Confirmation (15M/5M)',
    entryRaw,
    true,
    `5M close: ${m5Match ? 'aligned' : 'opposed'} · RSI ${tf15.rsi14?.toFixed(1) ?? 'N/A'}`,
  );

  // 9. BTC / ETH alignment (5)
  const btcAligned = context.btc.available && (side === 'LONG' ? context.btc.intradayTrend !== 'BEARISH' : context.btc.intradayTrend !== 'BULLISH');
  const ethAligned = context.eth.available && (side === 'LONG' ? context.eth.intradayTrend !== 'BEARISH' : context.eth.intradayTrend !== 'BULLISH');
  const alignRaw = btcAligned && ethAligned ? 92 : btcAligned || ethAligned ? 60 : 25;
  const fCtx = mkFactor(
    'btcEthAlignment',
    'BTC & ETH Alignment',
    alignRaw,
    context.btc.available || context.eth.available,
    `BTC ${context.btc.intradayTrend} / ETH ${context.eth.intradayTrend}`,
  );

  // 10. Order-book imbalance (5)
  const imb = orderFlow.orderBook?.imbalance ?? null;
  let bookRaw = 50;
  if (imb !== null) {
    bookRaw = side === 'LONG' ? clamp(50 + imb * 60) : clamp(50 - imb * 60);
  }
  const fBook = mkFactor(
    'orderBookImbalance',
    'Order-Book Imbalance',
    bookRaw,
    imb !== null,
    imb !== null ? `L2 imbalance ${(imb * 100).toFixed(1)}%` : 'L2 book unavailable',
  );

  const factors = [fHtf, fSr, fLiq, fBo, fSmc, fDeriv, fVol, fEntry, fCtx, fBook];
  const confluenceScore = Math.round(factors.reduce((s, f) => s + f.weightedPoints, 0));

  // 10 Mandatory validation gates (high score CANNOT override a failed gate)
  const spreadBps = orderFlow.orderBook?.spreadBps ?? null;
  const fundingAbsPct = derivatives.fundingRate !== null ? Math.abs(derivatives.fundingRate * 100) : null;
  const isDuplicate = existingActiveDedupKeys.includes(dedupKey);
  const htfHardConflict =
    (side === 'LONG' && tf4h?.trend === 'BEARISH' && tf1h?.trend === 'BEARISH') ||
    (side === 'SHORT' && tf4h?.trend === 'BULLISH' && tf1h?.trend === 'BULLISH');

  const mandatoryGates: MandatoryGateResult[] = [
    {
      id: 'freshness',
      label: 'Data freshness (no stale lock)',
      passed: !staleLocked,
      reason: staleLocked ? 'Blocked: exchange data stale or disconnected.' : 'Exchange feed fresh.',
    },
    {
      id: 'closed-candle',
      label: 'Closed-candle confirmation',
      passed: tf15.candleCount >= 25,
      reason: `Evaluated on ${tf15.candleCount} closed 15M candles.`,
    },
    {
      id: 'htf-align',
      label: 'No hard HTF opposition',
      passed: !htfHardConflict,
      reason: htfHardConflict ? `Both 4H and 1H oppose ${side}.` : '4H/1H context permits setup.',
    },
    {
      id: 'rr',
      label: 'Minimum Risk/Reward',
      passed: riskRewardTp2 >= risk.minRiskReward,
      reason: `TP2 R:R ${riskRewardTp2.toFixed(1)} vs min ${risk.minRiskReward.toFixed(1)}.`,
    },
    {
      id: 'spread',
      label: 'Spread filter',
      passed: spreadBps === null || spreadBps <= risk.maxSpreadBpsForEntry,
      reason:
        spreadBps === null
          ? 'Spread unavailable (not blocking).'
          : `${spreadBps.toFixed(2)} bps vs max ${risk.maxSpreadBpsForEntry} bps.`,
    },
    {
      id: 'volatility',
      label: 'Volatility circuit breaker',
      passed: !(risk.blockExtremeVolatility && tf15.volatilityRegime === 'EXTREME'),
      reason: `Regime: ${tf15.volatilityRegime}.`,
    },
    {
      id: 'choppy',
      label: 'Choppy-market filter',
      passed: !(risk.blockChoppyMarket && tf15.trend === 'RANGING' && (tf15.adx14 ?? 20) < 14),
      reason: `ADX(14): ${tf15.adx14?.toFixed(1) ?? 'N/A'}.`,
    },
    {
      id: 'funding',
      label: 'Funding-risk filter',
      passed: fundingAbsPct === null || fundingAbsPct <= risk.maxFundingAbsPct,
      reason:
        fundingAbsPct === null
          ? 'Funding unavailable.'
          : `|Funding| ${fundingAbsPct.toFixed(4)}% vs max ${risk.maxFundingAbsPct}%.`,
    },
    {
      id: 'event-pause',
      label: 'Event-risk pause clear',
      passed: !risk.eventRiskPause,
      reason: risk.eventRiskPause ? 'Manual event-risk pause is active.' : 'No event-risk pause active.',
    },
    {
      id: 'dedup',
      label: 'No duplicate active setup',
      passed: !isDuplicate,
      reason: isDuplicate ? 'Matching active signal already exists.' : 'Unique setup zone.',
    },
  ];

  const allMandatoryPassed = mandatoryGates.every((g) => g.passed);

  let qualityTier: SignalCandidate['qualityTier'] = 'REJECTED';
  let status: SignalCandidate['status'] = 'CANCELLED';

  if (!allMandatoryPassed || confluenceScore < 70) {
    qualityTier = 'REJECTED';
    status = 'CANCELLED';
  } else if (confluenceScore >= 90) {
    qualityTier = 'HIGHEST_QUALITY';
    status = 'CONFIRMED';
  } else if (confluenceScore >= 80) {
    qualityTier = 'HIGH_QUALITY';
    status = 'CONFIRMED';
  } else {
    qualityTier = 'WATCHLIST';
    status = 'WATCHING';
  }

  const supportingEvidence = factors
    .filter((f) => f.available && f.rawScore >= 65)
    .map((f) => `${f.label}: ${f.detail} (${f.rawScore}/100)`);

  const failedOrMissingEvidence = [
    ...mandatoryGates.filter((g) => !g.passed).map((g) => `GATE FAIL — ${g.label}: ${g.reason}`),
    ...factors.filter((f) => !f.available || f.rawScore < 45).map((f) => `${f.label}: ${f.detail}`),
  ];

  const now = Date.now();
  return {
    id: `sig_${symbol}_${side}_${now}`,
    dedupKey,
    symbol,
    side,
    status,
    setupType,
    timeframe: '15m',
    createdAt: now,
    exchangeDataTimestamp: exchangeEventTime,
    expiryAt: now + signalExpiryMinutes * 60 * 1000,
    entryPrice: currentPrice,
    entryZoneLow: Number((currentPrice - entryZoneHalf).toFixed(currentPrice >= 100 ? 2 : 5)),
    entryZoneHigh: Number((currentPrice + entryZoneHalf).toFixed(currentPrice >= 100 ? 2 : 5)),
    stopLoss,
    tp1,
    tp2,
    tp3,
    riskRewardTp1,
    riskRewardTp2,
    riskRewardTp3,
    confluenceScore,
    qualityTier,
    timeframeAlignment: `4H ${tf4h?.trend ?? 'N/A'} · 1H ${tf1h?.trend ?? 'N/A'} · 15M ${tf15.trend} · 5M ${tf5?.trend ?? 'N/A'}`,
    regime: tf15.volatilityRegime,
    supportingEvidence,
    failedOrMissingEvidence,
    invalidationConditions: [
      `15M candle close beyond stop-loss ${stopLoss}`,
      `Confirmed opposite CHoCH on 15M or 1H`,
    ],
    expiryCondition: `Expires after ${signalExpiryMinutes} min (${new Date(now + signalExpiryMinutes * 60 * 1000).toISOString().slice(11, 16)} UTC) if unexecuted.`,
    mandatoryGates,
    allMandatoryPassed,
    factors,
    disclaimer:
      'Confluence score is a transparent rule-based index — never a statistically calibrated probability of winning.',
  };
}
