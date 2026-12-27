export type FuturesTimeframe = '4h' | '1h' | '15m' | '5m';
export type SignalSide = 'LONG' | 'SHORT';
export type EntryStyle =
  | 'BREAKOUT_RETEST'
  | 'LIQUIDITY_SWEEP_REVERSAL'
  | 'TREND_CONTINUATION'
  | 'SR_REJECTION';

export type SignalStatus =
  | 'WATCHING'
  | 'CONFIRMED'
  | 'ACTIVE'
  | 'PARTIALLY_CLOSED'
  | 'TARGET_HIT'
  | 'STOP_LOSS_HIT'
  | 'INVALIDATED'
  | 'EXPIRED'
  | 'CANCELLED';

export type MarketTrend = 'BULLISH' | 'BEARISH' | 'RANGING';
export type VolatilityRegime = 'LOW_COMPRESSION' | 'NORMAL' | 'HIGH_EXPANSION' | 'EXTREME';
export type ConnectionState = 'CONNECTED' | 'CONNECTING' | 'RECONNECTING' | 'DISCONNECTED' | 'ERROR';

export type SectionId =
  | 'overview'
  | 'scanner'
  | 'signals'
  | 'signal-detail'
  | 'charts'
  | 'sr-zones'
  | 'smc'
  | 'derivatives'
  | 'context'
  | 'paper'
  | 'positions'
  | 'journal'
  | 'performance'
  | 'risk'
  | 'data-health'
  | 'settings'
  | 'trade-health'
  | 'wyckoff-regime'
  | 'news-intel';

export interface FuturesSymbolMeta {
  symbol: string;
  baseAsset: string;
  quoteAsset: string;
  status: string;
  contractType: string;
  pricePrecision: number;
  quantityPrecision: number;
  tickSize: number;
  stepSize: number;
  minQty: number;
  minNotional: number;
}

export interface FuturesCandle {
  openTime: number;
  closeTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  quoteVolume: number;
  trades: number;
  takerBuyBaseVolume: number;
  takerBuyQuoteVolume: number;
  isClosed: boolean;
}

export interface OrderBookLevel {
  price: number;
  quantity: number;
}

export interface OrderBookData {
  symbol: string;
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
  bestBid: number | null;
  bestAsk: number | null;
  spreadAbs: number | null;
  spreadBps: number | null;
  bidDepthUsd: number;
  askDepthUsd: number;
  imbalance: number | null; // -1..+1
  largestBidWall: { price: number; notionalUsd: number } | null;
  largestAskWall: { price: number; notionalUsd: number } | null;
  lastUpdateId: number;
  exchangeEventTime: number;
  serverReceivedTime: number;
}

export interface AggTrade {
  id: number;
  price: number;
  quantity: number;
  quoteQty: number;
  timestamp: number;
  isBuyerMaker: boolean; // true = aggressive sell; false = aggressive buy
}

export interface LiquidationPrint {
  id: string;
  symbol: string;
  side: 'LONG_LIQ' | 'SHORT_LIQ';
  price: number;
  quantity: number;
  notionalUsd: number;
  exchangeEventTime: number;
  serverReceivedTime: number;
}

export interface DerivativesMetrics {
  symbol: string;
  available: boolean;
  unavailableReason?: string;
  markPrice: number | null;
  indexPrice: number | null;
  lastPrice: number | null;
  markLastBasisPct: number | null;
  fundingRate: number | null; // decimal e.g. 0.0001 = 0.01%
  fundingRateExtreme: 'LONG_CROWDED' | 'SHORT_CROWDED' | 'NORMAL' | 'UNAVAILABLE';
  nextFundingTime: number | null;
  fundingHistory: { time: number; rate: number }[];
  openInterest: number | null;
  openInterestUsd: number | null;
  oiChangePct15m: number | null;
  oiChangePct1h: number | null;
  oiChangePct4h: number | null;
  priceOiDivergence: 'BULLISH_ACCUMULATION' | 'BEARISH_DISTRIBUTION' | 'SHORT_COVERING' | 'LONG_UNWIND' | 'NONE';
  fundingOiDivergence: string;
  exchangeEventTime: number | null;
  serverReceivedTime: number;
}

export interface ScannerFilters {
  minVolume24hUsd: number;
  minLiquidityDepthUsd: number;
  maxSpreadBps: number;
  minVolatilityPct: number;
  excludedSymbols: string[];
  onlyPerpetualTrading: boolean;
}

export interface ScannerRow {
  symbol: string;
  price: number;
  markPrice: number | null;
  changePct24h: number;
  quoteVolume24h: number;
  spreadBps: number | null;
  depthUsd: number | null;
  fundingRate: number | null;
  openInterestUsd: number | null;
  relativeVolume: number | null;
  trendDirection: MarketTrend;
  volatilityPct: number | null;
  volatilityRegime: VolatilityRegime;
  setupQuality: number | null;
  signalStatus: SignalStatus | 'NO_SETUP' | 'FILTERED';
  filterReason?: string;
  proposedSide: SignalSide | null;
  exchangeEventTime: number;
  freshnessMs: number;
}

export interface SwingPivot {
  index: number;
  time: number;
  price: number;
  type: 'HIGH' | 'LOW';
  label: 'HH' | 'HL' | 'LH' | 'LL' | 'EQH' | 'EQL' | 'START';
  confirmed: boolean;
  confirmedAtIndex?: number;
}

export interface StructureSignalEvent {
  id: string;
  type: 'BOS_BULL' | 'BOS_BEAR' | 'CHOCH_BULL' | 'CHOCH_BEAR';
  price: number;
  time: number;
  barIndex: number;
  description: string;
}

export interface TimeframeAnalysis {
  timeframe: FuturesTimeframe;
  candleCount: number;
  lastClosedTime: number;
  lastPrice: number;
  trend: MarketTrend;
  ema20: number | null;
  ema50: number | null;
  ema200: number | null;
  rsi14: number | null;
  atr14: number | null;
  atrPct: number | null;
  adx14: number | null;
  relativeVolume: number | null;
  macdHistogram: number | null;
  macdHistogramDelta: number | null;
  volatilityRegime: VolatilityRegime;
  phase:
    | 'TREND_CONTINUATION'
    | 'TREND_REVERSAL'
    | 'CONSOLIDATION'
    | 'RANGE_EXPANSION'
    | 'TRANSITIONAL';
  pivots: SwingPivot[];
  structureEvents: StructureSignalEvent[];
  lastClosedCandleBullish: boolean;
}

export interface SRZone {
  id: string;
  type: 'SUPPORT' | 'RESISTANCE';
  tier: 'PRIMARY' | 'SECONDARY';
  timeframe: FuturesTimeframe;
  origin: string;
  priceLow: number;
  priceHigh: number;
  midPrice: number;
  touches: number;
  volumeConfirmed: boolean;
  roleReversed: boolean;
  strength: number; // 0-100
  freshness: 'FRESH' | 'TESTED' | 'AGING';
  lastInteractionTime: number;
}

export interface BreakoutAssessment {
  classification:
    | 'CONFIRMED_BULLISH_BREAKOUT'
    | 'CONFIRMED_BEARISH_BREAKDOWN'
    | 'FAILED_BREAKOUT'
    | 'FAILED_BREAKDOWN'
    | 'LIQUIDITY_GRAB_HIGH'
    | 'LIQUIDITY_GRAB_LOW'
    | 'BREAKOUT_RETEST_BULL'
    | 'BREAKOUT_RETEST_BEAR'
    | 'RANGE_REJECTION'
    | 'NONE';
  levelPrice: number | null;
  closedBeyondLevel: boolean;
  rvolConfirmed: boolean;
  atrExpanded: boolean;
  followThroughConfirmed: boolean;
  retestHeld: boolean;
  orderFlowConfirmed: boolean;
  structureAligned: boolean;
  rationale: string;
}

export interface FVGZone {
  id: string;
  type: 'BULLISH_FVG' | 'BEARISH_FVG';
  priceLow: number;
  priceHigh: number;
  time: number;
  filled: boolean;
  origin: 'CONFIRMED_IMBALANCE';
}

export interface OrderBlockZone {
  id: string;
  type: 'BULLISH_OB' | 'BEARISH_OB';
  priceLow: number;
  priceHigh: number;
  time: number;
  mitigated: boolean;
  classification: 'INFERRED_INTERPRETATION';
}

export interface SMCAnalysis {
  equalHighs: { price: number; count: number; time: number }[];
  equalLows: { price: number; count: number; time: number }[];
  buySideLiquidity: { price: number; note: string }[];
  sellSideLiquidity: { price: number; note: string }[];
  sweeps: {
    side: 'BSL_SWEEP' | 'SSL_SWEEP';
    level: number;
    wickPrice: number;
    closePrice: number;
    time: number;
    observationType: 'CONFIRMED_OBSERVATION';
  }[];
  displacementDetected: 'BULLISH' | 'BEARISH' | 'NONE';
  fvgs: FVGZone[];
  orderBlocks: OrderBlockZone[];
  dealingRange: {
    high: number;
    low: number;
    equilibrium: number;
    currentZone: 'PREMIUM' | 'DISCOUNT' | 'EQUILIBRIUM';
  } | null;
  disclaimer: string;
}

export interface OrderFlowSummary {
  available: boolean;
  unavailableReason?: string;
  takerBuyRatio: number | null;
  takerBuyUsdWindow: number;
  takerSellUsdWindow: number;
  deltaUsdWindow: number;
  aggressiveBias: 'AGGRESSIVE_BUY' | 'AGGRESSIVE_SELL' | 'BALANCED';
  cvdSeries: { time: number; cvd: number; delta: number }[];
  orderBook: OrderBookData | null;
  note: string;
}

export interface BTCETHContext {
  btc: {
    available: boolean;
    price: number | null;
    changePct24h: number | null;
    htfTrend: MarketTrend;
    intradayTrend: MarketTrend;
    rsi14: number | null;
    volatilityRegime: VolatilityRegime;
    nearestSupport: number | null;
    nearestResistance: number | null;
  };
  eth: {
    available: boolean;
    price: number | null;
    changePct24h: number | null;
    htfTrend: MarketTrend;
    intradayTrend: MarketTrend;
    rsi14: number | null;
    volatilityRegime: VolatilityRegime;
    nearestSupport: number | null;
    nearestResistance: number | null;
  };
  correlationWithSymbol: number | null; // -1..+1 Pearson on 15m returns
  marketRegimeLabel: string;
  alignmentNote: string;
  updatedAt: number;
}

export interface ConfluenceWeights {
  htfStructure: number; // default 15
  supportResistance: number; // default 10
  liquiditySweep: number; // default 15
  breakoutFakeout: number; // default 10
  smcConfluence: number; // default 10
  fundingOi: number; // default 10
  volumeTakerFlow: number; // default 10
  entryConfirmation: number; // default 10
  btcEthAlignment: number; // default 5
  orderBookImbalance: number; // default 5
}

export interface ConfluenceFactor {
  key: keyof ConfluenceWeights;
  label: string;
  weight: number;
  rawScore: number; // 0-100
  weightedPoints: number;
  available: boolean;
  detail: string;
}

export interface MandatoryGateResult {
  id: string;
  label: string;
  passed: boolean;
  reason: string;
}

export interface SignalCandidate {
  id: string;
  dedupKey: string;
  symbol: string;
  side: SignalSide;
  status: SignalStatus;
  setupType: EntryStyle;
  timeframe: FuturesTimeframe;
  createdAt: number;
  exchangeDataTimestamp: number;
  expiryAt: number;
  entryPrice: number;
  entryZoneLow: number;
  entryZoneHigh: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number;
  riskRewardTp1: number;
  riskRewardTp2: number;
  riskRewardTp3: number;
  confluenceScore: number;
  qualityTier: 'HIGHEST_QUALITY' | 'HIGH_QUALITY' | 'WATCHLIST' | 'REJECTED';
  timeframeAlignment: string;
  regime: VolatilityRegime;
  supportingEvidence: string[];
  failedOrMissingEvidence: string[];
  invalidationConditions: string[];
  expiryCondition: string;
  mandatoryGates: MandatoryGateResult[];
  allMandatoryPassed: boolean;
  factors: ConfluenceFactor[];
  disclaimer: string;
}

export interface RiskConfig {
  virtualStartingBalance: number;
  riskPerTradePct: number;
  maxLeverage: number;
  takerFeeBps: number; // e.g. 5 bps = 0.05%
  slippageBps: number; // e.g. 2 bps = 0.02%
  minRiskReward: number;
  maxDailyLossPct: number;
  maxConcurrentTrades: number;
  cooldownLossesThreshold: number;
  cooldownMinutes: number;
  eventRiskPause: boolean;
  maxSpreadBpsForEntry: number;
  blockExtremeVolatility: boolean;
  blockChoppyMarket: boolean;
  maxFundingAbsPct: number;
}

export interface TerminalSettings {
  scanner: ScannerFilters;
  weights: ConfluenceWeights;
  risk: RiskConfig;
  enabledEntryStyles: EntryStyle[];
  signalExpiryMinutes: number;
  staleLockMs: number;
  exitPolicy?: ExitPolicyConfig;
  swingLookbackBars?: number;
}

export interface DataHealthSnapshot {
  exchange: 'Binance USD-M Futures';
  restStatus: ConnectionState;
  wsStatus: ConnectionState;
  liquidationWsStatus: ConnectionState;
  reconnectAttempts: number;
  lastRestSuccessAt: number | null;
  lastWsMessageAt: number | null;
  lastExchangeEventTime: number | null;
  clockSkewMs: number | null;
  freshnessMs: number | null;
  staleDataLocked: boolean;
  staleLockReason: string | null;
  rateLimitUsedWeight1m: number | null;
  activeSymbolsTracked: number;
  eligibleSymbolsCount: number;
  driftWarning: string | null;
  recentEvents: {
    id: string;
    timestamp: number;
    level: 'INFO' | 'WARN' | 'ERROR';
    category: string;
    message: string;
  }[];
  serverErrors: {
    id: string;
    timestamp: number;
    endpoint: string;
    message: string;
  }[];
}

export interface FullSymbolWorkspace {
  symbol: string;
  meta: FuturesSymbolMeta | null;
  exchange: 'Binance USD-M Futures';
  dataAvailable: boolean;
  errorMessage?: string;
  exchangeEventTime: number | null;
  serverReceivedTime: number;
  freshnessMs: number | null;
  staleLocked: boolean;
  price: number | null;
  changePct24h: number | null;
  quoteVolume24h: number | null;
  candles: Record<FuturesTimeframe, FuturesCandle[]>;
  mtf: Record<FuturesTimeframe, TimeframeAnalysis | null>;
  srZones: SRZone[];
  breakout: BreakoutAssessment;
  smc: SMCAnalysis;
  derivatives: DerivativesMetrics;
  orderFlow: OrderFlowSummary;
  liquidations: LiquidationPrint[];
  context: BTCETHContext;
  signal: SignalCandidate | null;
  intelligence?: WorkspaceIntelligenceExtensions;
}

export interface PersistedSignal {
  id: string;
  ownerId: string;
  dedupKey: string;
  symbol: string;
  side: SignalSide;
  status: SignalStatus;
  setupType: EntryStyle;
  timeframe: FuturesTimeframe;
  entryPrice: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number;
  riskRewardTp2: number;
  confluenceScore: number;
  qualityTier: string;
  regime: string;
  timeframeAlignment: string;
  invalidationText: string;
  expiryAt: string;
  exchangeDataTimestamp: string;
  createdAt: string;
  updatedAt: string;
}

export interface PaperTradeRecord {
  id: string;
  ownerId: string;
  signalId: string;
  symbol: string;
  side: SignalSide;
  setupType: EntryStyle;
  timeframe: FuturesTimeframe;
  regime: string;
  status: 'OPEN' | 'PARTIALLY_CLOSED' | 'CLOSED';
  entryPrice: number;
  entryFillAssumingBps: number;
  entryFeeUsd: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number;
  tp1Hit: boolean;
  tp2Hit: boolean;
  tp3Hit: boolean;
  notionalUsd: number;
  leverage: number;
  quantity: number;
  remainingFraction: number;
  fundingCostUsd: number;
  realizedPnlUsd: number;
  exitPrice?: number;
  exitReason?: string;
  realizedRMultiple?: number;
  exchangeEntryTimestamp: string;
  assumptionsNote: string;
  createdAt: string;
  updatedAt: string;
  closedAt?: string;
}

export interface PartialExitRecord {
  id: string;
  ownerId: string;
  tradeId: string;
  label: string;
  fillPrice: number;
  fractionClosed: number;
  quantityClosed: number;
  feeUsd: number;
  slippageBps: number;
  realizedPnlUsd: number;
  exchangeTimestamp: string;
  createdAt: string;
}

export interface TradeAuditEvent {
  id: string;
  ownerId: string;
  tradeId: string;
  eventType: string;
  message: string;
  price: number;
  exchangeTimestamp: string;
  createdAt: string;
}

export interface ForwardPerformanceStats {
  evaluatedClosedTrades: number;
  openTradesExcluded: number;
  evaluationPeriodDays: number;
  sampleReliability: 'INSUFFICIENT (<30)' | 'PRELIMINARY (30–99)' | 'DEVELOPING (100+)';
  winRatePct: number | null;
  longWinRatePct: number | null;
  shortWinRatePct: number | null;
  avgRMultiple: number | null;
  expectancyUsd: number | null;
  profitFactor: number | null;
  maxDrawdownUsd: number;
  maxDrawdownPct: number;
  tp1HitRatePct: number | null;
  tp2HitRatePct: number | null;
  tp3HitRatePct: number | null;
  stopLossRatePct: number | null;
  signalRejectionRatePct: number | null;
  bySymbol: { key: string; trades: number; winRatePct: number; netPnlUsd: number }[];
  bySetup: { key: string; trades: number; winRatePct: number; avgR: number }[];
  byTimeframe: { key: string; trades: number; winRatePct: number; avgR: number }[];
  byRegime: { key: string; trades: number; winRatePct: number; avgR: number }[];
}

// ============================================================================
// ADVANCED INTELLIGENCE & TRADE SUPERVISION MODULES (1–12)
// ============================================================================

export type PatternConfidenceStage = 'CANDIDATE' | 'DEVELOPING' | 'CONFIRMED';

export interface DevelopingStructure {
  formingCandleBullish: boolean | null;
  formingCandleRangePct: number | null;
  developingBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  rangeFormationActive: boolean;
  rangeHigh: number | null;
  rangeLow: number | null;
  trendExhaustionCandidate: boolean;
  exhaustionReason: string | null;
  swingMethodLabel: string;
  disclaimer: string;
}

export interface WyckoffEvent {
  type:
    | 'ACCUMULATION'
    | 'DISTRIBUTION'
    | 'SPRING'
    | 'UPTHRUST'
    | 'SIGN_OF_STRENGTH'
    | 'SIGN_OF_WEAKNESS'
    | 'TEST'
    | 'REACCUMULATION'
    | 'REDISTRIBUTION'
    | 'MARKUP'
    | 'MARKDOWN';
  stage: PatternConfidenceStage;
  timeframe: FuturesTimeframe;
  priceLevel: number | null;
  time: number;
  evidence: string;
}

export interface VolumeProfileBin {
  priceLow: number;
  priceHigh: number;
  priceMid: number;
  volume: number;
  pctOfTotal: number;
  classification: 'POC' | 'VAH_AREA' | 'HVN' | 'LVN' | 'NORMAL';
}

export interface VolumeProfile {
  available: boolean;
  poc: number | null;
  vah: number | null;
  val: number | null;
  hvns: number[];
  lvns: number[];
  bins: VolumeProfileBin[];
  totalVolume: number;
  note: string;
}

export interface WyckoffAnalysis {
  available: boolean;
  primaryPhase: WyckoffEvent['type'] | 'UNCLASSIFIED';
  stage: PatternConfidenceStage;
  events: WyckoffEvent[];
  disclaimer: string;
}

export interface OrderFlowIntelligence {
  deltaDivergence: 'BULLISH_DIV' | 'BEARISH_DIV' | 'NONE';
  deltaDivergenceDetail: string;
  volumeImbalancePct: number | null; // -100..+100
  absorptionCandidate: 'BULLISH_ABSORPTION' | 'BEARISH_ABSORPTION' | 'NONE';
  absorptionDetail: string;
  depthChangePct: number | null;
  liquidityWithdrawalDetected: boolean;
  largeTradesCount: number;
  largeTradesBuyUsd: number;
  largeTradesSellUsd: number;
  shortTermDeterioration: 'NONE' | 'MILD' | 'SIGNIFICANT';
  deteriorationDetail: string;
  disclaimer: string;
}

export interface EstimatedLiquidationZone {
  side: 'LONG_LIQ_EST' | 'SHORT_LIQ_EST';
  leverageTier: '25x' | '50x' | '100x';
  price: number;
  basisNote: string;
}

export interface LiquidationIntelligence {
  observedLongLiqUsd: number;
  observedShortLiqUsd: number;
  observedCount: number;
  longSqueezeCandidate: boolean;
  shortSqueezeCandidate: boolean;
  cascadeDetected: boolean;
  overcrowdedSide: 'LONGS' | 'SHORTS' | 'NONE';
  postLiquidationExhaustion: 'BULLISH_EXHAUSTION' | 'BEARISH_EXHAUSTION' | 'NONE';
  summary: string;
  estimatedZones: EstimatedLiquidationZone[];
  disclaimer: string;
}

export type MarketRegimeType =
  | 'STRONG_UPTREND'
  | 'STRONG_DOWNTREND'
  | 'SIDEWAYS_RANGE'
  | 'ACCUMULATION_CANDIDATE'
  | 'DISTRIBUTION_CANDIDATE'
  | 'VOLATILITY_COMPRESSION'
  | 'VOLATILITY_EXPANSION'
  | 'EXHAUSTION_CANDIDATE'
  | 'SQUEEZE_CANDIDATE'
  | 'UNCERTAIN_CONFLICTING';

export interface MarketRegimeState {
  regime: MarketRegimeType;
  confidence: 'LOW' | 'MEDIUM' | 'HIGH';
  uncertaintyScore: number; // 0-100 (higher = more conflicting sources)
  reasons: string[];
  conflicts: string[];
  summary: string;
}

export interface NewsItem {
  id: string;
  title: string;
  source: string;
  url: string;
  publishedAt: string;
  eventTimestamp: string | null;
  affectedAssets: string[];
  category:
    | 'EXCHANGE_ANNOUNCEMENT'
    | 'LISTING_DELISTING'
    | 'TOKEN_UNLOCK'
    | 'REGULATORY'
    | 'MACRO'
    | 'SECURITY_INCIDENT'
    | 'NETWORK_OUTAGE'
    | 'PROTOCOL'
    | 'MARKET_NEWS';
  relevance: 'HIGH' | 'MEDIUM' | 'LOW';
  verificationStatus: 'VERIFIED_FEED' | 'EXTERNAL_REPORT';
}

export interface NewsFeedSnapshot {
  available: boolean;
  items: NewsItem[];
  sourcesChecked: string[];
  unavailableSources: string[];
  fetchedAt: number;
  eventRiskFlag: boolean;
  eventRiskNote: string;
}

export interface MLReadinessState {
  enabled: false; // strictly false until verified forward-labelled sample threshold is met
  status: 'DISABLED_INSUFFICIENT_DATA';
  verifiedClosedTrades: number;
  requiredTrades: number;
  forwardObservationsCount: number;
  validationProtocol: string;
  reason: string;
  baselineComparison: string;
}

export type WarningSeverity = 'WATCH' | 'CAUTION' | 'EXIT_ALERT';
export type ExitPolicyAction =
  | 'HOLD'
  | 'TIGHTEN_STOP'
  | 'MOVE_BREAKEVEN'
  | 'PARTIAL_EXIT'
  | 'FULL_PAPER_EXIT';

export interface ExitPolicyConfig {
  onWatch: ExitPolicyAction;
  onCaution: ExitPolicyAction;
  onExitAlert: ExitPolicyAction;
  autoCloseRealPositions: false; // hard-coded safety invariant
  minFactorsForCaution: number;
  minConfirmationsForExitAlert: number;
}

export interface ExitWarning {
  id: string;
  timestamp: number;
  severity: WarningSeverity;
  affectedTimeframe: FuturesTimeframe;
  confidence: 'LOW' | 'MEDIUM' | 'HIGH';
  evidence: string[];
  recommendedAction: ExitPolicyAction;
  thesisValid: boolean;
  isPullbackLikely: boolean;
  summary: string;
}

export interface TradeHealthSubScores {
  overall: number; // 0-100
  momentum: number; // 0-100
  structure: number; // 0-100
  orderFlow: number; // 0-100
  volume: number; // 0-100
  derivatives: number; // 0-100
  marketAlignment: number; // 0-100
  reversalRisk: number; // 0-100 (higher = worse risk)
}

export interface TradeHealthTimelineEntry {
  timestamp: number;
  overallScore: number;
  reversalRisk: number;
  severity: WarningSeverity | 'HEALTHY';
  note: string;
}

export interface TradeHealthSnapshot {
  tradeId: string;
  symbol: string;
  side: SignalSide;
  evaluatedAt: number;
  livePrice: number | null;
  entryPrice: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number;
  unrealizedPnlUsd: number | null;
  currentRMultiple: number | null;
  tradeAgeMinutes: number;
  scores: TradeHealthSubScores;
  momentumState: 'SUPPORTIVE' | 'NEUTRAL' | 'WEAKENING' | 'OPPOSED';
  structureState: 'INTACT' | 'TESTING' | 'WEAKENING' | 'BROKEN';
  latestWarning: ExitWarning | null;
  warnings: ExitWarning[];
  exitThesis: string;
  missingMetrics: string[];
  relevantNews: NewsItem[];
  timeline: TradeHealthTimelineEntry[];
  disclaimer: string;
}

export interface WorkspaceIntelligenceExtensions {
  developingStructure: DevelopingStructure;
  wyckoff: WyckoffAnalysis;
  volumeProfile: VolumeProfile;
  orderFlowIntel: OrderFlowIntelligence;
  liquidationIntel: LiquidationIntelligence;
  regime: MarketRegimeState;
  news: NewsFeedSnapshot;
  mlReadiness: MLReadinessState;
}

