import assert from 'node:assert/strict';
import { adx, atr, ema, macd, pearsonCorrelation, rsi } from '../src/analysis/indicators';
import { analyzeTimeframe } from '../src/analysis/mtfStructure';
import { detectSRZones } from '../src/analysis/supportResistance';
import { evaluateBreakout } from '../src/analysis/breakoutEngine';
import { evaluateSignalCandidate } from '../src/signals/signalEngine';
import { calculatePaperPosition, computeForwardPerformance, computeSimulatedExitFill } from '../src/paper/paperEngine';
import { analyzeDevelopingStructure, analyzeWyckoff, computeVolumeProfile } from '../src/analysis/wyckoffVolumeProfile';
import { buildOrderFlowIntelligence } from '../src/analysis/orderFlowIntel';
import { analyzeLiquidationIntel } from '../src/analysis/liquidationIntel';
import { classifyMarketRegime } from '../src/analysis/regimeClassifier';
import { evaluateTradeHealth } from '../src/analysis/tradeHealthEngine';
import { evaluateMLReadiness } from '../src/analysis/mlReadiness';
import { DEFAULT_TERMINAL_SETTINGS } from '../src/shared/schemas';
import type {
  BTCETHContext,
  DerivativesMetrics,
  FuturesCandle,
  OrderFlowSummary,
  PaperTradeRecord,
  SMCAnalysis,
  SRZone,
} from '../src/shared/types';

// Deterministic synthetic fixture generator strictly for unit testing (never used in runtime app)
function makeCandles(closes: number[], opts?: { wickHighIdx?: number; wickHigh?: number; unclosedTail?: boolean }): FuturesCandle[] {
  const baseTime = 1_700_000_000_000;
  return closes.map((close, i) => {
    const prev = i > 0 ? closes[i - 1] : close;
    const open = (prev + close) / 2;
    let high = Math.max(open, close) * 1.003;
    const low = Math.min(open, close) * 0.997;
    if (opts?.wickHighIdx === i && opts.wickHigh !== undefined) high = opts.wickHigh;
    const isClosed = !(opts?.unclosedTail && i === closes.length - 1);
    return {
      openTime: baseTime + i * 900_000,
      closeTime: baseTime + (i + 1) * 900_000 - 1,
      open,
      high,
      low,
      close,
      volume: 100 + (i % 5) * 10,
      quoteVolume: (100 + (i % 5) * 10) * close,
      trades: 250,
      takerBuyBaseVolume: 55,
      takerBuyQuoteVolume: 55 * close,
      isClosed,
    };
  });
}

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

// 1. Indicators
test('Indicators: EMA, RSI, MACD, ATR, ADX, Pearson', () => {
  const vals = Array.from({ length: 60 }, (_, i) => 100 + i * 0.8 + Math.sin(i * 0.3) * 0.5);
  const e = ema(vals, 20);
  assert.equal(e[18], null);
  assert.ok(e[19] !== null && Number.isFinite(e[19]!));
  assert.ok(e[59]! > e[30]!);

  const r = rsi(vals, 14);
  assert.ok(r[59]! > 60 && r[59]! <= 100);

  const m = macd(vals, 12, 26, 9);
  assert.ok(m.histogram[59] !== null);

  const candles = makeCandles(vals);
  const a = atr(candles, 14);
  assert.ok(a[59]! > 0);

  const x = adx(candles, 14);
  assert.ok(x !== null && x > 0 && x <= 100);

  const corr = pearsonCorrelation(vals, vals.map((v) => v * 2 + 5));
  assert.ok(corr !== null && corr > 0.99);
});

// 2. Non-repainting closed-candle filtering & MTF pivots
test('MTF Structure ignores unclosed tail candle', () => {
  const series = [
    100, 101, 102, 103, 105, 104, 103, 102, 101, 100,
    101, 102, 104, 106, 108, 107, 106, 105, 104, 105,
    106, 108, 110, 109, 108, 107, 106, 107, 108, 109,
    110, 112, 111, 110, 111, 112, 114, 115, 116, 117,
  ];
  const closedOnly = analyzeTimeframe(makeCandles(series), '15m', 2, 2);
  const withOpenTail = analyzeTimeframe(makeCandles([...series, 999], { unclosedTail: true }), '15m', 2, 2);
  assert.ok(closedOnly && withOpenTail);
  assert.equal(closedOnly.candleCount, withOpenTail.candleCount);
  assert.equal(closedOnly.lastPrice, withOpenTail.lastPrice);
  assert.ok(closedOnly.pivots.every((p) => p.confirmed));
});

// 3. Support/Resistance zone detection & role reversal
test('SR Zones cluster swings and detect role reversal', () => {
  const series = [
    100, 102, 104, 106, 108, 106, 104, 102, 100, 102,
    104, 106, 108.1, 106, 104, 102, 101, 103, 105, 108,
    110, 112, 114, 112, 110, 108.1, 110, 112, 114, 116,
    115, 114, 113, 112, 113, 114, 115, 116, 117, 118,
  ];
  const c15 = makeCandles(series);
  const a15 = analyzeTimeframe(c15, '15m', 2, 2);
  const zones = detectSRZones(
    { '4h': null, '1h': null, '15m': a15, '5m': null },
    { '4h': [], '1h': [], '15m': c15, '5m': [] },
    118,
  );
  assert.ok(zones.length > 0);
  assert.ok(zones.some((z) => z.roleReversed));
});

// 4. Wick-only probe is NOT a confirmed breakout
test('Breakout engine classifies wick-only probe as LIQUIDITY_GRAB_HIGH', () => {
  const closes = Array.from({ length: 30 }, (_, i) => 100 + (i % 3) * 0.2);
  const resZone: SRZone = {
    id: 'z1',
    type: 'RESISTANCE',
    tier: 'PRIMARY',
    timeframe: '1h',
    origin: 'test',
    priceLow: 101.0,
    priceHigh: 102.0,
    midPrice: 101.5,
    touches: 3,
    volumeConfirmed: true,
    roleReversed: false,
    strength: 80,
    freshness: 'FRESH',
    lastInteractionTime: Date.now(),
  };
  const candles = makeCandles(closes, { wickHighIdx: 29, wickHigh: 104.0 });
  const tf15 = analyzeTimeframe(candles, '15m', 2, 2);
  const of: OrderFlowSummary = {
    available: true,
    takerBuyRatio: 0.4,
    takerBuyUsdWindow: 4000,
    takerSellUsdWindow: 6000,
    deltaUsdWindow: -2000,
    aggressiveBias: 'AGGRESSIVE_SELL',
    cvdSeries: [],
    orderBook: null,
    note: 'fixture',
  };
  const res = evaluateBreakout(candles, tf15, [resZone], of);
  assert.equal(res.classification, 'LIQUIDITY_GRAB_HIGH');
  assert.equal(res.closedBeyondLevel, false);
});

// 5. Signal scoring exact weights & mandatory gate cannot be overridden
test('Signal engine blocks high-score setup when mandatory gate fails & checks dedup/expiry', () => {
  const weights = DEFAULT_TERMINAL_SETTINGS.weights;
  assert.equal(Object.values(weights).reduce((s, v) => s + v, 0), 100);

  const bullSeries = Array.from({ length: 45 }, (_, i) =>
    100 + i * 0.7 + (i % 5 === 3 ? -1.4 : i % 5 === 4 ? -0.4 : 0),
  );
  const c = makeCandles(bullSeries);
  const tf = analyzeTimeframe(c, '15m', 2, 2)!;
  const deriv: DerivativesMetrics = {
    symbol: 'BTCUSDT',
    available: true,
    markPrice: 140,
    indexPrice: 140,
    lastPrice: 140,
    markLastBasisPct: 0,
    fundingRate: -0.0001,
    fundingRateExtreme: 'NORMAL',
    nextFundingTime: Date.now() + 3600_000,
    fundingHistory: [],
    openInterest: 1000,
    openInterestUsd: 140_000,
    oiChangePct15m: 1.2,
    oiChangePct1h: 2.5,
    oiChangePct4h: 4.0,
    priceOiDivergence: 'BULLISH_ACCUMULATION',
    fundingOiDivergence: 'Constructive',
    exchangeEventTime: Date.now(),
    serverReceivedTime: Date.now(),
  };
  const of: OrderFlowSummary = {
    available: true,
    takerBuyRatio: 0.65,
    takerBuyUsdWindow: 6500,
    takerSellUsdWindow: 3500,
    deltaUsdWindow: 3000,
    aggressiveBias: 'AGGRESSIVE_BUY',
    cvdSeries: [],
    orderBook: {
      symbol: 'BTCUSDT',
      bids: [],
      asks: [],
      bestBid: 139.99,
      bestAsk: 140.01,
      spreadAbs: 0.02,
      spreadBps: 1.4,
      bidDepthUsd: 100_000,
      askDepthUsd: 70_000,
      imbalance: 0.18,
      largestBidWall: null,
      largestAskWall: null,
      lastUpdateId: 1,
      exchangeEventTime: Date.now(),
      serverReceivedTime: Date.now(),
    },
    note: 'fixture',
  };
  const smc: SMCAnalysis = {
    equalHighs: [],
    equalLows: [],
    buySideLiquidity: [],
    sellSideLiquidity: [],
    sweeps: [{ side: 'SSL_SWEEP', level: 135, wickPrice: 134, closePrice: 136, time: Date.now(), observationType: 'CONFIRMED_OBSERVATION' }],
    displacementDetected: 'BULLISH',
    fvgs: [{ id: 'f1', type: 'BULLISH_FVG', priceLow: 136, priceHigh: 137, time: Date.now(), filled: false, origin: 'CONFIRMED_IMBALANCE' }],
    orderBlocks: [{ id: 'o1', type: 'BULLISH_OB', priceLow: 135, priceHigh: 136, time: Date.now(), mitigated: false, classification: 'INFERRED_INTERPRETATION' }],
    dealingRange: { high: 142, low: 130, equilibrium: 136, currentZone: 'DISCOUNT' },
    disclaimer: 'fixture',
  };
  const ctx: BTCETHContext = {
    btc: { available: true, price: 90000, changePct24h: 2, htfTrend: 'BULLISH', intradayTrend: 'BULLISH', rsi14: 60, volatilityRegime: 'NORMAL', nearestSupport: 88000, nearestResistance: 92000 },
    eth: { available: true, price: 3000, changePct24h: 2, htfTrend: 'BULLISH', intradayTrend: 'BULLISH', rsi14: 58, volatilityRegime: 'NORMAL', nearestSupport: 2900, nearestResistance: 3100 },
    correlationWithSymbol: 0.9,
    marketRegimeLabel: 'Risk-On',
    alignmentNote: 'Aligned',
    updatedAt: Date.now(),
  };

  const primarySup: SRZone = {
    id: 'sup1',
    type: 'SUPPORT',
    tier: 'PRIMARY',
    timeframe: '4h',
    origin: '4H swing lows',
    priceLow: 138,
    priceHigh: 139.5,
    midPrice: 138.75,
    touches: 3,
    volumeConfirmed: true,
    roleReversed: true,
    strength: 88,
    freshness: 'FRESH',
    lastInteractionTime: Date.now(),
  };

  const baseArgs = {
    symbol: 'BTCUSDT',
    currentPrice: 140,
    exchangeEventTime: Date.now(),
    staleLocked: false,
    mtf: { '4h': { ...tf, trend: 'BULLISH' as const }, '1h': { ...tf, trend: 'BULLISH' as const }, '15m': { ...tf, trend: 'BULLISH' as const, rsi14: 58, macdHistogramDelta: 0.2, relativeVolume: 1.4 }, '5m': { ...tf, lastClosedCandleBullish: true } },
    srZones: [primarySup],
    breakout: {
      classification: 'BREAKOUT_RETEST_BULL' as const,
      levelPrice: 138,
      closedBeyondLevel: true,
      rvolConfirmed: true,
      atrExpanded: true,
      followThroughConfirmed: true,
      retestHeld: true,
      orderFlowConfirmed: true,
      structureAligned: true,
      rationale: 'retest held',
    },
    smc,
    derivatives: deriv,
    orderFlow: of,
    context: ctx,
    weights,
    risk: DEFAULT_TERMINAL_SETTINGS.risk,
    enabledEntryStyles: DEFAULT_TERMINAL_SETTINGS.enabledEntryStyles,
    signalExpiryMinutes: 90,
  };

  const okSig = evaluateSignalCandidate(baseArgs)!;
  assert.ok(okSig.confluenceScore >= 85, `Expected >=85 got ${okSig.confluenceScore}`);
  assert.equal(okSig.allMandatoryPassed, true);
  assert.equal(okSig.status, 'CONFIRMED');
  const expiryMins = Math.round((okSig.expiryAt - okSig.createdAt) / 60_000);
  assert.equal(expiryMins, 90);

  // Stale lock MUST override high confluence score
  const staleSig = evaluateSignalCandidate({ ...baseArgs, staleLocked: true })!;
  assert.ok(staleSig.confluenceScore >= 85);
  assert.equal(staleSig.allMandatoryPassed, false);
  assert.equal(staleSig.qualityTier, 'REJECTED');

  // Duplicate key MUST block
  const dupSig = evaluateSignalCandidate({ ...baseArgs, existingActiveDedupKeys: [okSig.dedupKey] })!;
  assert.equal(dupSig.allMandatoryPassed, false);
  assert.equal(dupSig.qualityTier, 'REJECTED');
});

// 6. Paper-trade sizing & risk controls
test('Paper sizing, slippage, fees, and risk gates work strictly', () => {
  const r = DEFAULT_TERMINAL_SETTINGS.risk;
  const ok = calculatePaperPosition({
    equityUsd: 10000,
    side: 'LONG',
    liveReferencePrice: 100,
    stopLoss: 98,
    risk: r,
    openTradesCount: 0,
    dailyRealizedLossPct: 0,
    hasDuplicateSymbol: false,
    consecutiveLosses: 0,
    lastLossClosedAtMs: null,
  });
  assert.equal(ok.allowed, true);
  assert.ok(ok.simulatedEntryFill > 100); // buy slippage
  assert.ok(ok.entryFeeUsd > 0);
  assert.ok(computeSimulatedExitFill('LONG', 100, r.slippageBps) < 100); // sell slippage

  const dailyBlocked = calculatePaperPosition({
    equityUsd: 10000,
    side: 'LONG',
    liveReferencePrice: 100,
    stopLoss: 98,
    risk: r,
    openTradesCount: 0,
    dailyRealizedLossPct: r.maxDailyLossPct,
    hasDuplicateSymbol: false,
    consecutiveLosses: 0,
    lastLossClosedAtMs: null,
  });
  assert.equal(dailyBlocked.allowed, false);

  const dupBlocked = calculatePaperPosition({
    equityUsd: 10000,
    side: 'LONG',
    liveReferencePrice: 100,
    stopLoss: 98,
    risk: r,
    openTradesCount: 1,
    dailyRealizedLossPct: 0,
    hasDuplicateSymbol: true,
    consecutiveLosses: 0,
    lastLossClosedAtMs: null,
  });
  assert.equal(dupBlocked.allowed, false);

  const cooldownBlocked = calculatePaperPosition({
    equityUsd: 10000,
    side: 'LONG',
    liveReferencePrice: 100,
    stopLoss: 98,
    risk: r,
    openTradesCount: 0,
    dailyRealizedLossPct: 0,
    hasDuplicateSymbol: false,
    consecutiveLosses: 3,
    lastLossClosedAtMs: Date.now() - 5 * 60_000,
  });
  assert.equal(cooldownBlocked.allowed, false);
});

// 7. Forward performance strictly excludes open trades
test('Forward performance counts realized CLOSED trades only', () => {
  const mkTrade = (id: string, status: PaperTradeRecord['status'], pnl: number, rMult: number): PaperTradeRecord => ({
    id,
    ownerId: 'u1',
    signalId: 's1',
    symbol: 'BTCUSDT',
    side: 'LONG',
    setupType: 'BREAKOUT_RETEST',
    timeframe: '15m',
    regime: 'NORMAL',
    status,
    entryPrice: 100,
    entryFillAssumingBps: 2,
    entryFeeUsd: 1,
    stopLoss: 98,
    tp1: 102,
    tp2: 104,
    tp3: 106,
    tp1Hit: pnl > 0,
    tp2Hit: pnl > 0,
    tp3Hit: false,
    notionalUsd: 1000,
    leverage: 2,
    quantity: 10,
    remainingFraction: status === 'CLOSED' ? 0 : 1,
    fundingCostUsd: 0,
    realizedPnlUsd: pnl,
    realizedRMultiple: rMult,
    exchangeEntryTimestamp: new Date().toISOString(),
    assumptionsNote: 'test',
    createdAt: new Date(Date.now() - 86_400_000).toISOString(),
    updatedAt: new Date().toISOString(),
    closedAt: status === 'CLOSED' ? new Date().toISOString() : undefined,
  });

  const stats = computeForwardPerformance(
    [
      mkTrade('t1', 'CLOSED', 200, 2),
      mkTrade('t2', 'CLOSED', -100, -1),
      mkTrade('t3', 'OPEN', 999, 9), // MUST be excluded
      mkTrade('t4', 'PARTIALLY_CLOSED', 50, 0.5), // MUST be excluded
    ],
    10_000,
  );
  assert.equal(stats.evaluatedClosedTrades, 2);
  assert.equal(stats.openTradesExcluded, 2);
  assert.equal(stats.winRatePct, 50);
  assert.equal(stats.profitFactor, 2);
  assert.equal(stats.sampleReliability, 'INSUFFICIENT (<30)');
});

// 8. Wyckoff, Volume Profile & Developing Structure (Modules 3 & 4)
test('Volume Profile computes POC/VAH/VAL and Wyckoff detects Spring', () => {
  const closes = Array.from({ length: 45 }, (_, i) => 100 + Math.sin(i * 0.4) * 1.2);
  const candles = makeCandles(closes, { unclosedTail: true });
  candles[40].low = 95;
  candles[40].close = 100.2;
  candles[40].volume = 400;

  const vp = computeVolumeProfile(candles, 16);
  assert.equal(vp.available, true);
  assert.ok(vp.poc !== null && vp.vah !== null && vp.val !== null);
  assert.ok(vp.vah! >= vp.poc! && vp.poc! >= vp.val!);

  const tf15 = analyzeTimeframe(candles, '15m', 2, 2);
  const dev = analyzeDevelopingStructure(candles, tf15, 2);
  assert.ok(dev.formingCandleBullish !== null);

  const wyk = analyzeWyckoff(candles, tf15, tf15, '15m');
  assert.equal(wyk.available, true);
  assert.ok(wyk.events.some((e) => e.type === 'SPRING'));
});

// 9. Order Flow Intelligence & Liquidity Withdrawal (Module 5)
test('Order Flow Intelligence flags depth withdrawal and large trades', () => {
  const closes = Array.from({ length: 20 }, (_, i) => 100 + i * 0.4);
  const candles = makeCandles(closes);
  const cvdSeries = candles.map((c, i) => ({ time: c.closeTime, cvd: 5000 - i * 400, delta: -400 }));
  const of: OrderFlowSummary = {
    available: true,
    takerBuyRatio: 0.42,
    takerBuyUsdWindow: 4200,
    takerSellUsdWindow: 5800,
    deltaUsdWindow: -1600,
    aggressiveBias: 'AGGRESSIVE_SELL',
    cvdSeries,
    orderBook: {
      symbol: 'BTCUSDT',
      bids: [],
      asks: [],
      bestBid: 107.9,
      bestAsk: 108.0,
      spreadAbs: 0.1,
      spreadBps: 9,
      bidDepthUsd: 30_000,
      askDepthUsd: 20_000,
      imbalance: 0.2,
      largestBidWall: null,
      largestAskWall: null,
      lastUpdateId: 2,
      exchangeEventTime: Date.now(),
      serverReceivedTime: Date.now(),
    },
    note: 'fixture',
  };
  const prevBook = { ...of.orderBook!, bidDepthUsd: 60_000, askDepthUsd: 40_000, lastUpdateId: 1 };
  const aggTrades = Array.from({ length: 20 }, (_, i) => ({
    id: i,
    price: 108,
    quantity: i === 19 ? 2 : 0.05,
    quoteQty: i === 19 ? 216_000 : 5400,
    timestamp: Date.now(),
    isBuyerMaker: true,
  }));
  const intel = buildOrderFlowIntelligence({ candles15m: candles, orderFlow: of, orderBook: of.orderBook, prevOrderBook: prevBook, aggTrades });
  assert.equal(intel.deltaDivergence, 'BEARISH_DIV');
  assert.equal(intel.liquidityWithdrawalDetected, true);
  assert.equal(intel.largeTradesCount, 1);
  assert.equal(intel.shortTermDeterioration, 'SIGNIFICANT');
});

// 10. Liquidation Intel, Regime Classifier, Trade Health & Exit Warnings, ML Readiness (Modules 1, 2, 6, 8, 10)
test('Liquidation Intel separates observed vs estimated zones; Trade Health distinguishes pullback vs invalidation; ML stays disabled', () => {
  const deriv: DerivativesMetrics = {
    symbol: 'BTCUSDT',
    available: true,
    markPrice: 100,
    indexPrice: 100,
    lastPrice: 100,
    markLastBasisPct: 0,
    fundingRate: 0.0005,
    fundingRateExtreme: 'LONG_CROWDED',
    nextFundingTime: Date.now() + 3600_000,
    fundingHistory: [],
    openInterest: 1000,
    openInterestUsd: 100_000,
    oiChangePct15m: -0.5,
    oiChangePct1h: -1.2,
    oiChangePct4h: -2,
    priceOiDivergence: 'LONG_UNWIND',
    fundingOiDivergence: 'Unwind',
    exchangeEventTime: Date.now(),
    serverReceivedTime: Date.now(),
  };
  const of: OrderFlowSummary = {
    available: true,
    takerBuyRatio: 0.4,
    takerBuyUsdWindow: 4000,
    takerSellUsdWindow: 6000,
    deltaUsdWindow: -2000,
    aggressiveBias: 'AGGRESSIVE_SELL',
    cvdSeries: [],
    orderBook: null,
    note: 'fixture',
  };
  const liqIntel = analyzeLiquidationIntel({
    currentPrice: 100,
    liquidations: [{ id: 'l1', symbol: 'BTCUSDT', side: 'LONG_LIQ', price: 99, quantity: 3000, notionalUsd: 297_000, exchangeEventTime: Date.now(), serverReceivedTime: Date.now() }],
    derivatives: deriv,
    orderFlow: of,
  });
  assert.equal(liqIntel.longSqueezeCandidate, true);
  assert.equal(liqIntel.estimatedZones.length, 6);

  const bullSeries = Array.from({ length: 40 }, (_, i) => 100 + i * 0.4);
  const tf = analyzeTimeframe(makeCandles(bullSeries), '15m', 2, 2)!;
  const ctx: BTCETHContext = {
    btc: { available: true, price: 90000, changePct24h: 1, htfTrend: 'BULLISH', intradayTrend: 'BULLISH', rsi14: 55, volatilityRegime: 'NORMAL', nearestSupport: 88000, nearestResistance: 92000 },
    eth: { available: true, price: 3000, changePct24h: 1, htfTrend: 'BULLISH', intradayTrend: 'BULLISH', rsi14: 55, volatilityRegime: 'NORMAL', nearestSupport: 2900, nearestResistance: 3100 },
    correlationWithSymbol: 0.85,
    marketRegimeLabel: 'Risk-on',
    alignmentNote: 'Aligned',
    updatedAt: Date.now(),
  };
  const ofIntel = buildOrderFlowIntelligence({ candles15m: makeCandles(bullSeries), orderFlow: { ...of, aggressiveBias: 'AGGRESSIVE_BUY' }, orderBook: null, prevOrderBook: null, aggTrades: [] });

  // Normal pullback scenario -> WATCH / HOLD, thesis remains valid
  const watchSnap = evaluateTradeHealth({
    trade: { id: 't1', symbol: 'BTCUSDT', side: 'LONG', entryPrice: 110, stopLoss: 105, tp1: 115, tp2: 120, tp3: 125, quantity: 1, remainingFraction: 1, realizedPnlUsd: 0, createdAt: new Date(Date.now() - 600_000).toISOString(), timeframe: '15m', setupType: 'BREAKOUT_RETEST' },
    livePrice: 111,
    mtf: { '4h': { ...tf, trend: 'BULLISH' }, '1h': { ...tf, trend: 'BULLISH' }, '15m': { ...tf, trend: 'BULLISH', relativeVolume: 0.55 }, '5m': tf },
    srZones: [],
    orderFlow: { ...of, aggressiveBias: 'AGGRESSIVE_BUY' },
    orderFlowIntel: ofIntel,
    derivatives: { ...deriv, fundingRateExtreme: 'NORMAL' },
    liquidationIntel: { ...liqIntel, longSqueezeCandidate: false, cascadeDetected: false },
    context: ctx,
    relevantNews: [],
  });
  assert.ok(watchSnap.scores.overall >= 55);
  assert.equal(watchSnap.latestWarning?.thesisValid ?? true, true);

  // Stop-loss breached + opposite CHoCH -> EXIT_ALERT, thesis invalidated
  const exitSnap = evaluateTradeHealth({
    trade: { id: 't2', symbol: 'BTCUSDT', side: 'LONG', entryPrice: 110, stopLoss: 105, tp1: 115, tp2: 120, tp3: 125, quantity: 1, remainingFraction: 1, realizedPnlUsd: 0, createdAt: new Date(Date.now() - 600_000).toISOString(), timeframe: '15m', setupType: 'BREAKOUT_RETEST' },
    livePrice: 104,
    mtf: {
      '4h': { ...tf, trend: 'BEARISH' },
      '1h': { ...tf, trend: 'BEARISH' },
      '15m': { ...tf, trend: 'BEARISH', structureEvents: [{ id: 'e1', type: 'CHOCH_BEAR', price: 106, time: Date.now(), barIndex: 30, description: 'Bear CHoCH' }] },
      '5m': tf,
    },
    srZones: [],
    orderFlow: of,
    orderFlowIntel: ofIntel,
    derivatives: deriv,
    liquidationIntel: { ...liqIntel, cascadeDetected: true },
    context: { ...ctx, btc: { ...ctx.btc, intradayTrend: 'BEARISH' }, eth: { ...ctx.eth, intradayTrend: 'BEARISH' } },
    relevantNews: [],
  });
  assert.equal(exitSnap.latestWarning?.severity, 'EXIT_ALERT');
  assert.equal(exitSnap.latestWarning?.thesisValid, false);

  const reg = classifyMarketRegime({
    mtf: { '4h': { ...tf, trend: 'BULLISH' }, '1h': { ...tf, trend: 'BEARISH' }, '15m': { ...tf, trend: 'BULLISH' }, '5m': tf },
    orderFlow: of,
    derivatives: deriv,
    wyckoff: { available: false, primaryPhase: 'UNCLASSIFIED', stage: 'CANDIDATE', events: [], disclaimer: '' },
    liquidationIntel: { ...liqIntel, longSqueezeCandidate: false, cascadeDetected: false },
    developing: analyzeDevelopingStructure(makeCandles(bullSeries), tf, 3),
  });
  assert.equal(reg.regime, 'UNCERTAIN_CONFLICTING');
  assert.ok(reg.conflicts.length >= 2);

  const ml = evaluateMLReadiness(12, 40);
  assert.equal(ml.enabled, false);
  assert.equal(ml.status, 'DISABLED_INSUFFICIENT_DATA');
});

console.log(`\nALL ${passed} TESTS PASSED`);
