import type {
  BTCETHContext,
  DerivativesMetrics,
  ExitPolicyConfig,
  ExitWarning,
  FuturesTimeframe,
  LiquidationIntelligence,
  NewsItem,
  OrderFlowIntelligence,
  OrderFlowSummary,
  SignalSide,
  SRZone,
  TimeframeAnalysis,
  TradeHealthSnapshot,
  TradeHealthTimelineEntry,
} from '../shared/types';
import { DEFAULT_EXIT_POLICY } from '../shared/schemas';

export interface MonitoredTradeInput {
  id: string;
  symbol: string;
  side: SignalSide;
  entryPrice: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number;
  quantity: number;
  remainingFraction: number;
  realizedPnlUsd: number;
  createdAt: string;
  timeframe: FuturesTimeframe;
  setupType: string;
}

function clamp(v: number, lo = 0, hi = 100): number {
  return Math.max(lo, Math.min(hi, Math.round(v)));
}

function fmtNum(v: number): string {
  const abs = Math.abs(v);
  if (abs >= 1000) return v.toFixed(2);
  if (abs >= 10) return v.toFixed(3);
  if (abs >= 1) return v.toFixed(4);
  if (abs >= 0.01) return v.toFixed(6);
  return v.toFixed(8);
}

/**
 * Modules 1 & 2 — Independent Live Trade Health & Intelligent Exit Warning Engine.
 *
 * Health-score methodology (transparent weighted average over available pillars):
 * - Structure (25%): HH/HL vs LH/LL, BOS/CHoCH, S/R hold, 4H/1H/15M alignment
 * - Momentum (20%): EMA20/50/200 alignment, RSI14 direction, MACD histogram delta
 * - Order Flow (20%): taker buy/sell bias, CVD divergence, absorption, L2 imbalance
 * - Volume (10%): RVOL confirmation & volume contraction against move
 * - Derivatives (15%): funding crowding, OI change, liquidation squeeze pressure
 * - Market Alignment (10%): BTC & ETH context alignment
 *
 * Never treats the health score as a calibrated probability of success.
 * Never triggers CAUTION or EXIT ALERT from a single weak indicator.
 * Differentiates ordinary pullbacks from confirmed structural reversals.
 */
export function evaluateTradeHealth(params: {
  trade: MonitoredTradeInput;
  livePrice: number | null;
  mtf: Record<FuturesTimeframe, TimeframeAnalysis | null>;
  srZones: SRZone[];
  orderFlow: OrderFlowSummary;
  orderFlowIntel: OrderFlowIntelligence;
  derivatives: DerivativesMetrics;
  liquidationIntel: LiquidationIntelligence;
  context: BTCETHContext;
  relevantNews: NewsItem[];
  exitPolicy?: ExitPolicyConfig;
  priorTimeline?: TradeHealthTimelineEntry[];
  now?: number;
}): TradeHealthSnapshot {
  const {
    trade,
    livePrice,
    mtf,
    srZones,
    orderFlow,
    orderFlowIntel,
    derivatives,
    liquidationIntel,
    context,
    relevantNews,
    priorTimeline = [],
    now = Date.now(),
  } = params;
  const policy: ExitPolicyConfig = { ...DEFAULT_EXIT_POLICY, ...(params.exitPolicy ?? {}) };
  const dir = trade.side === 'LONG' ? 1 : -1;
  const missingMetrics: string[] = [];

  const tf4h = mtf['4h'];
  const tf1h = mtf['1h'];
  const tf15 = mtf['15m'];
  const tf5 = mtf['5m'];

  if (livePrice === null) missingMetrics.push('Live price');
  if (!tf15) missingMetrics.push('15M candles / indicators');
  if (!tf1h) missingMetrics.push('1H structure');
  if (!orderFlow.available) missingMetrics.push('CVD / taker order flow');
  if (!orderFlow.orderBook) missingMetrics.push('L2 order-book imbalance');
  if (!derivatives.available) missingMetrics.push('Funding rate & open interest');
  if (liquidationIntel.observedCount === 0) missingMetrics.push('Live liquidation prints (none observed yet)');
  if (!context.btc.available && !context.eth.available) missingMetrics.push('BTC/ETH context');

  const cautionEvidence: string[] = [];
  const watchEvidence: string[] = [];
  const exitEvidence: string[] = [];

  // 1. Structure Health (0–100)
  let structureScore = 55;
  let structureState: TradeHealthSnapshot['structureState'] = 'INTACT';
  if (tf15) {
    const t15Match = (trade.side === 'LONG' && tf15.trend === 'BULLISH') || (trade.side === 'SHORT' && tf15.trend === 'BEARISH');
    const t15Opp = (trade.side === 'LONG' && tf15.trend === 'BEARISH') || (trade.side === 'SHORT' && tf15.trend === 'BULLISH');
    const t1hOpp = tf1h && ((trade.side === 'LONG' && tf1h.trend === 'BEARISH') || (trade.side === 'SHORT' && tf1h.trend === 'BULLISH'));
    const t4hOpp = tf4h && ((trade.side === 'LONG' && tf4h.trend === 'BEARISH') || (trade.side === 'SHORT' && tf4h.trend === 'BULLISH'));

    if (t15Match) structureScore += 22;
    else if (t15Opp) structureScore -= 28;
    if (tf1h && !t1hOpp && tf1h.trend !== 'RANGING') structureScore += 12;
    if (t1hOpp) {
      structureScore -= 18;
      cautionEvidence.push(`1H trend (${tf1h.trend}) opposes open ${trade.side}.`);
    }
    if (t4hOpp) {
      structureScore -= 12;
      watchEvidence.push(`4H bias (${tf4h.trend}) leans against position.`);
    }

    // Check recent opposite BOS / CHoCH on 15m or 1h
    const recent15 = tf15.structureEvents.slice(0, 2);
    const oppChoch = recent15.find((e) =>
      trade.side === 'LONG' ? e.type === 'CHOCH_BEAR' : e.type === 'CHOCH_BULL',
    );
    const oppBos = recent15.find((e) =>
      trade.side === 'LONG' ? e.type === 'BOS_BEAR' : e.type === 'BOS_BULL',
    );
    if (oppChoch) {
      structureScore -= 22;
      exitEvidence.push(`Opposite 15M CHoCH detected (${oppChoch.description}).`);
    } else if (oppBos) {
      structureScore -= 14;
      cautionEvidence.push(`Opposite 15M BOS detected (${oppBos.description}).`);
    }

    // Check stop-loss proximity / breach
    if (livePrice !== null) {
      const breached = trade.side === 'LONG' ? livePrice <= trade.stopLoss : livePrice >= trade.stopLoss;
      if (breached) {
        structureScore = 5;
        exitEvidence.push(`Live price ${fmtNum(livePrice)} breached stop-loss ${fmtNum(trade.stopLoss)}.`);
      }
      // S/R check
      const opposingZone = srZones.find((z) =>
        trade.side === 'LONG'
          ? z.type === 'RESISTANCE' && livePrice >= z.priceLow * 0.996 && livePrice <= z.priceHigh * 1.003
          : z.type === 'SUPPORT' && livePrice <= z.priceHigh * 1.004 && livePrice >= z.priceLow * 0.997,
      );
      if (opposingZone && ((trade.side === 'LONG' && !tf15.lastClosedCandleBullish) || (trade.side === 'SHORT' && tf15.lastClosedCandleBullish))) {
        structureScore -= 8;
        cautionEvidence.push(`Rejection developing at ${opposingZone.timeframe.toUpperCase()} ${opposingZone.type.toLowerCase()} zone.`);
      }
    }

    structureScore = clamp(structureScore);
    structureState =
      structureScore >= 72
        ? 'INTACT'
        : structureScore >= 52
          ? 'TESTING'
          : structureScore >= 32
            ? 'WEAKENING'
            : 'BROKEN';
  }

  // 2. Momentum Health (0–100)
  let momentumScore = 55;
  let momentumState: TradeHealthSnapshot['momentumState'] = 'NEUTRAL';
  if (tf15) {
    if (tf15.ema20 !== null && tf15.ema50 !== null && livePrice !== null) {
      const emaAligned =
        trade.side === 'LONG'
          ? livePrice > tf15.ema20 && tf15.ema20 >= tf15.ema50
          : livePrice < tf15.ema20 && tf15.ema20 <= tf15.ema50;
      const emaLost =
        trade.side === 'LONG' ? livePrice < tf15.ema50 : livePrice > tf15.ema50;
      if (emaAligned) momentumScore += 18;
      else if (emaLost) {
        momentumScore -= 20;
        watchEvidence.push(`Price lost 15M EMA50 (${fmtNum(tf15.ema50)}).`);
      }
    }
    if (tf15.ema200 !== null && livePrice !== null) {
      const macroLost =
        trade.side === 'LONG' ? livePrice < tf15.ema200 : livePrice > tf15.ema200;
      if (macroLost) momentumScore -= 10;
    }
    if (tf15.rsi14 !== null) {
      if (trade.side === 'LONG') {
        if (tf15.rsi14 >= 52 && tf15.rsi14 <= 72) momentumScore += 12;
        else if (tf15.rsi14 < 42) {
          momentumScore -= 16;
          watchEvidence.push(`15M RSI weakened to ${tf15.rsi14.toFixed(1)}.`);
        }
      } else {
        if (tf15.rsi14 <= 48 && tf15.rsi14 >= 28) momentumScore += 12;
        else if (tf15.rsi14 > 58) {
          momentumScore -= 16;
          watchEvidence.push(`15M RSI turned up to ${tf15.rsi14.toFixed(1)}.`);
        }
      }
    }
    if (tf15.macdHistogramDelta !== null) {
      const favorable = (trade.side === 'LONG' && tf15.macdHistogramDelta > 0) || (trade.side === 'SHORT' && tf15.macdHistogramDelta < 0);
      if (favorable) momentumScore += 10;
      else {
        momentumScore -= 10;
        watchEvidence.push('MACD histogram momentum decelerating against position.');
      }
    }
    // Strong opposite displacement on 5M or 15M
    if (
      tf5 &&
      tf15.atr14 !== null &&
      livePrice !== null &&
      Math.abs(livePrice - tf15.lastPrice) >= tf15.atr14 * 1.15 &&
      ((trade.side === 'LONG' && livePrice < tf15.lastPrice) || (trade.side === 'SHORT' && livePrice > tf15.lastPrice))
    ) {
      momentumScore -= 18;
      exitEvidence.push('Strong opposite price displacement (>1.15 ATR) against position.');
    }

    momentumScore = clamp(momentumScore);
    momentumState =
      momentumScore >= 72
        ? 'SUPPORTIVE'
        : momentumScore >= 52
          ? 'NEUTRAL'
          : momentumScore >= 34
            ? 'WEAKENING'
            : 'OPPOSED';
  }

  // 3. Order-Flow Health (0–100)
  let orderFlowScore = 55;
  if (orderFlow.available) {
    const flowAligned =
      (trade.side === 'LONG' && orderFlow.aggressiveBias === 'AGGRESSIVE_BUY') ||
      (trade.side === 'SHORT' && orderFlow.aggressiveBias === 'AGGRESSIVE_SELL');
    const flowOpp =
      (trade.side === 'LONG' && orderFlow.aggressiveBias === 'AGGRESSIVE_SELL') ||
      (trade.side === 'SHORT' && orderFlow.aggressiveBias === 'AGGRESSIVE_BUY');
    if (flowAligned) orderFlowScore += 20;
    if (flowOpp) {
      orderFlowScore -= 22;
      cautionEvidence.push(`Taker order flow reversed (${orderFlow.aggressiveBias.replace('_', ' ')}).`);
    }
    if (
      (trade.side === 'LONG' && orderFlowIntel.deltaDivergence === 'BEARISH_DIV') ||
      (trade.side === 'SHORT' && orderFlowIntel.deltaDivergence === 'BULLISH_DIV')
    ) {
      orderFlowScore -= 18;
      cautionEvidence.push(`Opposing delta divergence (${orderFlowIntel.deltaDivergence}).`);
    }
    if (
      (trade.side === 'LONG' && orderFlowIntel.absorptionCandidate === 'BEARISH_ABSORPTION') ||
      (trade.side === 'SHORT' && orderFlowIntel.absorptionCandidate === 'BULLISH_ABSORPTION')
    ) {
      orderFlowScore -= 12;
      watchEvidence.push(`Opposing absorption candidate (${orderFlowIntel.absorptionCandidate.replace('_', ' ')}).`);
    }
    if (orderFlowIntel.liquidityWithdrawalDetected) {
      orderFlowScore -= 8;
      watchEvidence.push(`L2 depth dropped ${orderFlowIntel.depthChangePct?.toFixed(1)}% (liquidity withdrawal).`);
    }
    const imb = orderFlow.orderBook?.imbalance;
    if (imb !== null && imb !== undefined) {
      orderFlowScore += trade.side === 'LONG' ? imb * 18 : -imb * 18;
    }
  }
  orderFlowScore = clamp(orderFlowScore);

  // 4. Volume Health (0–100)
  let volumeScore = 55;
  if (tf15?.relativeVolume !== null && tf15?.relativeVolume !== undefined) {
    const moveFavorable =
      (trade.side === 'LONG' && tf15.lastClosedCandleBullish) ||
      (trade.side === 'SHORT' && !tf15.lastClosedCandleBullish);
    if (tf15.relativeVolume >= 1.25 && moveFavorable) volumeScore = 85;
    else if (tf15.relativeVolume >= 1.25 && !moveFavorable) {
      volumeScore = 30;
      cautionEvidence.push(`High relative volume (${tf15.relativeVolume.toFixed(2)}x) on opposing candle.`);
    } else if (tf15.relativeVolume <= 0.65) {
      volumeScore = 44;
      watchEvidence.push(`Low relative volume (${tf15.relativeVolume.toFixed(2)}x) suggests weak conviction.`);
    } else {
      volumeScore = 62;
    }
  }
  volumeScore = clamp(volumeScore);

  // 5. Derivatives Health (0–100)
  let derivativesScore = 58;
  if (derivatives.available) {
    if (
      (trade.side === 'LONG' && derivatives.fundingRateExtreme === 'LONG_CROWDED') ||
      (trade.side === 'SHORT' && derivatives.fundingRateExtreme === 'SHORT_CROWDED')
    ) {
      derivativesScore -= 18;
      watchEvidence.push(`Funding rate indicates crowded ${trade.side.toLowerCase()} positioning.`);
    }
    if (
      (trade.side === 'LONG' && liquidationIntel.longSqueezeCandidate) ||
      (trade.side === 'SHORT' && liquidationIntel.shortSqueezeCandidate)
    ) {
      derivativesScore -= 24;
      cautionEvidence.push(`${trade.side} squeeze candidate active (OI/funding/liquidation pressure).`);
    }
    if (liquidationIntel.cascadeDetected) {
      derivativesScore -= 15;
      exitEvidence.push('Active liquidation cascade detected in live exchange feed.');
    }
    if (
      (trade.side === 'LONG' && derivatives.priceOiDivergence === 'BULLISH_ACCUMULATION') ||
      (trade.side === 'SHORT' && derivatives.priceOiDivergence === 'BEARISH_DISTRIBUTION')
    ) {
      derivativesScore += 16;
    }
  }
  derivativesScore = clamp(derivativesScore);

  // 6. Market Alignment (BTC / ETH) (0–100)
  let marketAlignmentScore = 55;
  if (context.btc.available || context.eth.available) {
    const btcOpp = context.btc.available && ((trade.side === 'LONG' && context.btc.intradayTrend === 'BEARISH') || (trade.side === 'SHORT' && context.btc.intradayTrend === 'BULLISH'));
    const ethOpp = context.eth.available && ((trade.side === 'LONG' && context.eth.intradayTrend === 'BEARISH') || (trade.side === 'SHORT' && context.eth.intradayTrend === 'BULLISH'));
    if (!btcOpp && !ethOpp) marketAlignmentScore = 82;
    else if (btcOpp && ethOpp) {
      marketAlignmentScore = 25;
      cautionEvidence.push(`Both BTC (${context.btc.intradayTrend}) and ETH (${context.eth.intradayTrend}) oppose ${trade.side}.`);
    } else {
      marketAlignmentScore = 48;
    }
  }
  marketAlignmentScore = clamp(marketAlignmentScore);

  // Overall Health Score (transparent weighted average strictly over available pillars)
  const weightedPillars: { score: number; weight: number; available: boolean }[] = [
    { score: structureScore, weight: 0.25, available: tf15 !== null },
    { score: momentumScore, weight: 0.2, available: tf15 !== null },
    { score: orderFlowScore, weight: 0.2, available: orderFlow.available },
    { score: volumeScore, weight: 0.1, available: tf15?.relativeVolume !== null && tf15?.relativeVolume !== undefined },
    { score: derivativesScore, weight: 0.15, available: derivatives.available },
    { score: marketAlignmentScore, weight: 0.1, available: context.btc.available || context.eth.available },
  ];
  const activeWeightSum = weightedPillars.reduce((sum, p) => sum + (p.available ? p.weight : 0), 0);
  const overall =
    activeWeightSum > 0
      ? clamp(
          weightedPillars.reduce((sum, p) => sum + (p.available ? p.score * p.weight : 0), 0) /
            activeWeightSum,
        )
      : 50;
  const reversalRisk = clamp(
    (100 - overall) * 0.6 +
      exitEvidence.length * 18 +
      cautionEvidence.length * 8 +
      watchEvidence.length * 3,
  );

  // Differentiate ordinary pullback vs. genuine reversal
  const htfIntact =
    !tf1h ||
    (trade.side === 'LONG' && tf1h.trend === 'BULLISH') ||
    (trade.side === 'SHORT' && tf1h.trend === 'BEARISH');
  const isPullbackLikely =
    exitEvidence.length === 0 &&
    cautionEvidence.length <= 1 &&
    htfIntact &&
    structureScore >= 45;

  // Build Intelligent Exit Warnings (never warn on one weak indicator alone for CAUTION/EXIT_ALERT)
  const warnings: ExitWarning[] = [];
  const totalConfirmations = exitEvidence.length + cautionEvidence.length;

  const slBreached =
    livePrice !== null && (trade.side === 'LONG' ? livePrice <= trade.stopLoss : livePrice >= trade.stopLoss);

  if (slBreached || exitEvidence.length >= 2 || (exitEvidence.length >= 1 && totalConfirmations >= policy.minConfirmationsForExitAlert)) {
    warnings.push({
      id: `warn-exit-${trade.id}-${now}`,
      timestamp: now,
      severity: 'EXIT_ALERT',
      affectedTimeframe: '15m',
      confidence: exitEvidence.length >= 2 || slBreached ? 'HIGH' : 'MEDIUM',
      evidence: [...exitEvidence, ...cautionEvidence].slice(0, 8),
      recommendedAction: policy.onExitAlert,
      thesisValid: false,
      isPullbackLikely: false,
      summary: slBreached
        ? 'Stop-loss level breached — original trade thesis invalidated.'
        : 'Multiple confirmed invalidation signals oppose the open thesis.',
    });
  } else if (cautionEvidence.length >= policy.minFactorsForCaution || (cautionEvidence.length >= 1 && watchEvidence.length >= 2)) {
    warnings.push({
      id: `warn-caut-${trade.id}-${now}`,
      timestamp: now,
      severity: 'CAUTION',
      affectedTimeframe: '15m',
      confidence: cautionEvidence.length >= 3 ? 'HIGH' : 'MEDIUM',
      evidence: [...cautionEvidence, ...watchEvidence].slice(0, 8),
      recommendedAction: policy.onCaution,
      thesisValid: structureScore >= 40,
      isPullbackLikely: false,
      summary: 'Multiple independent warning factors detected against open position.',
    });
  } else if (watchEvidence.length >= 1 || cautionEvidence.length === 1) {
    warnings.push({
      id: `warn-watch-${trade.id}-${now}`,
      timestamp: now,
      severity: 'WATCH',
      affectedTimeframe: '15m',
      confidence: 'LOW',
      evidence: [...cautionEvidence, ...watchEvidence].slice(0, 6),
      recommendedAction: isPullbackLikely ? 'HOLD' : policy.onWatch,
      thesisValid: true,
      isPullbackLikely,
      summary: isPullbackLikely
        ? 'Minor pullback / early deterioration detected — higher-timeframe structure remains intact.'
        : 'Early momentum or volume deterioration — monitor closely without premature exit.',
    });
  }

  const latestWarning = warnings[0] ?? null;

  const remQty = trade.quantity * trade.remainingFraction;
  const unrealizedPnlUsd = livePrice !== null ? (livePrice - trade.entryPrice) * dir * remQty : null;
  const riskPerUnit = Math.abs(trade.entryPrice - trade.stopLoss);
  const currentRMultiple =
    livePrice !== null && riskPerUnit > 0 ? ((livePrice - trade.entryPrice) * dir) / riskPerUnit : null;
  const tradeAgeMinutes = Math.max(0, Math.round((now - Date.parse(trade.createdAt)) / 60_000));

  const exitThesis = latestWarning
    ? latestWarning.thesisValid
      ? `Thesis remains valid (${latestWarning.isPullbackLikely ? 'likely normal pullback' : 'caution warranted'}). Suggested action: ${latestWarning.recommendedAction.replace(/_/g, ' ')}.`
      : `Thesis invalidated by ${latestWarning.evidence[0] ?? 'confirmed opposing structure'}. Suggested action: ${latestWarning.recommendedAction.replace(/_/g, ' ')}.`
    : `Original ${trade.side} thesis remains intact across structure, momentum, and flow checks.`;

  const timelineEntry: TradeHealthTimelineEntry = {
    timestamp: now,
    overallScore: overall,
    reversalRisk,
    severity: latestWarning?.severity ?? 'HEALTHY',
    note: latestWarning ? latestWarning.summary : 'All monitored pillars supportive or neutral.',
  };
  const timeline = [timelineEntry, ...priorTimeline].slice(0, 24);

  return {
    tradeId: trade.id,
    symbol: trade.symbol,
    side: trade.side,
    evaluatedAt: now,
    livePrice,
    entryPrice: trade.entryPrice,
    stopLoss: trade.stopLoss,
    tp1: trade.tp1,
    tp2: trade.tp2,
    tp3: trade.tp3,
    unrealizedPnlUsd,
    currentRMultiple,
    tradeAgeMinutes,
    scores: {
      overall,
      momentum: momentumScore,
      structure: structureScore,
      orderFlow: orderFlowScore,
      volume: volumeScore,
      derivatives: derivativesScore,
      marketAlignment: marketAlignmentScore,
      reversalRisk,
    },
    momentumState,
    structureState,
    latestWarning,
    warnings,
    exitThesis,
    missingMetrics,
    relevantNews: relevantNews.slice(0, 4),
    timeline,
    disclaimer:
      'Trade-health score (0–100) is a transparent heuristic supervision index — never a guaranteed probability of trade success. Never modifies or closes real exchange positions.',
  };
}
