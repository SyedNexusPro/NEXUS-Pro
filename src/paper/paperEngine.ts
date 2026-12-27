import type {
  ForwardPerformanceStats,
  PaperTradeRecord,
  RiskConfig,
  SignalSide,
} from '../shared/types';

export interface PaperSizingResult {
  allowed: boolean;
  rejectReason?: string;
  riskUsd: number;
  stopDistancePct: number;
  quantity: number;
  notionalUsd: number;
  marginRequiredUsd: number;
  effectiveLeverage: number;
  simulatedEntryFill: number;
  entryFeeUsd: number;
  assumptionsNote: string;
}

export function calculatePaperPosition(params: {
  equityUsd: number;
  side: SignalSide;
  liveReferencePrice: number;
  stopLoss: number;
  risk: RiskConfig;
  openTradesCount: number;
  dailyRealizedLossPct: number;
  hasDuplicateSymbol: boolean;
  consecutiveLosses: number;
  lastLossClosedAtMs: number | null;
}): PaperSizingResult {
  const {
    equityUsd,
    side,
    liveReferencePrice,
    stopLoss,
    risk,
    openTradesCount,
    dailyRealizedLossPct,
    hasDuplicateSymbol,
    consecutiveLosses,
    lastLossClosedAtMs,
  } = params;

  const baseFail = (reason: string): PaperSizingResult => ({
    allowed: false,
    rejectReason: reason,
    riskUsd: 0,
    stopDistancePct: 0,
    quantity: 0,
    notionalUsd: 0,
    marginRequiredUsd: 0,
    effectiveLeverage: 1,
    simulatedEntryFill: liveReferencePrice,
    entryFeeUsd: 0,
    assumptionsNote: reason,
  });

  if (risk.eventRiskPause) return baseFail('Event-risk pause is currently enabled.');
  if (openTradesCount >= risk.maxConcurrentTrades) {
    return baseFail(`Max concurrent paper trades reached (${openTradesCount}/${risk.maxConcurrentTrades}).`);
  }
  if (hasDuplicateSymbol) {
    return baseFail('Duplicate exposure blocked: an open paper trade already exists for this symbol.');
  }
  if (dailyRealizedLossPct >= risk.maxDailyLossPct) {
    return baseFail(`Daily loss limit reached (${dailyRealizedLossPct.toFixed(2)}% >= ${risk.maxDailyLossPct}%).`);
  }
  if (consecutiveLosses >= risk.cooldownLossesThreshold && lastLossClosedAtMs !== null) {
    const minsSince = (Date.now() - lastLossClosedAtMs) / 60_000;
    if (minsSince < risk.cooldownMinutes) {
      return baseFail(
        `Loss cooldown active (${consecutiveLosses} losses; ${Math.ceil(risk.cooldownMinutes - minsSince)}m left).`,
      );
    }
  }
  if (liveReferencePrice <= 0 || stopLoss <= 0) return baseFail('Invalid entry or stop-loss price.');
  if (side === 'LONG' && stopLoss >= liveReferencePrice) return baseFail('Long stop-loss must be below entry.');
  if (side === 'SHORT' && stopLoss <= liveReferencePrice) return baseFail('Short stop-loss must be above entry.');

  const slipMult = risk.slippageBps / 10_000;
  const simulatedEntryFill =
    side === 'LONG'
      ? liveReferencePrice * (1 + slipMult)
      : liveReferencePrice * (1 - slipMult);

  const stopDist = Math.abs(simulatedEntryFill - stopLoss);
  const stopDistancePct = (stopDist / simulatedEntryFill) * 100;
  const riskUsd = equityUsd * (risk.riskPerTradePct / 100);
  const rawQty = riskUsd / stopDist;
  const rawNotional = rawQty * simulatedEntryFill;
  const maxNotional = equityUsd * risk.maxLeverage;
  const notionalUsd = Math.min(rawNotional, maxNotional);
  const quantity = notionalUsd / simulatedEntryFill;
  const effectiveLeverage = Math.max(1, notionalUsd / Math.max(equityUsd, 1));
  const marginRequiredUsd = notionalUsd / Math.max(risk.maxLeverage, 1);
  const entryFeeUsd = notionalUsd * (risk.takerFeeBps / 10_000);

  return {
    allowed: true,
    riskUsd,
    stopDistancePct,
    quantity,
    notionalUsd,
    marginRequiredUsd,
    effectiveLeverage,
    simulatedEntryFill,
    entryFeeUsd,
    assumptionsNote: `Paper fill from live quote ±${risk.slippageBps} bps slippage, ${risk.takerFeeBps} bps taker fee.`,
  };
}

export function computeSimulatedExitFill(
  side: SignalSide,
  livePrice: number,
  slippageBps: number,
): number {
  const s = slippageBps / 10_000;
  return side === 'LONG' ? livePrice * (1 - s) : livePrice * (1 + s);
}

/**
 * Forward-only realized performance analytics (no backtester).
 * Strictly excludes OPEN / PARTIALLY_CLOSED trades from win/loss counts.
 */
export function computeForwardPerformance(
  trades: PaperTradeRecord[],
  startingBalanceUsd: number,
  totalRejectedSignals = 0,
  totalEvaluatedSignals = 0,
): ForwardPerformanceStats {
  const closed = trades
    .filter((t) => t.status === 'CLOSED')
    .sort((a, b) => Date.parse(a.closedAt ?? a.updatedAt) - Date.parse(b.closedAt ?? b.updatedAt));
  const openCount = trades.length - closed.length;

  let periodDays = 0;
  if (closed.length >= 2) {
    const start = Date.parse(closed[0].createdAt);
    const end = Date.parse(closed[closed.length - 1].closedAt ?? closed[closed.length - 1].updatedAt);
    periodDays = Math.max(0, (end - start) / (1000 * 60 * 60 * 24));
  }

  const sampleReliability: ForwardPerformanceStats['sampleReliability'] =
    closed.length < 30
      ? 'INSUFFICIENT (<30)'
      : closed.length < 100
        ? 'PRELIMINARY (30–99)'
        : 'DEVELOPING (100+)';

  if (closed.length === 0) {
    return {
      evaluatedClosedTrades: 0,
      openTradesExcluded: openCount,
      evaluationPeriodDays: 0,
      sampleReliability,
      winRatePct: null,
      longWinRatePct: null,
      shortWinRatePct: null,
      avgRMultiple: null,
      expectancyUsd: null,
      profitFactor: null,
      maxDrawdownUsd: 0,
      maxDrawdownPct: 0,
      tp1HitRatePct: null,
      tp2HitRatePct: null,
      tp3HitRatePct: null,
      stopLossRatePct: null,
      signalRejectionRatePct:
        totalEvaluatedSignals > 0 ? (totalRejectedSignals / totalEvaluatedSignals) * 100 : null,
      bySymbol: [],
      bySetup: [],
      byTimeframe: [],
      byRegime: [],
    };
  }

  const wins = closed.filter((t) => t.realizedPnlUsd > 0);
  const longs = closed.filter((t) => t.side === 'LONG');
  const shorts = closed.filter((t) => t.side === 'SHORT');

  const grossProfit = wins.reduce((s, t) => s + t.realizedPnlUsd, 0);
  const grossLoss = Math.abs(
    closed.filter((t) => t.realizedPnlUsd < 0).reduce((s, t) => s + t.realizedPnlUsd, 0),
  );
  const netPnl = closed.reduce((s, t) => s + t.realizedPnlUsd, 0);
  const avgR =
    closed.reduce((s, t) => s + (t.realizedRMultiple ?? 0), 0) / closed.length;

  // Equity curve max drawdown on realized closed trades
  let equity = startingBalanceUsd;
  let peak = equity;
  let maxDdUsd = 0;
  let maxDdPct = 0;
  for (const t of closed) {
    equity += t.realizedPnlUsd;
    if (equity > peak) peak = equity;
    const dd = peak - equity;
    const ddPct = peak > 0 ? (dd / peak) * 100 : 0;
    if (dd > maxDdUsd) maxDdUsd = dd;
    if (ddPct > maxDdPct) maxDdPct = ddPct;
  }

  const groupStats = (keyFn: (t: PaperTradeRecord) => string) => {
    const map = new Map<string, PaperTradeRecord[]>();
    for (const t of closed) {
      const k = keyFn(t);
      const arr = map.get(k) ?? [];
      arr.push(t);
      map.set(k, arr);
    }
    return [...map.entries()].map(([key, rows]) => ({
      key,
      trades: rows.length,
      winRatePct: (rows.filter((r) => r.realizedPnlUsd > 0).length / rows.length) * 100,
      netPnlUsd: rows.reduce((s, r) => s + r.realizedPnlUsd, 0),
      avgR: rows.reduce((s, r) => s + (r.realizedRMultiple ?? 0), 0) / rows.length,
    }));
  };

  return {
    evaluatedClosedTrades: closed.length,
    openTradesExcluded: openCount,
    evaluationPeriodDays: Number(periodDays.toFixed(1)),
    sampleReliability,
    winRatePct: (wins.length / closed.length) * 100,
    longWinRatePct: longs.length ? (longs.filter((t) => t.realizedPnlUsd > 0).length / longs.length) * 100 : null,
    shortWinRatePct: shorts.length ? (shorts.filter((t) => t.realizedPnlUsd > 0).length / shorts.length) * 100 : null,
    avgRMultiple: avgR,
    expectancyUsd: netPnl / closed.length,
    profitFactor: grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? null : 0,
    maxDrawdownUsd: maxDdUsd,
    maxDrawdownPct: maxDdPct,
    tp1HitRatePct: (closed.filter((t) => t.tp1Hit).length / closed.length) * 100,
    tp2HitRatePct: (closed.filter((t) => t.tp2Hit).length / closed.length) * 100,
    tp3HitRatePct: (closed.filter((t) => t.tp3Hit).length / closed.length) * 100,
    stopLossRatePct:
      (closed.filter((t) => t.exitReason?.toUpperCase().includes('STOP')).length / closed.length) * 100,
    signalRejectionRatePct:
      totalEvaluatedSignals > 0 ? (totalRejectedSignals / totalEvaluatedSignals) * 100 : null,
    bySymbol: groupStats((t) => t.symbol).map(({ key, trades: count, winRatePct, netPnlUsd }) => ({
      key,
      trades: count,
      winRatePct,
      netPnlUsd,
    })),
    bySetup: groupStats((t) => t.setupType).map(({ key, trades: count, winRatePct, avgR: ar }) => ({
      key,
      trades: count,
      winRatePct,
      avgR: ar,
    })),
    byTimeframe: groupStats((t) => t.timeframe).map(({ key, trades: count, winRatePct, avgR: ar }) => ({
      key,
      trades: count,
      winRatePct,
      avgR: ar,
    })),
    byRegime: groupStats((t) => t.regime).map(({ key, trades: count, winRatePct, avgR: ar }) => ({
      key,
      trades: count,
      winRatePct,
      avgR: ar,
    })),
  };
}
