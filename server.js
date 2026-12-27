// server.ts
import "dotenv/config";
import express from "express";
import http from "http";
import path from "path";
import { fileURLToPath } from "url";
import { WebSocket as WebSocket2, WebSocketServer } from "ws";
import { createServer as createViteServer } from "vite";

// src/shared/schemas.ts
import { z } from "zod";
var futuresSymbolSchema = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{4,20}$/, "Invalid futures symbol format");
var futuresTimeframeSchema = z.enum(["4h", "1h", "15m", "5m"]);
var entryStyleSchema = z.enum([
  "BREAKOUT_RETEST",
  "LIQUIDITY_SWEEP_REVERSAL",
  "TREND_CONTINUATION",
  "SR_REJECTION"
]);
var scannerFiltersSchema = z.object({
  minVolume24hUsd: z.number().min(0).max(1e10),
  minLiquidityDepthUsd: z.number().min(0).max(5e8),
  maxSpreadBps: z.number().min(0.5).max(200),
  minVolatilityPct: z.number().min(0).max(50),
  excludedSymbols: z.array(z.string().trim().toUpperCase().max(20)).max(30),
  onlyPerpetualTrading: z.boolean()
});
var confluenceWeightsSchema = z.object({
  htfStructure: z.number().min(0).max(50),
  supportResistance: z.number().min(0).max(50),
  liquiditySweep: z.number().min(0).max(50),
  breakoutFakeout: z.number().min(0).max(50),
  smcConfluence: z.number().min(0).max(50),
  fundingOi: z.number().min(0).max(50),
  volumeTakerFlow: z.number().min(0).max(50),
  entryConfirmation: z.number().min(0).max(50),
  btcEthAlignment: z.number().min(0).max(50),
  orderBookImbalance: z.number().min(0).max(50)
});
var riskConfigSchema = z.object({
  virtualStartingBalance: z.number().min(100).max(1e7),
  riskPerTradePct: z.number().min(0.1).max(10),
  maxLeverage: z.number().min(1).max(50),
  takerFeeBps: z.number().min(0).max(50),
  slippageBps: z.number().min(0).max(50),
  minRiskReward: z.number().min(1).max(10),
  maxDailyLossPct: z.number().min(0.5).max(50),
  maxConcurrentTrades: z.number().int().min(1).max(20),
  cooldownLossesThreshold: z.number().int().min(1).max(10),
  cooldownMinutes: z.number().int().min(5).max(1440),
  eventRiskPause: z.boolean(),
  maxSpreadBpsForEntry: z.number().min(0.5).max(100),
  blockExtremeVolatility: z.boolean(),
  blockChoppyMarket: z.boolean(),
  maxFundingAbsPct: z.number().min(0.01).max(2)
});
var exitPolicyActionSchema = z.enum([
  "HOLD",
  "TIGHTEN_STOP",
  "MOVE_BREAKEVEN",
  "PARTIAL_EXIT",
  "FULL_PAPER_EXIT"
]);
var exitPolicySchema = z.object({
  onWatch: exitPolicyActionSchema,
  onCaution: exitPolicyActionSchema,
  onExitAlert: exitPolicyActionSchema,
  autoCloseRealPositions: z.literal(false),
  minFactorsForCaution: z.number().int().min(2).max(5),
  minConfirmationsForExitAlert: z.number().int().min(2).max(6)
});
var DEFAULT_EXIT_POLICY = {
  onWatch: "HOLD",
  onCaution: "TIGHTEN_STOP",
  onExitAlert: "FULL_PAPER_EXIT",
  autoCloseRealPositions: false,
  minFactorsForCaution: 2,
  minConfirmationsForExitAlert: 3
};
var terminalSettingsSchema = z.object({
  scanner: scannerFiltersSchema,
  weights: confluenceWeightsSchema,
  risk: riskConfigSchema,
  enabledEntryStyles: z.array(entryStyleSchema).min(1).max(4),
  signalExpiryMinutes: z.number().int().min(5).max(1440),
  staleLockMs: z.number().int().min(5e3).max(18e4),
  exitPolicy: exitPolicySchema.optional(),
  swingLookbackBars: z.number().int().min(2).max(8).optional()
});
var openTradeInputSchema = z.object({
  id: z.string().min(1).max(128),
  symbol: futuresSymbolSchema,
  side: z.enum(["LONG", "SHORT"]),
  entryPrice: z.number().positive(),
  stopLoss: z.number().positive(),
  tp1: z.number().positive(),
  tp2: z.number().positive(),
  tp3: z.number().positive(),
  quantity: z.number().positive(),
  remainingFraction: z.number().min(0).max(1),
  realizedPnlUsd: z.number(),
  createdAt: z.string(),
  timeframe: futuresTimeframeSchema,
  setupType: entryStyleSchema
});
var tradeHealthRequestSchema = z.object({
  trades: z.array(openTradeInputSchema).max(20),
  verifiedClosedTradesCount: z.number().int().min(0).max(1e5).optional()
});
var DEFAULT_TERMINAL_SETTINGS = {
  scanner: {
    minVolume24hUsd: 25e6,
    minLiquidityDepthUsd: 5e4,
    maxSpreadBps: 12,
    minVolatilityPct: 0.4,
    excludedSymbols: [],
    onlyPerpetualTrading: true
  },
  weights: {
    htfStructure: 15,
    supportResistance: 10,
    liquiditySweep: 15,
    breakoutFakeout: 10,
    smcConfluence: 10,
    fundingOi: 10,
    volumeTakerFlow: 10,
    entryConfirmation: 10,
    btcEthAlignment: 5,
    orderBookImbalance: 5
  },
  risk: {
    virtualStartingBalance: 1e4,
    riskPerTradePct: 1,
    maxLeverage: 10,
    takerFeeBps: 5,
    slippageBps: 2,
    minRiskReward: 1.5,
    maxDailyLossPct: 4,
    maxConcurrentTrades: 3,
    cooldownLossesThreshold: 3,
    cooldownMinutes: 60,
    eventRiskPause: false,
    maxSpreadBpsForEntry: 8,
    blockExtremeVolatility: true,
    blockChoppyMarket: true,
    maxFundingAbsPct: 0.12
  },
  enabledEntryStyles: [
    "BREAKOUT_RETEST",
    "LIQUIDITY_SWEEP_REVERSAL",
    "TREND_CONTINUATION",
    "SR_REJECTION"
  ],
  signalExpiryMinutes: 120,
  staleLockMs: 3e4,
  exitPolicy: DEFAULT_EXIT_POLICY,
  swingLookbackBars: 3
};

// src/server/binanceIngestion.ts
import WebSocket from "ws";
var FAPI_BASE = "https://fapi.binance.com";
var FSTREAM_WS = "wss://fstream.binance.com";
var BinanceFuturesIngestion = class {
  constructor() {
    this.symbolsMeta = /* @__PURE__ */ new Map();
    this.lastMetaSyncAt = 0;
    this.tickers24h = /* @__PURE__ */ new Map();
    this.premiumMap = /* @__PURE__ */ new Map();
    this.lastBatchScanAt = 0;
    this.activeSymbol = "BTCUSDT";
    this.marketWs = null;
    this.liqWs = null;
    this.reconnectTimer = null;
    this.liqReconnectTimer = null;
    this.heartbeatTimer = null;
    this.restStatus = "DISCONNECTED";
    this.wsStatus = "DISCONNECTED";
    this.liqWsStatus = "DISCONNECTED";
    this.reconnectAttempts = 0;
    this.lastRestSuccessAt = null;
    this.lastWsMessageAt = null;
    this.lastExchangeEventTime = null;
    this.clockSkewMs = null;
    this.rateLimitUsedWeight1m = null;
    this.driftWarning = null;
    this.latestBook = /* @__PURE__ */ new Map();
    this.prevBook = /* @__PURE__ */ new Map();
    this.latestMark = /* @__PURE__ */ new Map();
    this.latestCandles = /* @__PURE__ */ new Map();
    // key: SYMBOL:tf
    this.recentTrades = /* @__PURE__ */ new Map();
    this.seenTradeIds = /* @__PURE__ */ new Set();
    this.liquidations = [];
    this.seenLiqIds = /* @__PURE__ */ new Set();
    this.events = [];
    this.errors = [];
  }
  recordEvent(level, category, message) {
    this.events.unshift({
      id: `dq-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: Date.now(),
      level,
      category,
      message
    });
    if (this.events.length > 80) this.events.length = 80;
  }
  recordError(endpoint, message) {
    this.errors.unshift({
      id: `err-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: Date.now(),
      endpoint,
      message
    });
    if (this.errors.length > 40) this.errors.length = 40;
    this.recordEvent("ERROR", "REST", `${endpoint}: ${message}`);
  }
  setOnLiveTick(cb) {
    this.onLiveTick = cb;
  }
  async fapiGet(path2, timeoutMs = 8e3) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${FAPI_BASE}${path2}`, {
        signal: controller.signal,
        headers: { "User-Agent": "NEXUS-Futures-Terminal/2.0" }
      });
      const weightHeader = res.headers.get("x-mbx-used-weight-1m");
      if (weightHeader) {
        const w = Number(weightHeader);
        if (Number.isFinite(w)) this.rateLimitUsedWeight1m = w;
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = await res.json();
      this.restStatus = "CONNECTED";
      this.lastRestSuccessAt = Date.now();
      return data;
    } catch (err) {
      this.restStatus = "ERROR";
      const msg = err instanceof Error ? err.message : "Network error";
      this.recordError(path2.split("?")[0], msg);
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
  async ensureExchangeInfo(force = false) {
    if (!force && this.symbolsMeta.size > 0 && Date.now() - this.lastMetaSyncAt < 15 * 60 * 1e3) {
      return this.symbolsMeta;
    }
    const raw = await this.fapiGet("/fapi/v1/exchangeInfo");
    if (raw.serverTime) {
      this.clockSkewMs = Date.now() - raw.serverTime;
    }
    const next = /* @__PURE__ */ new Map();
    for (const s of raw.symbols ?? []) {
      if (s.quoteAsset !== "USDT" || s.contractType !== "PERPETUAL") continue;
      const priceFilter = s.filters.find((f) => f.filterType === "PRICE_FILTER");
      const lotFilter = s.filters.find((f) => f.filterType === "LOT_SIZE");
      const minNotionalFilter = s.filters.find((f) => f.filterType === "MIN_NOTIONAL");
      next.set(s.symbol, {
        symbol: s.symbol,
        baseAsset: s.baseAsset,
        quoteAsset: s.quoteAsset,
        status: s.status,
        contractType: s.contractType,
        pricePrecision: s.pricePrecision,
        quantityPrecision: s.quantityPrecision,
        tickSize: Number(priceFilter?.tickSize ?? 0.01),
        stepSize: Number(lotFilter?.stepSize ?? 1e-3),
        minQty: Number(lotFilter?.minQty ?? 1e-3),
        minNotional: Number(minNotionalFilter?.notional ?? 5)
      });
    }
    this.symbolsMeta = next;
    this.lastMetaSyncAt = Date.now();
    this.recordEvent("INFO", "META", `Synced ${next.size} USDT-M PERPETUAL contracts from exchangeInfo.`);
    return next;
  }
  getSymbolMeta(symbol) {
    return this.symbolsMeta.get(symbol) ?? null;
  }
  getAllSymbolsMeta() {
    return [...this.symbolsMeta.values()];
  }
  async refreshBatchMarketData(force = false) {
    if (!force && this.tickers24h.size > 0 && Date.now() - this.lastBatchScanAt < 8e3) {
      return { tickers: this.tickers24h, premiums: this.premiumMap };
    }
    const [rawTickers, rawPrem] = await Promise.all([
      this.fapiGet("/fapi/v1/ticker/24hr"),
      this.fapiGet("/fapi/v1/premiumIndex")
    ]);
    const tMap = /* @__PURE__ */ new Map();
    for (const t of rawTickers) {
      if (this.symbolsMeta.size === 0 || this.symbolsMeta.has(t.symbol)) {
        tMap.set(t.symbol, t);
      }
    }
    const pMap = /* @__PURE__ */ new Map();
    for (const p of rawPrem) {
      if (this.symbolsMeta.size === 0 || this.symbolsMeta.has(p.symbol)) {
        pMap.set(p.symbol, p);
        const mp = Number(p.markPrice);
        if (Number.isFinite(mp) && mp > 0) {
          this.latestMark.set(p.symbol, {
            markPrice: mp,
            indexPrice: Number(p.indexPrice),
            fundingRate: Number(p.lastFundingRate),
            nextFundingTime: p.nextFundingTime,
            ts: p.time || Date.now()
          });
        }
      }
    }
    this.tickers24h = tMap;
    this.premiumMap = pMap;
    this.lastBatchScanAt = Date.now();
    return { tickers: tMap, premiums: pMap };
  }
  async fetchKlines(symbol, timeframe, limit = 200) {
    const raw = await this.fapiGet(
      `/fapi/v1/klines?symbol=${symbol}&interval=${timeframe}&limit=${limit}`
    );
    const now = Date.now();
    const candles = raw.map((k) => {
      const closeTime = Number(k[6]);
      return {
        openTime: Number(k[0]),
        closeTime,
        open: Number(k[1]),
        high: Number(k[2]),
        low: Number(k[3]),
        close: Number(k[4]),
        volume: Number(k[5]),
        quoteVolume: Number(k[7]),
        trades: Number(k[8]),
        takerBuyBaseVolume: Number(k[9]),
        takerBuyQuoteVolume: Number(k[10]),
        isClosed: closeTime <= now
      };
    });
    this.latestCandles.set(`${symbol}:${timeframe}`, candles);
    return candles;
  }
  async fetchOrderBook(symbol, limit = 20) {
    const raw = await this.fapiGet(`/fapi/v1/depth?symbol=${symbol}&limit=${limit}`);
    const prev = this.latestBook.get(symbol);
    if (prev) this.prevBook.set(symbol, prev);
    const parsed = this.buildOrderBook(symbol, raw.bids, raw.asks, raw.lastUpdateId, raw.E ?? raw.T ?? Date.now());
    this.latestBook.set(symbol, parsed);
    return parsed;
  }
  getPreviousOrderBook(symbol) {
    return this.prevBook.get(symbol) ?? null;
  }
  buildOrderBook(symbol, rawBids, rawAsks, lastUpdateId, exchangeEventTime) {
    const bids = (rawBids ?? []).map(([p, q]) => ({ price: Number(p), quantity: Number(q) }));
    const asks = (rawAsks ?? []).map(([p, q]) => ({ price: Number(p), quantity: Number(q) }));
    const bestBid = bids[0]?.price ?? null;
    const bestAsk = asks[0]?.price ?? null;
    const spreadAbs = bestBid !== null && bestAsk !== null ? bestAsk - bestBid : null;
    const mid = bestBid !== null && bestAsk !== null ? (bestBid + bestAsk) / 2 : null;
    const spreadBps = spreadAbs !== null && mid && mid > 0 ? spreadAbs / mid * 1e4 : null;
    let bidDepthUsd = 0;
    let askDepthUsd = 0;
    let largestBidWall = null;
    let largestAskWall = null;
    for (const l of bids) {
      const n = l.price * l.quantity;
      bidDepthUsd += n;
      if (!largestBidWall || n > largestBidWall.notionalUsd) {
        largestBidWall = { price: l.price, notionalUsd: n };
      }
    }
    for (const l of asks) {
      const n = l.price * l.quantity;
      askDepthUsd += n;
      if (!largestAskWall || n > largestAskWall.notionalUsd) {
        largestAskWall = { price: l.price, notionalUsd: n };
      }
    }
    const total = bidDepthUsd + askDepthUsd;
    const imbalance = total > 0 ? (bidDepthUsd - askDepthUsd) / total : null;
    return {
      symbol,
      bids,
      asks,
      bestBid,
      bestAsk,
      spreadAbs,
      spreadBps,
      bidDepthUsd,
      askDepthUsd,
      imbalance,
      largestBidWall,
      largestAskWall,
      lastUpdateId,
      exchangeEventTime,
      serverReceivedTime: Date.now()
    };
  }
  getCachedOrderBook(symbol) {
    return this.latestBook.get(symbol) ?? null;
  }
  async fetchAggTrades(symbol, limit = 120) {
    const raw = await this.fapiGet(`/fapi/v1/aggTrades?symbol=${symbol}&limit=${limit}`);
    const trades = raw.map((t) => {
      const price = Number(t.p);
      const quantity = Number(t.q);
      return {
        id: t.a,
        price,
        quantity,
        quoteQty: price * quantity,
        timestamp: t.T,
        isBuyerMaker: Boolean(t.m)
      };
    });
    this.recentTrades.set(symbol, trades);
    return trades;
  }
  getCachedTrades(symbol) {
    return this.recentTrades.get(symbol) ?? [];
  }
  async fetchDerivativesMetrics(symbol, priceChangePct1h, lastPrice) {
    const serverReceivedTime = Date.now();
    try {
      const [prem, oiRes, oiHist, fundHist] = await Promise.all([
        this.fapiGet(`/fapi/v1/premiumIndex?symbol=${symbol}`),
        this.fapiGet(`/fapi/v1/openInterest?symbol=${symbol}`),
        this.fapiGet(
          `/futures/data/openInterestHist?symbol=${symbol}&period=15m&limit=17`
        ).catch(() => []),
        this.fapiGet(
          `/fapi/v1/fundingRate?symbol=${symbol}&limit=12`
        ).catch(() => [])
      ]);
      const markPrice = Number(prem.markPrice);
      const indexPrice = Number(prem.indexPrice);
      const fundingRate = Number(prem.lastFundingRate);
      const openInterest = Number(oiRes.openInterest);
      const openInterestUsd = Number.isFinite(markPrice * openInterest) ? markPrice * openInterest : null;
      const effectiveLast = lastPrice ?? markPrice;
      const markLastBasisPct = effectiveLast > 0 ? (markPrice - effectiveLast) / effectiveLast * 100 : null;
      let oiChangePct15m = null;
      let oiChangePct1h = null;
      let oiChangePct4h = null;
      if (Array.isArray(oiHist) && oiHist.length >= 2) {
        const latest = Number(oiHist[oiHist.length - 1].sumOpenInterest);
        const prev1 = Number(oiHist[oiHist.length - 2].sumOpenInterest);
        if (prev1 > 0) oiChangePct15m = (latest - prev1) / prev1 * 100;
        if (oiHist.length >= 5) {
          const prev4 = Number(oiHist[oiHist.length - 5].sumOpenInterest);
          if (prev4 > 0) oiChangePct1h = (latest - prev4) / prev4 * 100;
        }
        if (oiHist.length >= 17) {
          const prev16 = Number(oiHist[0].sumOpenInterest);
          if (prev16 > 0) oiChangePct4h = (latest - prev16) / prev16 * 100;
        }
      }
      const fundingRateExtreme = fundingRate >= 4e-4 ? "LONG_CROWDED" : fundingRate <= -3e-4 ? "SHORT_CROWDED" : "NORMAL";
      let priceOiDivergence = "NONE";
      if (oiChangePct1h !== null) {
        if (priceChangePct1h > 0.3 && oiChangePct1h > 0.6) priceOiDivergence = "BULLISH_ACCUMULATION";
        else if (priceChangePct1h < -0.3 && oiChangePct1h > 0.6) priceOiDivergence = "BEARISH_DISTRIBUTION";
        else if (priceChangePct1h > 0.3 && oiChangePct1h < -0.6) priceOiDivergence = "SHORT_COVERING";
        else if (priceChangePct1h < -0.3 && oiChangePct1h < -0.6) priceOiDivergence = "LONG_UNWIND";
      }
      let fundingOiDivergence = "Funding and OI are balanced.";
      if (fundingRate > 3e-4 && oiChangePct1h !== null && oiChangePct1h > 0.8) {
        fundingOiDivergence = "Elevated positive funding with rising OI flags crowded long buildup.";
      } else if (fundingRate < -25e-5 && oiChangePct1h !== null && oiChangePct1h > 0.8) {
        fundingOiDivergence = "Negative funding with rising OI flags crowded short buildup.";
      } else if (oiChangePct1h !== null && oiChangePct1h < -1) {
        fundingOiDivergence = "Contracting OI signals position unwinding or forced liquidation cleanup.";
      }
      const wsMark = this.latestMark.get(symbol);
      if (wsMark && Date.now() - wsMark.ts < 1e4 && markPrice > 0) {
        const driftPct = Math.abs(wsMark.markPrice - markPrice) / markPrice * 100;
        if (driftPct > 0.25) {
          this.driftWarning = `${symbol} WS/REST mark price drift ${driftPct.toFixed(3)}%`;
          this.recordEvent("WARN", "PARITY", this.driftWarning);
        } else {
          this.driftWarning = null;
        }
      }
      return {
        symbol,
        available: true,
        markPrice,
        indexPrice,
        lastPrice: effectiveLast,
        markLastBasisPct,
        fundingRate,
        fundingRateExtreme,
        nextFundingTime: prem.nextFundingTime,
        fundingHistory: (fundHist ?? []).map((f) => ({ time: f.fundingTime, rate: Number(f.fundingRate) })),
        openInterest,
        openInterestUsd,
        oiChangePct15m,
        oiChangePct1h,
        oiChangePct4h,
        priceOiDivergence,
        fundingOiDivergence,
        exchangeEventTime: prem.time ?? oiRes.time ?? serverReceivedTime,
        serverReceivedTime
      };
    } catch (err) {
      return {
        symbol,
        available: false,
        unavailableReason: `Binance Futures derivatives fetch failed (${err instanceof Error ? err.message : "error"}).`,
        markPrice: null,
        indexPrice: null,
        lastPrice,
        markLastBasisPct: null,
        fundingRate: null,
        fundingRateExtreme: "UNAVAILABLE",
        nextFundingTime: null,
        fundingHistory: [],
        openInterest: null,
        openInterestUsd: null,
        oiChangePct15m: null,
        oiChangePct1h: null,
        oiChangePct4h: null,
        priceOiDivergence: "NONE",
        fundingOiDivergence: "DATA UNAVAILABLE",
        exchangeEventTime: null,
        serverReceivedTime
      };
    }
  }
  getLiquidationsForSymbol(symbol) {
    return this.liquidations.filter((l) => l.symbol === symbol).slice(0, 30);
  }
  subscribeActiveSymbol(symbol) {
    const clean = symbol.toUpperCase();
    if (this.activeSymbol === clean && this.marketWs && this.marketWs.readyState === WebSocket.OPEN) {
      return;
    }
    this.activeSymbol = clean;
    this.reconnectMarketWs(true);
  }
  start() {
    this.reconnectMarketWs(true);
    this.startLiquidationWs();
    if (!this.heartbeatTimer) {
      this.heartbeatTimer = setInterval(() => {
        if (this.marketWs && this.marketWs.readyState === WebSocket.OPEN) {
          this.marketWs.ping();
        }
        if (this.liqWs && this.liqWs.readyState === WebSocket.OPEN) {
          this.liqWs.ping();
        }
      }, 2e4);
    }
  }
  reconnectMarketWs(immediate = false) {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.marketWs) {
      this.marketWs.removeAllListeners();
      this.marketWs.terminate();
      this.marketWs = null;
    }
    const connect = () => {
      const s = this.activeSymbol.toLowerCase();
      const streams = [
        `${s}@kline_5m`,
        `${s}@kline_15m`,
        `${s}@kline_1h`,
        `${s}@kline_4h`,
        `${s}@markPrice@1s`,
        `${s}@depth20@100ms`,
        `${s}@aggTrade`
      ].join("/");
      this.wsStatus = this.reconnectAttempts === 0 ? "CONNECTING" : "RECONNECTING";
      const ws = new WebSocket(`${FSTREAM_WS}/stream?streams=${streams}`);
      this.marketWs = ws;
      ws.on("open", () => {
        this.wsStatus = "CONNECTED";
        this.reconnectAttempts = 0;
        this.recordEvent("INFO", "WS", `Connected combined Binance USD-M Futures stream for ${this.activeSymbol}.`);
      });
      ws.on("message", (raw) => {
        const receivedAt = Date.now();
        this.lastWsMessageAt = receivedAt;
        try {
          const envelope = JSON.parse(raw.toString());
          const d = envelope.data;
          if (!d || !envelope.stream) return;
          const eventTime = typeof d.E === "number" ? d.E : receivedAt;
          if (eventTime > 16e11) {
            this.lastExchangeEventTime = eventTime;
            this.clockSkewMs = receivedAt - eventTime;
          }
          if (envelope.stream.includes("@markPrice")) {
            const sym = String(d.s ?? this.activeSymbol);
            this.latestMark.set(sym, {
              markPrice: Number(d.p),
              indexPrice: Number(d.i),
              fundingRate: Number(d.r),
              nextFundingTime: Number(d.T),
              ts: eventTime
            });
          } else if (envelope.stream.includes("@depth20")) {
            const sym = String(d.s ?? this.activeSymbol);
            const bids = d.b;
            const asks = d.a;
            const u = Number(d.u ?? 0);
            if (Array.isArray(bids) && Array.isArray(asks)) {
              const prev = this.latestBook.get(sym);
              if (!prev || u >= prev.lastUpdateId) {
                const lastPrev = this.prevBook.get(sym);
                if (prev && (!lastPrev || receivedAt - lastPrev.serverReceivedTime >= 5e3)) {
                  this.prevBook.set(sym, prev);
                }
                this.latestBook.set(sym, this.buildOrderBook(sym, bids, asks, u, eventTime));
              }
            }
          } else if (envelope.stream.includes("@aggTrade")) {
            const sym = String(d.s ?? this.activeSymbol);
            const id = Number(d.a);
            const dedupKey = `${sym}:${id}`;
            if (!this.seenTradeIds.has(dedupKey)) {
              this.seenTradeIds.add(dedupKey);
              if (this.seenTradeIds.size > 2e3) {
                const first = this.seenTradeIds.values().next().value;
                if (first) this.seenTradeIds.delete(first);
              }
              const price = Number(d.p);
              const quantity = Number(d.q);
              const list = this.recentTrades.get(sym) ?? [];
              list.push({
                id,
                price,
                quantity,
                quoteQty: price * quantity,
                timestamp: Number(d.T ?? eventTime),
                isBuyerMaker: Boolean(d.m)
              });
              if (list.length > 180) list.shift();
              this.recentTrades.set(sym, list);
            }
          } else if (envelope.stream.includes("@kline_")) {
            const k = d.k;
            if (!k) return;
            const sym = String(k.s ?? this.activeSymbol);
            const tf = String(k.i);
            const key = `${sym}:${tf}`;
            const existing = this.latestCandles.get(key);
            if (existing && existing.length > 0) {
              const candle = {
                openTime: Number(k.t),
                closeTime: Number(k.T),
                open: Number(k.o),
                high: Number(k.h),
                low: Number(k.l),
                close: Number(k.c),
                volume: Number(k.v),
                quoteVolume: Number(k.q),
                trades: Number(k.n),
                takerBuyBaseVolume: Number(k.V),
                takerBuyQuoteVolume: Number(k.Q),
                isClosed: Boolean(k.x)
              };
              const lastIdx = existing.length - 1;
              if (existing[lastIdx].openTime === candle.openTime) {
                existing[lastIdx] = candle;
              } else if (candle.openTime > existing[lastIdx].openTime) {
                existing.push(candle);
                if (existing.length > 260) existing.shift();
              }
              if (candle.isClosed && this.onLiveTick) this.onLiveTick(sym);
            }
          }
        } catch {
        }
      });
      ws.on("error", (err) => {
        this.wsStatus = "ERROR";
        this.recordEvent("ERROR", "WS", `Futures stream error: ${err.message}`);
      });
      ws.on("close", () => {
        this.wsStatus = "DISCONNECTED";
        this.marketWs = null;
        this.reconnectAttempts += 1;
        const delayMs = Math.min(3e4, 1e3 * 2 ** Math.min(this.reconnectAttempts, 5));
        this.recordEvent("WARN", "WS", `Stream disconnected. Reconnecting in ${Math.round(delayMs / 1e3)}s (attempt ${this.reconnectAttempts}).`);
        this.reconnectTimer = setTimeout(() => this.reconnectMarketWs(true), delayMs);
      });
    };
    if (immediate) connect();
    else this.reconnectTimer = setTimeout(connect, 1e3);
  }
  startLiquidationWs() {
    if (this.liqWs) return;
    this.liqWsStatus = "CONNECTING";
    try {
      const ws = new WebSocket(`${FSTREAM_WS}/ws/!forceOrder@arr`);
      this.liqWs = ws;
      ws.on("open", () => {
        this.liqWsStatus = "CONNECTED";
        this.recordEvent("INFO", "LIQ_WS", "Connected to !forceOrder@arr live liquidation feed.");
      });
      ws.on("message", (raw) => {
        const now = Date.now();
        try {
          const msg = JSON.parse(raw.toString());
          const o = msg.o;
          if (!o?.s || !o.S || !o.q) return;
          const price = Number(o.ap || o.p);
          const qty = Number(o.q);
          const ts = Number(o.T ?? msg.E ?? now);
          const id = `${o.s}-${ts}-${price}-${qty}`;
          if (this.seenLiqIds.has(id)) return;
          this.seenLiqIds.add(id);
          if (this.seenLiqIds.size > 1e3) {
            const first = this.seenLiqIds.values().next().value;
            if (first) this.seenLiqIds.delete(first);
          }
          if (price > 0 && qty > 0) {
            this.liquidations.unshift({
              id,
              symbol: o.s.toUpperCase(),
              side: o.S === "SELL" ? "LONG_LIQ" : "SHORT_LIQ",
              price,
              quantity: qty,
              notionalUsd: price * qty,
              exchangeEventTime: ts,
              serverReceivedTime: now
            });
            if (this.liquidations.length > 200) this.liquidations.length = 200;
          }
        } catch {
        }
      });
      ws.on("error", () => {
        this.liqWsStatus = "ERROR";
      });
      ws.on("close", () => {
        this.liqWsStatus = "DISCONNECTED";
        this.liqWs = null;
        if (this.liqReconnectTimer) clearTimeout(this.liqReconnectTimer);
        this.liqReconnectTimer = setTimeout(() => this.startLiquidationWs(), 2e4);
      });
    } catch {
      this.liqWsStatus = "ERROR";
    }
  }
  getDataHealth(staleLockMs = 3e4, eligibleSymbolsCount = 0) {
    const now = Date.now();
    const lastActiveData = Math.max(this.lastWsMessageAt ?? 0, this.lastRestSuccessAt ?? 0);
    const freshnessMs = lastActiveData > 0 ? Math.max(0, now - lastActiveData) : null;
    let staleDataLocked = false;
    let staleLockReason = null;
    if (this.restStatus === "ERROR" && this.wsStatus !== "CONNECTED") {
      staleDataLocked = true;
      staleLockReason = "Both REST and WebSocket exchange connections are down.";
    } else if (freshnessMs !== null && freshnessMs > staleLockMs) {
      staleDataLocked = true;
      staleLockReason = `Market data age (${(freshnessMs / 1e3).toFixed(1)}s) exceeded stale lock threshold (${(staleLockMs / 1e3).toFixed(0)}s).`;
    }
    return {
      exchange: "Binance USD-M Futures",
      restStatus: this.restStatus,
      wsStatus: this.wsStatus,
      liquidationWsStatus: this.liqWsStatus,
      reconnectAttempts: this.reconnectAttempts,
      lastRestSuccessAt: this.lastRestSuccessAt,
      lastWsMessageAt: this.lastWsMessageAt,
      lastExchangeEventTime: this.lastExchangeEventTime,
      clockSkewMs: this.clockSkewMs,
      freshnessMs,
      staleDataLocked,
      staleLockReason,
      rateLimitUsedWeight1m: this.rateLimitUsedWeight1m,
      activeSymbolsTracked: this.symbolsMeta.size,
      eligibleSymbolsCount,
      driftWarning: this.driftWarning,
      recentEvents: this.events.slice(0, 30),
      serverErrors: this.errors.slice(0, 20)
    };
  }
};

// src/analysis/indicators.ts
function ema(values, period) {
  const out = new Array(values.length).fill(null);
  if (values.length < period || period <= 0) return out;
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let curr = sum / period;
  out[period - 1] = curr;
  for (let i = period; i < values.length; i++) {
    curr = values[i] * k + curr * (1 - k);
    out[i] = curr;
  }
  return out;
}
function rsi(closes, period = 14) {
  const out = new Array(closes.length).fill(null);
  if (closes.length <= period) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gain += diff;
    else loss -= diff;
  }
  gain /= period;
  loss /= period;
  out[period] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    gain = (gain * (period - 1) + Math.max(diff, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-diff, 0)) / period;
    out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  }
  return out;
}
function macd(closes, fast = 12, slow = 26, signal = 9) {
  const ef = ema(closes, fast);
  const es = ema(closes, slow);
  const line = closes.map(
    (_, i) => ef[i] !== null && es[i] !== null ? ef[i] - es[i] : null
  );
  const valid = [];
  const idx = [];
  line.forEach((v, i) => {
    if (v !== null) {
      valid.push(v);
      idx.push(i);
    }
  });
  const sigRaw = ema(valid, signal);
  const sig = new Array(closes.length).fill(null);
  const hist = new Array(closes.length).fill(null);
  sigRaw.forEach((s, j) => {
    const i = idx[j];
    sig[i] = s;
    if (s !== null && line[i] !== null) hist[i] = line[i] - s;
  });
  return { line, signal: sig, histogram: hist };
}
function atr(candles, period = 14) {
  const out = new Array(candles.length).fill(null);
  if (candles.length <= period) return out;
  const tr = [candles[0].high - candles[0].low];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const pc = candles[i - 1].close;
    tr.push(Math.max(c.high - c.low, Math.abs(c.high - pc), Math.abs(c.low - pc)));
  }
  let val = tr.slice(1, period + 1).reduce((a, b) => a + b, 0) / period;
  out[period] = val;
  for (let i = period + 1; i < candles.length; i++) {
    val = (val * (period - 1) + tr[i]) / period;
    out[i] = val;
  }
  return out;
}
function adx(candles, period = 14) {
  if (candles.length < period * 2 + 2) return null;
  const plus = [];
  const minus = [];
  const trs = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const p = candles[i - 1];
    const up = c.high - p.high;
    const dn = p.low - c.low;
    plus.push(up > dn && up > 0 ? up : 0);
    minus.push(dn > up && dn > 0 ? dn : 0);
    trs.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close)));
  }
  let sTR = trs.slice(0, period).reduce((a, b) => a + b, 0);
  let sP = plus.slice(0, period).reduce((a, b) => a + b, 0);
  let sM = minus.slice(0, period).reduce((a, b) => a + b, 0);
  const dx = [];
  for (let i = period; i < trs.length; i++) {
    sTR = sTR - sTR / period + trs[i];
    sP = sP - sP / period + plus[i];
    sM = sM - sM / period + minus[i];
    const pdi = sTR > 0 ? 100 * sP / sTR : 0;
    const mdi = sTR > 0 ? 100 * sM / sTR : 0;
    const den = pdi + mdi;
    dx.push(den > 0 ? 100 * Math.abs(pdi - mdi) / den : 0);
  }
  if (dx.length < period) return null;
  let val = dx.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < dx.length; i++) val = (val * (period - 1) + dx[i]) / period;
  return Number.isFinite(val) ? val : null;
}
function classifyVolatility(atrPct, atrRatio) {
  if (atrPct !== null && atrPct >= 3.5) return "EXTREME";
  if (atrRatio !== null && atrRatio >= 1.45) return "HIGH_EXPANSION";
  if (atrRatio !== null && atrRatio <= 0.72) return "LOW_COMPRESSION";
  return "NORMAL";
}
function pearsonCorrelation(a, b) {
  const n = Math.min(a.length, b.length);
  if (n < 12) return null;
  const x = a.slice(-n);
  const y = b.slice(-n);
  const rx = [];
  const ry = [];
  for (let i = 1; i < n; i++) {
    if (x[i - 1] > 0 && y[i - 1] > 0) {
      rx.push((x[i] - x[i - 1]) / x[i - 1]);
      ry.push((y[i] - y[i - 1]) / y[i - 1]);
    }
  }
  if (rx.length < 10) return null;
  const meanX = rx.reduce((s, v) => s + v, 0) / rx.length;
  const meanY = ry.reduce((s, v) => s + v, 0) / ry.length;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < rx.length; i++) {
    const dx = rx[i] - meanX;
    const dy = ry[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  const den = Math.sqrt(denX * denY);
  return den > 0 ? Math.max(-1, Math.min(1, num / den)) : null;
}

// src/analysis/mtfStructure.ts
function analyzeTimeframe(candles, timeframe, leftBars = 3, rightBars = 3) {
  const closed = candles.filter((c) => c.isClosed);
  if (closed.length < 25) return null;
  const closes = closed.map((c) => c.close);
  const last = closed[closed.length - 1];
  const lastPrice = last.close;
  const ema20Arr = ema(closes, 20);
  const ema50Arr = ema(closes, 50);
  const ema200Arr = ema(closes, 200);
  const rsiArr = rsi(closes, 14);
  const macdRes = macd(closes, 12, 26, 9);
  const atrArr = atr(closed, 14);
  const adxVal = adx(closed, 14);
  const i = closed.length - 1;
  const ema20 = ema20Arr[i];
  const ema50 = ema50Arr[i];
  const ema200 = ema200Arr[i];
  const rsi14 = rsiArr[i];
  const atr14 = atrArr[i];
  const atrPct = atr14 !== null && lastPrice > 0 ? atr14 / lastPrice * 100 : null;
  const validAtrs = atrArr.slice(-50).filter((v) => v !== null);
  const avgAtr = validAtrs.length >= 10 ? validAtrs.reduce((a, b) => a + b, 0) / validAtrs.length : null;
  const atrRatio = atr14 !== null && avgAtr && avgAtr > 0 ? atr14 / avgAtr : null;
  const volWin = closed.slice(Math.max(0, i - 20), i).map((c) => c.volume);
  const avgVol = volWin.length >= 5 ? volWin.reduce((a, b) => a + b, 0) / volWin.length : null;
  const relativeVolume = avgVol && avgVol > 0 ? last.volume / avgVol : null;
  const macdHistogram = macdRes.histogram[i];
  const macdHistogramPrev = i > 0 ? macdRes.histogram[i - 1] : null;
  const macdHistogramDelta = macdHistogram !== null && macdHistogramPrev !== null ? macdHistogram - macdHistogramPrev : null;
  const pivots = [];
  let prevH = null;
  let prevL = null;
  const eqTol = 18e-4;
  for (let p = leftBars; p <= closed.length - 1 - rightBars; p++) {
    const c = closed[p];
    let isH = true;
    let isL = true;
    for (let j = p - leftBars; j <= p + rightBars; j++) {
      if (j === p) continue;
      if (closed[j].high >= c.high) isH = false;
      if (closed[j].low <= c.low) isL = false;
      if (!isH && !isL) break;
    }
    if (isH) {
      let label = "START";
      if (prevH !== null) {
        const diff = (c.high - prevH) / Math.max(prevH, 1e-9);
        label = Math.abs(diff) <= eqTol ? "EQH" : diff > 0 ? "HH" : "LH";
      }
      prevH = c.high;
      pivots.push({
        index: p,
        time: c.closeTime,
        price: c.high,
        type: "HIGH",
        label,
        confirmed: true,
        confirmedAtIndex: p + rightBars
      });
    }
    if (isL) {
      let label = "START";
      if (prevL !== null) {
        const diff = (c.low - prevL) / Math.max(prevL, 1e-9);
        label = Math.abs(diff) <= eqTol ? "EQL" : diff > 0 ? "HL" : "LL";
      }
      prevL = c.low;
      pivots.push({
        index: p,
        time: c.closeTime,
        price: c.low,
        type: "LOW",
        label,
        confirmed: true,
        confirmedAtIndex: p + rightBars
      });
    }
  }
  const structureEvents = [];
  const byConfirm = /* @__PURE__ */ new Map();
  for (const pv of pivots) {
    if (pv.confirmedAtIndex !== void 0) {
      const arr = byConfirm.get(pv.confirmedAtIndex) ?? [];
      arr.push(pv);
      byConfirm.set(pv.confirmedAtIndex, arr);
    }
  }
  let trend = "RANGING";
  let refH = null;
  let refL = null;
  for (let idx = 1; idx < closed.length; idx++) {
    const nc = byConfirm.get(idx);
    if (nc) {
      for (const pv of nc) {
        if (pv.type === "HIGH") refH = pv;
        else refL = pv;
      }
    }
    if (!refH || !refL) continue;
    const c = closed[idx];
    const prev = closed[idx - 1];
    if (c.close > refH.price && prev.close <= refH.price) {
      const isChoch = trend === "BEARISH";
      structureEvents.push({
        id: `${timeframe}-${isChoch ? "choch" : "bos"}-b-${idx}`,
        type: isChoch ? "CHOCH_BULL" : "BOS_BULL",
        price: refH.price,
        time: c.closeTime,
        barIndex: idx,
        description: `${timeframe.toUpperCase()} ${isChoch ? "Bullish CHoCH" : "Bullish BOS"} above ${refH.price.toFixed(4)}`
      });
      trend = "BULLISH";
    } else if (c.close < refL.price && prev.close >= refL.price) {
      const isChoch = trend === "BULLISH";
      structureEvents.push({
        id: `${timeframe}-${isChoch ? "choch" : "bos"}-s-${idx}`,
        type: isChoch ? "CHOCH_BEAR" : "BOS_BEAR",
        price: refL.price,
        time: c.closeTime,
        barIndex: idx,
        description: `${timeframe.toUpperCase()} ${isChoch ? "Bearish CHoCH" : "Bearish BOS"} below ${refL.price.toFixed(4)}`
      });
      trend = "BEARISH";
    }
  }
  const lastH = [...pivots].reverse().find((p) => p.type === "HIGH");
  const lastL = [...pivots].reverse().find((p) => p.type === "LOW");
  if (lastH?.label === "HH" && lastL?.label === "HL") trend = "BULLISH";
  else if (lastH?.label === "LH" && lastL?.label === "LL") trend = "BEARISH";
  else if (ema20 !== null && ema50 !== null) {
    if (lastPrice > ema20 && ema20 > ema50 && (adxVal ?? 20) >= 20) trend = "BULLISH";
    else if (lastPrice < ema20 && ema20 < ema50 && (adxVal ?? 20) >= 20) trend = "BEARISH";
    else if ((adxVal ?? 20) < 16) trend = "RANGING";
  }
  const volatilityRegime = classifyVolatility(atrPct, atrRatio);
  const lastEvt = structureEvents[structureEvents.length - 1];
  let phase = "TRANSITIONAL";
  if (volatilityRegime === "HIGH_EXPANSION") phase = "RANGE_EXPANSION";
  else if (lastEvt?.type.startsWith("CHOCH") && closed.length - lastEvt.barIndex <= 6) phase = "TREND_REVERSAL";
  else if (trend !== "RANGING" && (adxVal ?? 0) >= 22) phase = "TREND_CONTINUATION";
  else if (trend === "RANGING" || volatilityRegime === "LOW_COMPRESSION") phase = "CONSOLIDATION";
  return {
    timeframe,
    candleCount: closed.length,
    lastClosedTime: last.closeTime,
    lastPrice,
    trend,
    ema20,
    ema50,
    ema200,
    rsi14,
    atr14,
    atrPct,
    adx14: adxVal,
    relativeVolume,
    macdHistogram,
    macdHistogramDelta,
    volatilityRegime,
    phase,
    pivots: pivots.slice(-24),
    structureEvents: structureEvents.slice(-12).reverse(),
    lastClosedCandleBullish: last.close >= last.open
  };
}

// src/analysis/orderFlow.ts
function buildOrderFlowSummary(candles15m, orderBook) {
  const closed = candles15m.filter((c) => c.isClosed).slice(-32);
  const note = "Order-book walls and taker delta are observational evidence \u2014 never proof of hidden participant intent or manipulation.";
  if (closed.length < 5 && !orderBook) {
    return {
      available: false,
      unavailableReason: "DATA UNAVAILABLE: insufficient taker volume candles and L2 depth.",
      takerBuyRatio: null,
      takerBuyUsdWindow: 0,
      takerSellUsdWindow: 0,
      deltaUsdWindow: 0,
      aggressiveBias: "BALANCED",
      cvdSeries: [],
      orderBook: null,
      note
    };
  }
  let cvd = 0;
  const cvdSeries = [];
  let takerBuyUsdWindow = 0;
  let takerSellUsdWindow = 0;
  closed.forEach((c, idx) => {
    const buyQ = c.takerBuyQuoteVolume;
    const sellQ = Math.max(0, c.quoteVolume - buyQ);
    const delta = buyQ - sellQ;
    cvd += delta;
    cvdSeries.push({ time: c.closeTime, cvd, delta });
    if (idx >= closed.length - 8) {
      takerBuyUsdWindow += buyQ;
      takerSellUsdWindow += sellQ;
    }
  });
  const totalWindow = takerBuyUsdWindow + takerSellUsdWindow;
  const takerBuyRatio = totalWindow > 0 ? takerBuyUsdWindow / totalWindow : null;
  const aggressiveBias = takerBuyRatio !== null && takerBuyRatio >= 0.54 ? "AGGRESSIVE_BUY" : takerBuyRatio !== null && takerBuyRatio <= 0.46 ? "AGGRESSIVE_SELL" : "BALANCED";
  return {
    available: true,
    takerBuyRatio,
    takerBuyUsdWindow,
    takerSellUsdWindow,
    deltaUsdWindow: takerBuyUsdWindow - takerSellUsdWindow,
    aggressiveBias,
    cvdSeries: cvdSeries.slice(-24),
    orderBook,
    note
  };
}

// src/analysis/orderFlowIntel.ts
function buildOrderFlowIntelligence(params) {
  const { candles15m, orderFlow, orderBook, prevOrderBook, aggTrades } = params;
  const disclaimer = "Public L2 snapshots and taker-side trades cannot identify whales, hidden orders, spoofing, or manipulation. Signals are strictly observational.";
  const closed = candles15m.filter((c) => c.isClosed).slice(-16);
  let deltaDivergence = "NONE";
  let deltaDivergenceDetail = "Price and cumulative delta moved directionally together.";
  if (closed.length >= 8 && orderFlow.cvdSeries.length >= 8) {
    const pStart = closed[closed.length - 8].close;
    const pEnd = closed[closed.length - 1].close;
    const cStart = orderFlow.cvdSeries[orderFlow.cvdSeries.length - 8].cvd;
    const cEnd = orderFlow.cvdSeries[orderFlow.cvdSeries.length - 1].cvd;
    const pPct = pStart > 0 ? (pEnd - pStart) / pStart * 100 : 0;
    if (pPct >= 0.35 && cEnd < cStart) {
      deltaDivergence = "BEARISH_DIV";
      deltaDivergenceDetail = `Price rose +${pPct.toFixed(2)}% over last 8 bars while CVD declined (potential buy exhaustion).`;
    } else if (pPct <= -0.35 && cEnd > cStart) {
      deltaDivergence = "BULLISH_DIV";
      deltaDivergenceDetail = `Price fell ${pPct.toFixed(2)}% over last 8 bars while CVD rose (potential passive bid absorption).`;
    }
  }
  const totalVol = orderFlow.takerBuyUsdWindow + orderFlow.takerSellUsdWindow;
  const volumeImbalancePct = totalVol > 0 ? (orderFlow.takerBuyUsdWindow - orderFlow.takerSellUsdWindow) / totalVol * 100 : null;
  let absorptionCandidate = "NONE";
  let absorptionDetail = "No high-volume passive absorption candidate on recent closed candle.";
  if (closed.length >= 10) {
    const last = closed[closed.length - 1];
    const avgVol = closed.slice(0, -1).reduce((s, c) => s + c.quoteVolume, 0) / (closed.length - 1);
    const range = Math.max(last.high - last.low, 1e-9);
    const bodyRatio = Math.abs(last.close - last.open) / range;
    const takerBuyPct = last.quoteVolume > 0 ? last.takerBuyQuoteVolume / last.quoteVolume : 0.5;
    if (last.quoteVolume >= avgVol * 1.4 && bodyRatio <= 0.35) {
      if (takerBuyPct <= 0.42 && last.close >= (last.high + last.low) / 2) {
        absorptionCandidate = "BULLISH_ABSORPTION";
        absorptionDetail = `High sell-volume (${((1 - takerBuyPct) * 100).toFixed(0)}% taker sell) absorbed without breaking lower.`;
      } else if (takerBuyPct >= 0.58 && last.close <= (last.high + last.low) / 2) {
        absorptionCandidate = "BEARISH_ABSORPTION";
        absorptionDetail = `High buy-volume (${(takerBuyPct * 100).toFixed(0)}% taker buy) absorbed near highs without follow-through.`;
      }
    }
  }
  let depthChangePct = null;
  let liquidityWithdrawalDetected = false;
  if (orderBook && prevOrderBook) {
    const currDepth = orderBook.bidDepthUsd + orderBook.askDepthUsd;
    const prevDepth = prevOrderBook.bidDepthUsd + prevOrderBook.askDepthUsd;
    if (prevDepth > 0) {
      depthChangePct = (currDepth - prevDepth) / prevDepth * 100;
      liquidityWithdrawalDetected = depthChangePct <= -28;
    }
  }
  let largeTradesCount = 0;
  let largeTradesBuyUsd = 0;
  let largeTradesSellUsd = 0;
  if (aggTrades.length >= 15) {
    const avgNotional = aggTrades.reduce((s, t) => s + t.quoteQty, 0) / aggTrades.length;
    const threshold = Math.max(avgNotional * 3.5, 1e4);
    for (const t of aggTrades) {
      if (t.quoteQty >= threshold) {
        largeTradesCount += 1;
        if (t.isBuyerMaker) largeTradesSellUsd += t.quoteQty;
        else largeTradesBuyUsd += t.quoteQty;
      }
    }
  }
  let shortTermDeterioration = "NONE";
  let deteriorationDetail = "Order flow remains balanced or aligned.";
  const flags = [];
  if (deltaDivergence !== "NONE") flags.push(`CVD ${deltaDivergence}`);
  if (liquidityWithdrawalDetected) flags.push(`L2 depth drop ${depthChangePct?.toFixed(1)}%`);
  if (absorptionCandidate !== "NONE") flags.push(absorptionCandidate.replace("_", " "));
  if (orderBook?.imbalance !== null && orderBook?.imbalance !== void 0 && Math.abs(orderBook.imbalance) >= 0.45) {
    flags.push(`Extreme book imbalance ${(orderBook.imbalance * 100).toFixed(0)}%`);
  }
  if (flags.length >= 2) {
    shortTermDeterioration = "SIGNIFICANT";
    deteriorationDetail = `Multiple micro-flow shifts observed: ${flags.join(", ")}.`;
  } else if (flags.length === 1) {
    shortTermDeterioration = "MILD";
    deteriorationDetail = `Initial micro-flow shift: ${flags[0]}.`;
  }
  return {
    deltaDivergence,
    deltaDivergenceDetail,
    volumeImbalancePct,
    absorptionCandidate,
    absorptionDetail,
    depthChangePct,
    liquidityWithdrawalDetected,
    largeTradesCount,
    largeTradesBuyUsd,
    largeTradesSellUsd,
    shortTermDeterioration,
    deteriorationDetail,
    disclaimer
  };
}

// src/analysis/breakoutEngine.ts
function evaluateBreakout(candles, tf15, srZones, orderFlow) {
  const closed = candles.filter((c) => c.isClosed);
  const empty = {
    classification: "NONE",
    levelPrice: null,
    closedBeyondLevel: false,
    rvolConfirmed: false,
    atrExpanded: false,
    followThroughConfirmed: false,
    retestHeld: false,
    orderFlowConfirmed: false,
    structureAligned: false,
    rationale: "Price is trading between major zones without a confirmed breakout or fakeout event."
  };
  if (closed.length < 10 || !tf15 || srZones.length === 0) return empty;
  const curr = closed[closed.length - 1];
  const prev = closed[closed.length - 2];
  const prev2 = closed[closed.length - 3];
  const rvolConfirmed = (tf15.relativeVolume ?? 0) >= 1.25;
  const atrExpanded = tf15.atr14 !== null && curr.high - curr.low >= tf15.atr14 * 1.1;
  for (const zone of srZones) {
    if (zone.type === "SUPPORT" && curr.low < zone.priceLow && curr.close > zone.priceLow && prev.close > zone.priceLow) {
      return {
        classification: "LIQUIDITY_GRAB_LOW",
        levelPrice: zone.priceLow,
        closedBeyondLevel: false,
        rvolConfirmed,
        atrExpanded,
        followThroughConfirmed: curr.close > curr.open,
        retestHeld: true,
        orderFlowConfirmed: orderFlow.aggressiveBias === "AGGRESSIVE_BUY",
        structureAligned: tf15.trend !== "BEARISH",
        rationale: `Wick probed beneath support zone (${zone.priceLow.toFixed(4)}) and closed back above \u2014 sell-side liquidity sweep candidate.`
      };
    }
    if (zone.type === "RESISTANCE" && curr.high > zone.priceHigh && curr.close < zone.priceHigh && prev.close < zone.priceHigh) {
      return {
        classification: "LIQUIDITY_GRAB_HIGH",
        levelPrice: zone.priceHigh,
        closedBeyondLevel: false,
        rvolConfirmed,
        atrExpanded,
        followThroughConfirmed: curr.close < curr.open,
        retestHeld: true,
        orderFlowConfirmed: orderFlow.aggressiveBias === "AGGRESSIVE_SELL",
        structureAligned: tf15.trend !== "BULLISH",
        rationale: `Wick probed above resistance zone (${zone.priceHigh.toFixed(4)}) and rejected back inside \u2014 buy-side liquidity sweep candidate.`
      };
    }
    if (prev.close > zone.priceHigh && prev2.close <= zone.priceHigh && curr.close > zone.priceHigh || curr.close > zone.priceHigh && prev.close <= zone.priceHigh && rvolConfirmed && atrExpanded) {
      const followThrough = curr.close >= prev.close;
      const retestHeld = curr.low <= zone.priceHigh * 1.003 && curr.close > zone.priceHigh;
      const flowOk = orderFlow.aggressiveBias === "AGGRESSIVE_BUY";
      const structOk = tf15.trend === "BULLISH";
      return {
        classification: retestHeld ? "BREAKOUT_RETEST_BULL" : "CONFIRMED_BULLISH_BREAKOUT",
        levelPrice: zone.priceHigh,
        closedBeyondLevel: true,
        rvolConfirmed,
        atrExpanded,
        followThroughConfirmed: followThrough,
        retestHeld,
        orderFlowConfirmed: flowOk,
        structureAligned: structOk,
        rationale: retestHeld ? `Retested broken resistance ${zone.priceHigh.toFixed(4)} and held above on closed candle.` : `Candle closed above resistance ${zone.priceHigh.toFixed(4)} (${rvolConfirmed ? "RVOL ok" : "weak vol"}, ${atrExpanded ? "ATR expanding" : "normal ATR"}).`
      };
    }
    if (prev.close > zone.priceHigh && curr.close < zone.priceHigh) {
      return {
        classification: "FAILED_BREAKOUT",
        levelPrice: zone.priceHigh,
        closedBeyondLevel: false,
        rvolConfirmed,
        atrExpanded,
        followThroughConfirmed: false,
        retestHeld: false,
        orderFlowConfirmed: orderFlow.aggressiveBias === "AGGRESSIVE_SELL",
        structureAligned: tf15.trend !== "BULLISH",
        rationale: `Prior bar closed above ${zone.priceHigh.toFixed(4)} but current bar closed back inside \u2014 failed breakout.`
      };
    }
    if (prev.close < zone.priceLow && prev2.close >= zone.priceLow && curr.close < zone.priceLow || curr.close < zone.priceLow && prev.close >= zone.priceLow && rvolConfirmed && atrExpanded) {
      const followThrough = curr.close <= prev.close;
      const retestHeld = curr.high >= zone.priceLow * 0.997 && curr.close < zone.priceLow;
      const flowOk = orderFlow.aggressiveBias === "AGGRESSIVE_SELL";
      const structOk = tf15.trend === "BEARISH";
      return {
        classification: retestHeld ? "BREAKOUT_RETEST_BEAR" : "CONFIRMED_BEARISH_BREAKDOWN",
        levelPrice: zone.priceLow,
        closedBeyondLevel: true,
        rvolConfirmed,
        atrExpanded,
        followThroughConfirmed: followThrough,
        retestHeld,
        orderFlowConfirmed: flowOk,
        structureAligned: structOk,
        rationale: retestHeld ? `Retested broken support ${zone.priceLow.toFixed(4)} and rejected lower on closed candle.` : `Candle closed below support ${zone.priceLow.toFixed(4)} (${rvolConfirmed ? "RVOL ok" : "weak vol"}, ${atrExpanded ? "ATR expanding" : "normal ATR"}).`
      };
    }
    if (prev.close < zone.priceLow && curr.close > zone.priceLow) {
      return {
        classification: "FAILED_BREAKDOWN",
        levelPrice: zone.priceLow,
        closedBeyondLevel: false,
        rvolConfirmed,
        atrExpanded,
        followThroughConfirmed: false,
        retestHeld: false,
        orderFlowConfirmed: orderFlow.aggressiveBias === "AGGRESSIVE_BUY",
        structureAligned: tf15.trend !== "BEARISH",
        rationale: `Prior bar closed below ${zone.priceLow.toFixed(4)} but current bar reclaimed inside \u2014 failed breakdown.`
      };
    }
  }
  return empty;
}

// src/analysis/smcEngine.ts
function analyzeSMC(candles, tf15) {
  const closed = candles.filter((c) => c.isClosed);
  const disclaimer = "BSL/SSL pools and Order Blocks represent structural interpretations of public price data \u2014 hidden stop-loss order locations cannot be known directly.";
  if (closed.length < 20 || !tf15) {
    return {
      equalHighs: [],
      equalLows: [],
      buySideLiquidity: [],
      sellSideLiquidity: [],
      sweeps: [],
      displacementDetected: "NONE",
      fvgs: [],
      orderBlocks: [],
      dealingRange: null,
      disclaimer
    };
  }
  const eqTol = 22e-4;
  const highs = tf15.pivots.filter((p) => p.type === "HIGH");
  const lows = tf15.pivots.filter((p) => p.type === "LOW");
  const equalHighs = [];
  for (let i = 1; i < highs.length; i++) {
    if (Math.abs(highs[i].price - highs[i - 1].price) / Math.max(highs[i - 1].price, 1e-9) <= eqTol) {
      equalHighs.push({ price: (highs[i].price + highs[i - 1].price) / 2, count: 2, time: highs[i].time });
    }
  }
  const equalLows = [];
  for (let i = 1; i < lows.length; i++) {
    if (Math.abs(lows[i].price - lows[i - 1].price) / Math.max(lows[i - 1].price, 1e-9) <= eqTol) {
      equalLows.push({ price: (lows[i].price + lows[i - 1].price) / 2, count: 2, time: lows[i].time });
    }
  }
  const lastPrice = closed[closed.length - 1].close;
  const buySideLiquidity = [...equalHighs, ...highs.slice(-2).map((h) => ({ price: h.price, count: 1, time: h.time }))].filter((x) => x.price > lastPrice).slice(-3).map((x) => ({
    price: x.price,
    note: x.count >= 2 ? "Equal highs (inferred buy-side liquidity cluster)" : "Recent swing high"
  }));
  const sellSideLiquidity = [...equalLows, ...lows.slice(-2).map((l) => ({ price: l.price, count: 1, time: l.time }))].filter((x) => x.price < lastPrice).slice(-3).map((x) => ({
    price: x.price,
    note: x.count >= 2 ? "Equal lows (inferred sell-side liquidity cluster)" : "Recent swing low"
  }));
  const sweeps = [];
  const lastHigh = highs[highs.length - 2] ?? highs[highs.length - 1];
  const lastLow = lows[lows.length - 2] ?? lows[lows.length - 1];
  const scanBars = closed.slice(-12);
  for (const b of scanBars) {
    if (lastHigh && b.high > lastHigh.price && b.close < lastHigh.price) {
      sweeps.push({
        side: "BSL_SWEEP",
        level: lastHigh.price,
        wickPrice: b.high,
        closePrice: b.close,
        time: b.closeTime,
        observationType: "CONFIRMED_OBSERVATION"
      });
    }
    if (lastLow && b.low < lastLow.price && b.close > lastLow.price) {
      sweeps.push({
        side: "SSL_SWEEP",
        level: lastLow.price,
        wickPrice: b.low,
        closePrice: b.close,
        time: b.closeTime,
        observationType: "CONFIRMED_OBSERVATION"
      });
    }
  }
  const atrVal = tf15.atr14 ?? Math.max(closed[closed.length - 1].high - closed[closed.length - 1].low, 1e-6);
  const lastC = closed[closed.length - 1];
  const body = lastC.close - lastC.open;
  let displacementDetected = "NONE";
  if (Math.abs(body) >= atrVal * 1.35) {
    displacementDetected = body > 0 ? "BULLISH" : "BEARISH";
  }
  const fvgs = [];
  for (let i = Math.max(2, closed.length - 45); i < closed.length; i++) {
    const c1 = closed[i - 2];
    const c3 = closed[i];
    if (c3.low > c1.high && (c3.low - c1.high) / Math.max(c1.high, 1e-9) >= 1e-3) {
      const filled = closed.slice(i + 1).some((x) => x.low <= c1.high);
      fvgs.push({
        id: `fvg-b-${i}`,
        type: "BULLISH_FVG",
        priceLow: c1.high,
        priceHigh: c3.low,
        time: c3.closeTime,
        filled,
        origin: "CONFIRMED_IMBALANCE"
      });
    } else if (c3.high < c1.low && (c1.low - c3.high) / Math.max(c1.low, 1e-9) >= 1e-3) {
      const filled = closed.slice(i + 1).some((x) => x.high >= c1.low);
      fvgs.push({
        id: `fvg-s-${i}`,
        type: "BEARISH_FVG",
        priceLow: c3.high,
        priceHigh: c1.low,
        time: c3.closeTime,
        filled,
        origin: "CONFIRMED_IMBALANCE"
      });
    }
  }
  const orderBlocks = [];
  for (let i = Math.max(2, closed.length - 40); i < closed.length; i++) {
    const prev = closed[i - 1];
    const curr = closed[i];
    const cBody = curr.close - curr.open;
    if (Math.abs(cBody) < atrVal * 1.35) continue;
    if (cBody > 0 && prev.close < prev.open) {
      const mitigated = closed.slice(i + 1).some((x) => x.low <= prev.high);
      orderBlocks.push({
        id: `ob-b-${i}`,
        type: "BULLISH_OB",
        priceLow: prev.low,
        priceHigh: prev.high,
        time: prev.closeTime,
        mitigated,
        classification: "INFERRED_INTERPRETATION"
      });
    } else if (cBody < 0 && prev.close > prev.open) {
      const mitigated = closed.slice(i + 1).some((x) => x.high >= prev.low);
      orderBlocks.push({
        id: `ob-s-${i}`,
        type: "BEARISH_OB",
        priceLow: prev.low,
        priceHigh: prev.high,
        time: prev.closeTime,
        mitigated,
        classification: "INFERRED_INTERPRETATION"
      });
    }
  }
  const win = closed.slice(-60);
  const rangeHigh = Math.max(...win.map((c) => c.high));
  const rangeLow = Math.min(...win.map((c) => c.low));
  const equilibrium = (rangeHigh + rangeLow) / 2;
  const band = (rangeHigh - rangeLow) * 0.08;
  const currentZone = lastPrice > equilibrium + band ? "PREMIUM" : lastPrice < equilibrium - band ? "DISCOUNT" : "EQUILIBRIUM";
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
    disclaimer
  };
}

// src/analysis/supportResistance.ts
function detectSRZones(mtf, candlesByTf, currentPrice) {
  if (!currentPrice || currentPrice <= 0) return [];
  const points = [];
  const tfs = ["4h", "1h", "15m"];
  for (const tf of tfs) {
    const analysis = mtf[tf];
    const candles = candlesByTf[tf] ?? [];
    if (!analysis || candles.length < 20) continue;
    const avgVol = candles.slice(-40).reduce((s, c) => s + c.volume, 0) / Math.max(1, Math.min(40, candles.length));
    for (const pv of analysis.pivots) {
      const candle = candles.find((c) => c.closeTime === pv.time);
      const volRatio = candle && avgVol > 0 ? candle.volume / avgVol : 1;
      points.push({
        price: pv.price,
        time: pv.time,
        tf,
        kind: pv.type,
        volumeRatio: volRatio
      });
    }
  }
  if (points.length === 0) return [];
  const atrRef = mtf["1h"]?.atr14 ?? mtf["15m"]?.atr14 ?? currentPrice * 8e-3;
  const bandTol = Math.max(atrRef * 0.55, currentPrice * 35e-4);
  const clusters = [];
  for (const pt of [...points].sort((a, b) => a.price - b.price)) {
    const found = clusters.find((c) => Math.abs(pt.price - c.avg) <= bandTol);
    if (found) {
      found.points.push(pt);
      found.sum += pt.price;
      found.avg = found.sum / found.points.length;
      found.min = Math.min(found.min, pt.price);
      found.max = Math.max(found.max, pt.price);
    } else {
      clusters.push({ points: [pt], sum: pt.price, avg: pt.price, min: pt.price, max: pt.price });
    }
  }
  const now = Date.now();
  const zones = clusters.map((c, idx) => {
    const has4h = c.points.some((p) => p.tf === "4h");
    const has1h = c.points.some((p) => p.tf === "1h");
    const tf = has4h ? "4h" : has1h ? "1h" : "15m";
    const touches = c.points.length;
    const highCount = c.points.filter((p) => p.kind === "HIGH").length;
    const lowCount = c.points.filter((p) => p.kind === "LOW").length;
    const roleReversed = highCount > 0 && lowCount > 0;
    const volumeConfirmed = c.points.some((p) => p.volumeRatio >= 1.25);
    const lastInteractionTime = Math.max(...c.points.map((p) => p.time));
    const ageHours = (now - lastInteractionTime) / (3600 * 1e3);
    const freshness = ageHours <= 12 ? "FRESH" : ageHours <= 48 ? "TESTED" : "AGING";
    let strength = 35;
    if (has4h) strength += 24;
    else if (has1h) strength += 14;
    strength += Math.min(24, touches * 8);
    if (volumeConfirmed) strength += 10;
    if (roleReversed) strength += 8;
    if (freshness === "AGING") strength -= 8;
    strength = Math.max(15, Math.min(100, Math.round(strength)));
    const pad = Math.max((c.max - c.min) * 0.15, atrRef * 0.15);
    const priceLow = c.min - pad;
    const priceHigh = c.max + pad;
    const midPrice = (priceLow + priceHigh) / 2;
    const type = currentPrice >= midPrice ? "SUPPORT" : "RESISTANCE";
    const tier = has4h || strength >= 70 ? "PRIMARY" : "SECONDARY";
    return {
      id: `sr-${tf}-${idx}`,
      type,
      tier,
      timeframe: tf,
      origin: roleReversed ? `${tf.toUpperCase()} flipped S/R (${touches} reactions)` : `${tf.toUpperCase()} ${type === "SUPPORT" ? "swing lows" : "swing highs"} (${touches} touches)`,
      priceLow,
      priceHigh,
      midPrice,
      touches,
      volumeConfirmed,
      roleReversed,
      strength,
      freshness,
      lastInteractionTime
    };
  });
  const supports = zones.filter((z2) => z2.type === "SUPPORT").sort((a, b) => b.midPrice - a.midPrice).slice(0, 4);
  const resistances = zones.filter((z2) => z2.type === "RESISTANCE").sort((a, b) => a.midPrice - b.midPrice).slice(0, 4);
  return [...resistances.reverse(), ...supports];
}

// src/analysis/wyckoffVolumeProfile.ts
function analyzeDevelopingStructure(candles15m, tf15, swingLookbackBars = 3) {
  const disclaimer = "Developing structure reflects the live forming candle and recent swing compression; it is unconfirmed until candle close and must never repaint confirmed pivots.";
  const swingMethodLabel = `Confirmed symmetric pivot (${swingLookbackBars}L / ${swingLookbackBars}R closed bars)`;
  if (candles15m.length === 0) {
    return {
      formingCandleBullish: null,
      formingCandleRangePct: null,
      developingBias: "NEUTRAL",
      rangeFormationActive: false,
      rangeHigh: null,
      rangeLow: null,
      trendExhaustionCandidate: false,
      exhaustionReason: null,
      swingMethodLabel,
      disclaimer
    };
  }
  const tail = candles15m[candles15m.length - 1];
  const formingCandleBullish = !tail.isClosed ? tail.close >= tail.open : null;
  const formingCandleRangePct = !tail.isClosed && tail.open > 0 ? (tail.high - tail.low) / tail.open * 100 : null;
  const closed = candles15m.filter((c) => c.isClosed).slice(-36);
  let rangeFormationActive = false;
  let rangeHigh = null;
  let rangeLow = null;
  if (closed.length >= 20) {
    const hi = Math.max(...closed.map((c) => c.high));
    const lo = Math.min(...closed.map((c) => c.low));
    const mid = (hi + lo) / 2;
    const widthPct = mid > 0 ? (hi - lo) / mid * 100 : 0;
    rangeHigh = hi;
    rangeLow = lo;
    rangeFormationActive = (tf15?.adx14 ?? 20) < 20 && widthPct > 0.4 && widthPct < 4.5;
  }
  let trendExhaustionCandidate = false;
  let exhaustionReason = null;
  if (tf15 && closed.length >= 10) {
    if (tf15.trend === "BULLISH" && tf15.rsi14 !== null && tf15.rsi14 >= 72 && tf15.macdHistogramDelta !== null && tf15.macdHistogramDelta < 0) {
      trendExhaustionCandidate = true;
      exhaustionReason = `Bullish momentum fading (RSI ${tf15.rsi14.toFixed(1)}, declining MACD histogram).`;
    } else if (tf15.trend === "BEARISH" && tf15.rsi14 !== null && tf15.rsi14 <= 28 && tf15.macdHistogramDelta !== null && tf15.macdHistogramDelta > 0) {
      trendExhaustionCandidate = true;
      exhaustionReason = `Bearish momentum fading (RSI ${tf15.rsi14.toFixed(1)}, rising MACD histogram).`;
    }
  }
  let developingBias = "NEUTRAL";
  if (formingCandleBullish === true) developingBias = "BULLISH";
  else if (formingCandleBullish === false) developingBias = "BEARISH";
  else if (tf15?.trend === "BULLISH") developingBias = "BULLISH";
  else if (tf15?.trend === "BEARISH") developingBias = "BEARISH";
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
    disclaimer
  };
}
function computeVolumeProfile(candles, numBins = 24) {
  const closed = candles.filter((c) => c.isClosed).slice(-120);
  const note = "Volume profile is approximated from candle OHLCV quote volume distributed across price bins (not tick-level TPO).";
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
      note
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
      note
    };
  }
  const step = span / numBins;
  const vols = new Array(numBins).fill(0);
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
      note
    };
  }
  let pocIdx = 0;
  for (let i = 1; i < numBins; i++) {
    if (vols[i] > vols[pocIdx]) pocIdx = i;
  }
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
  const hvns = [];
  const lvns = [];
  const bins = vols.map((volume, i) => {
    const priceLow = globalLow + i * step;
    const priceHigh = priceLow + step;
    const priceMid = (priceLow + priceHigh) / 2;
    let classification = "NORMAL";
    if (i === pocIdx) {
      classification = "POC";
    } else if (volume >= avgBinVol * 1.45) {
      classification = "HVN";
      hvns.push(priceMid);
    } else if (volume <= avgBinVol * 0.45 && volume > 0) {
      classification = "LVN";
      lvns.push(priceMid);
    } else if (i >= vaLowIdx && i <= vaHighIdx) {
      classification = "VAH_AREA";
    }
    return {
      priceLow,
      priceHigh,
      priceMid,
      volume,
      pctOfTotal: volume / totalVolume * 100,
      classification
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
    note
  };
}
function analyzeWyckoff(candles15m, tf15, tf1h, timeframe = "15m") {
  const disclaimer = "Rule-based Wyckoff phase labels are analytical candidates derived from closed-candle range bounds, volume, and breaks \u2014 not guaranteed institutional footprints.";
  const closed = candles15m.filter((c) => c.isClosed).slice(-60);
  if (closed.length < 30 || !tf15) {
    return {
      available: false,
      primaryPhase: "UNCLASSIFIED",
      stage: "CANDIDATE",
      events: [],
      disclaimer
    };
  }
  const events = [];
  const base = closed.slice(0, -10);
  const recent = closed.slice(-10);
  const rangeHigh = Math.max(...base.map((c) => c.high));
  const rangeLow = Math.min(...base.map((c) => c.low));
  const rangeWidthPct = rangeLow > 0 ? (rangeHigh - rangeLow) / rangeLow * 100 : 0;
  const avgVol = base.reduce((s, c) => s + c.volume, 0) / Math.max(1, base.length);
  const last = closed[closed.length - 1];
  const prev = closed[closed.length - 2];
  const isTightRange = rangeWidthPct > 0.6 && rangeWidthPct < 7.5 && (tf15.adx14 ?? 20) < 23;
  const htfBull = tf1h?.trend === "BULLISH";
  const htfBear = tf1h?.trend === "BEARISH";
  if (isTightRange) {
    if (htfBull) {
      events.push({
        type: "REACCUMULATION",
        stage: "DEVELOPING",
        timeframe,
        priceLevel: (rangeHigh + rangeLow) / 2,
        time: last.closeTime,
        evidence: `Tight ${rangeWidthPct.toFixed(2)}% consolidation within bullish 1H trend.`
      });
    } else if (htfBear) {
      events.push({
        type: "REDISTRIBUTION",
        stage: "DEVELOPING",
        timeframe,
        priceLevel: (rangeHigh + rangeLow) / 2,
        time: last.closeTime,
        evidence: `Tight ${rangeWidthPct.toFixed(2)}% consolidation within bearish 1H trend.`
      });
    } else if (last.close >= (rangeHigh + rangeLow) / 2) {
      events.push({
        type: "ACCUMULATION",
        stage: "CANDIDATE",
        timeframe,
        priceLevel: rangeLow,
        time: last.closeTime,
        evidence: `Trading range (${rangeWidthPct.toFixed(2)}%) holding upper half with ADX ${tf15.adx14?.toFixed(1) ?? "N/A"}.`
      });
    } else {
      events.push({
        type: "DISTRIBUTION",
        stage: "CANDIDATE",
        timeframe,
        priceLevel: rangeHigh,
        time: last.closeTime,
        evidence: `Trading range (${rangeWidthPct.toFixed(2)}%) pressing lower half with ADX ${tf15.adx14?.toFixed(1) ?? "N/A"}.`
      });
    }
  }
  const springBar = recent.find((c) => c.low < rangeLow && c.close > rangeLow);
  if (springBar) {
    const highVol = springBar.volume >= avgVol * 1.2;
    events.push({
      type: "SPRING",
      stage: highVol ? "CONFIRMED" : "DEVELOPING",
      timeframe,
      priceLevel: rangeLow,
      time: springBar.closeTime,
      evidence: `Wick swept below range low ${rangeLow.toFixed(4)} and reclaimed (${highVol ? "elevated volume" : "moderate volume"}).`
    });
  }
  const utBar = recent.find((c) => c.high > rangeHigh && c.close < rangeHigh);
  if (utBar) {
    const highVol = utBar.volume >= avgVol * 1.2;
    events.push({
      type: "UPTHRUST",
      stage: highVol ? "CONFIRMED" : "DEVELOPING",
      timeframe,
      priceLevel: rangeHigh,
      time: utBar.closeTime,
      evidence: `Wick pierced above range high ${rangeHigh.toFixed(4)} and rejected back inside (${highVol ? "elevated volume" : "moderate volume"}).`
    });
  }
  if (last.close > rangeHigh && last.volume >= avgVol * 1.25) {
    events.push({
      type: "SIGN_OF_STRENGTH",
      stage: prev.close > rangeHigh ? "CONFIRMED" : "DEVELOPING",
      timeframe,
      priceLevel: rangeHigh,
      time: last.closeTime,
      evidence: `Closed above range high ${rangeHigh.toFixed(4)} on ${(last.volume / Math.max(avgVol, 1e-9)).toFixed(2)}x avg volume.`
    });
  } else if (last.close < rangeLow && last.volume >= avgVol * 1.25) {
    events.push({
      type: "SIGN_OF_WEAKNESS",
      stage: prev.close < rangeLow ? "CONFIRMED" : "DEVELOPING",
      timeframe,
      priceLevel: rangeLow,
      time: last.closeTime,
      evidence: `Closed below range low ${rangeLow.toFixed(4)} on ${(last.volume / Math.max(avgVol, 1e-9)).toFixed(2)}x avg volume.`
    });
  }
  if (springBar && Math.abs(last.low - rangeLow) / Math.max(rangeLow, 1e-9) <= 8e-3 && last.close > rangeLow && last.volume < avgVol * 0.9) {
    events.push({
      type: "TEST",
      stage: "CANDIDATE",
      timeframe,
      priceLevel: rangeLow,
      time: last.closeTime,
      evidence: "Lower-volume retest holding above prior range low."
    });
  }
  if (!isTightRange && tf15.trend === "BULLISH" && (tf15.adx14 ?? 0) >= 24) {
    events.push({
      type: "MARKUP",
      stage: htfBull ? "CONFIRMED" : "DEVELOPING",
      timeframe,
      priceLevel: last.close,
      time: last.closeTime,
      evidence: `Trending higher above range with ADX ${tf15.adx14?.toFixed(1) ?? "N/A"}.`
    });
  } else if (!isTightRange && tf15.trend === "BEARISH" && (tf15.adx14 ?? 0) >= 24) {
    events.push({
      type: "MARKDOWN",
      stage: htfBear ? "CONFIRMED" : "DEVELOPING",
      timeframe,
      priceLevel: last.close,
      time: last.closeTime,
      evidence: `Trending lower below range with ADX ${tf15.adx14?.toFixed(1) ?? "N/A"}.`
    });
  }
  const primary = events[events.length - 1];
  return {
    available: true,
    primaryPhase: primary?.type ?? "UNCLASSIFIED",
    stage: primary?.stage ?? "CANDIDATE",
    events,
    disclaimer
  };
}

// src/analysis/liquidationIntel.ts
function analyzeLiquidationIntel(params) {
  const { currentPrice, liquidations, derivatives, orderFlow } = params;
  const disclaimer = "Observed prints come directly from Binance !forceOrder@arr. Estimated leverage zones are simple reference bands around current price \u2014 not actual exchange liquidation books.";
  const observedLongLiqUsd = liquidations.filter((l) => l.side === "LONG_LIQ").reduce((s, l) => s + l.notionalUsd, 0);
  const observedShortLiqUsd = liquidations.filter((l) => l.side === "SHORT_LIQ").reduce((s, l) => s + l.notionalUsd, 0);
  const totalObs = observedLongLiqUsd + observedShortLiqUsd;
  const fr = derivatives.fundingRate ?? 0;
  const oi1h = derivatives.oiChangePct1h ?? 0;
  const overcrowdedSide = derivatives.fundingRateExtreme === "LONG_CROWDED" ? "LONGS" : derivatives.fundingRateExtreme === "SHORT_CROWDED" ? "SHORTS" : "NONE";
  const longSqueezeCandidate = overcrowdedSide === "LONGS" && (orderFlow.aggressiveBias === "AGGRESSIVE_SELL" || oi1h <= -0.8) || observedLongLiqUsd >= 25e4 && observedLongLiqUsd > observedShortLiqUsd * 2;
  const shortSqueezeCandidate = overcrowdedSide === "SHORTS" && (orderFlow.aggressiveBias === "AGGRESSIVE_BUY" || oi1h <= -0.8) || observedShortLiqUsd >= 25e4 && observedShortLiqUsd > observedLongLiqUsd * 2;
  const cascadeDetected = liquidations.length >= 6 && totalObs >= 5e5;
  let postLiquidationExhaustion = "NONE";
  if (observedLongLiqUsd >= 2e5 && orderFlow.aggressiveBias === "AGGRESSIVE_BUY") {
    postLiquidationExhaustion = "BULLISH_EXHAUSTION";
  } else if (observedShortLiqUsd >= 2e5 && orderFlow.aggressiveBias === "AGGRESSIVE_SELL") {
    postLiquidationExhaustion = "BEARISH_EXHAUSTION";
  }
  const estimatedZones = [];
  if (currentPrice && currentPrice > 0) {
    const tiers = [
      { tier: "100x", dist: 9e-3 },
      { tier: "50x", dist: 0.0185 },
      { tier: "25x", dist: 0.037 }
    ];
    for (const t of tiers) {
      estimatedZones.push({
        side: "LONG_LIQ_EST",
        leverageTier: t.tier,
        price: currentPrice * (1 - t.dist),
        basisNote: `Model-estimated ${t.tier} long band (~-${(t.dist * 100).toFixed(2)}% from live price)`
      });
      estimatedZones.push({
        side: "SHORT_LIQ_EST",
        leverageTier: t.tier,
        price: currentPrice * (1 + t.dist),
        basisNote: `Model-estimated ${t.tier} short band (~+${(t.dist * 100).toFixed(2)}% from live price)`
      });
    }
  }
  const summaryParts = [];
  if (cascadeDetected) summaryParts.push("Active liquidation cascade detected in live stream.");
  else if (longSqueezeCandidate) summaryParts.push("Long squeeze candidate (crowded longs / unwind pressure).");
  else if (shortSqueezeCandidate) summaryParts.push("Short squeeze candidate (crowded shorts / squeeze pressure).");
  else summaryParts.push("No active squeeze or cascade detected.");
  if (postLiquidationExhaustion !== "NONE") {
    summaryParts.push(`Possible ${postLiquidationExhaustion.replace("_", " ").toLowerCase()} following forced flow.`);
  }
  if (derivatives.available) {
    summaryParts.push(`Funding ${(fr * 100).toFixed(4)}% \xB7 OI 1h ${oi1h.toFixed(2)}%.`);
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
    summary: summaryParts.join(" "),
    estimatedZones,
    disclaimer
  };
}

// src/analysis/regimeClassifier.ts
function classifyMarketRegime(params) {
  const { mtf, orderFlow, derivatives, wyckoff, liquidationIntel, developing } = params;
  const tf4h = mtf["4h"];
  const tf1h = mtf["1h"];
  const tf15 = mtf["15m"];
  const reasons = [];
  const conflicts = [];
  if (!tf15) {
    return {
      regime: "UNCERTAIN_CONFLICTING",
      confidence: "LOW",
      uncertaintyScore: 95,
      reasons: ["Insufficient closed 15M candles for regime classification."],
      conflicts: ["Missing primary timeframe analysis."],
      summary: "UNCERTAIN / CONFLICTING \u2014 Live candle history insufficient."
    };
  }
  if (tf4h && tf1h && tf4h.trend !== tf1h.trend && tf4h.trend !== "RANGING" && tf1h.trend !== "RANGING") {
    conflicts.push(`HTF conflict: 4H ${tf4h.trend} vs 1H ${tf1h.trend}.`);
  }
  if (tf15.trend === "BULLISH" && orderFlow.aggressiveBias === "AGGRESSIVE_SELL") {
    conflicts.push("15M structure is bullish while taker flow is aggressive sell.");
  } else if (tf15.trend === "BEARISH" && orderFlow.aggressiveBias === "AGGRESSIVE_BUY") {
    conflicts.push("15M structure is bearish while taker flow is aggressive buy.");
  }
  if (!derivatives.available) {
    conflicts.push("Derivatives (funding/OI) unavailable for regime confirmation.");
  }
  let regime = "SIDEWAYS_RANGE";
  if (liquidationIntel.longSqueezeCandidate || liquidationIntel.shortSqueezeCandidate || liquidationIntel.cascadeDetected) {
    regime = "SQUEEZE_CANDIDATE";
    reasons.push(liquidationIntel.summary);
  } else if (tf15.volatilityRegime === "EXTREME" || tf15.volatilityRegime === "HIGH_EXPANSION") {
    regime = "VOLATILITY_EXPANSION";
    reasons.push(`Volatility regime ${tf15.volatilityRegime} (ATR ${tf15.atrPct?.toFixed(2) ?? "N/A"}%).`);
  } else if (tf15.volatilityRegime === "LOW_COMPRESSION") {
    regime = "VOLATILITY_COMPRESSION";
    reasons.push(`Volatility compressed (ATR ${tf15.atrPct?.toFixed(2) ?? "N/A"}%).`);
  } else if (developing.trendExhaustionCandidate) {
    regime = "EXHAUSTION_CANDIDATE";
    if (developing.exhaustionReason) reasons.push(developing.exhaustionReason);
  } else if (conflicts.length >= 2) {
    regime = "UNCERTAIN_CONFLICTING";
    reasons.push("Multiple analytical sources conflict.");
  } else if (tf4h?.trend === "BULLISH" && tf1h?.trend === "BULLISH" && tf15.trend === "BULLISH" && (tf15.adx14 ?? 0) >= 22) {
    regime = "STRONG_UPTREND";
    reasons.push(`4H/1H/15M aligned bullish with ADX ${tf15.adx14?.toFixed(1) ?? "N/A"}.`);
  } else if (tf4h?.trend === "BEARISH" && tf1h?.trend === "BEARISH" && tf15.trend === "BEARISH" && (tf15.adx14 ?? 0) >= 22) {
    regime = "STRONG_DOWNTREND";
    reasons.push(`4H/1H/15M aligned bearish with ADX ${tf15.adx14?.toFixed(1) ?? "N/A"}.`);
  } else if (wyckoff.primaryPhase === "ACCUMULATION" || wyckoff.primaryPhase === "REACCUMULATION" || wyckoff.primaryPhase === "SPRING") {
    regime = "ACCUMULATION_CANDIDATE";
    reasons.push(`Wyckoff candidate phase: ${wyckoff.primaryPhase}.`);
  } else if (wyckoff.primaryPhase === "DISTRIBUTION" || wyckoff.primaryPhase === "REDISTRIBUTION" || wyckoff.primaryPhase === "UPTHRUST") {
    regime = "DISTRIBUTION_CANDIDATE";
    reasons.push(`Wyckoff candidate phase: ${wyckoff.primaryPhase}.`);
  } else {
    regime = "SIDEWAYS_RANGE";
    reasons.push(`Non-trending regime (ADX ${tf15.adx14?.toFixed(1) ?? "N/A"}).`);
  }
  const uncertaintyScore = Math.min(
    100,
    Math.max(10, conflicts.length * 28 + (tf15.trend === "RANGING" ? 20 : 0) + (derivatives.available ? 0 : 15))
  );
  const confidence = uncertaintyScore <= 25 ? "HIGH" : uncertaintyScore <= 55 ? "MEDIUM" : "LOW";
  return {
    regime,
    confidence,
    uncertaintyScore,
    reasons,
    conflicts,
    summary: `${regime.replace(/_/g, " ")} (${confidence} confidence \xB7 ${uncertaintyScore}% uncertainty)`
  };
}

// src/analysis/mlReadiness.ts
var ML_REQUIRED_FORWARD_TRADES = 100;
function evaluateMLReadiness(verifiedClosedTrades, forwardObservationsCount) {
  const safeClosed = Math.max(0, Math.floor(verifiedClosedTrades));
  const safeObs = Math.max(0, Math.floor(forwardObservationsCount));
  return {
    enabled: false,
    status: "DISABLED_INSUFFICIENT_DATA",
    verifiedClosedTrades: safeClosed,
    requiredTrades: ML_REQUIRED_FORWARD_TRADES,
    forwardObservationsCount: safeObs,
    validationProtocol: "Strict time-ordered walk-forward split (no future leakage), Brier calibration tracking, and comparison against deterministic confluence baseline required before activation.",
    reason: safeClosed < ML_REQUIRED_FORWARD_TRADES ? `ML secondary scorer is disabled: ${safeClosed}/${ML_REQUIRED_FORWARD_TRADES} verified forward-labelled closed paper trades collected. Historical backtesting is intentionally prohibited.` : "Sufficient raw sample count reached, awaiting offline time-ordered calibration audit before enabling secondary scoring.",
    baselineComparison: "Baseline is the deterministic 10-factor confluence score + 10 mandatory validation gates. No ML uplift claimed."
  };
}

// src/analysis/tradeHealthEngine.ts
function clamp(v, lo = 0, hi = 100) {
  return Math.max(lo, Math.min(hi, Math.round(v)));
}
function fmtNum(v) {
  const abs = Math.abs(v);
  if (abs >= 1e3) return v.toFixed(2);
  if (abs >= 10) return v.toFixed(3);
  if (abs >= 1) return v.toFixed(4);
  if (abs >= 0.01) return v.toFixed(6);
  return v.toFixed(8);
}
function evaluateTradeHealth(params) {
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
    now = Date.now()
  } = params;
  const policy = { ...DEFAULT_EXIT_POLICY, ...params.exitPolicy ?? {} };
  const dir = trade.side === "LONG" ? 1 : -1;
  const missingMetrics = [];
  const tf4h = mtf["4h"];
  const tf1h = mtf["1h"];
  const tf15 = mtf["15m"];
  const tf5 = mtf["5m"];
  if (livePrice === null) missingMetrics.push("Live price");
  if (!tf15) missingMetrics.push("15M candles / indicators");
  if (!tf1h) missingMetrics.push("1H structure");
  if (!orderFlow.available) missingMetrics.push("CVD / taker order flow");
  if (!orderFlow.orderBook) missingMetrics.push("L2 order-book imbalance");
  if (!derivatives.available) missingMetrics.push("Funding rate & open interest");
  if (liquidationIntel.observedCount === 0) missingMetrics.push("Live liquidation prints (none observed yet)");
  if (!context.btc.available && !context.eth.available) missingMetrics.push("BTC/ETH context");
  const cautionEvidence = [];
  const watchEvidence = [];
  const exitEvidence = [];
  let structureScore = 55;
  let structureState = "INTACT";
  if (tf15) {
    const t15Match = trade.side === "LONG" && tf15.trend === "BULLISH" || trade.side === "SHORT" && tf15.trend === "BEARISH";
    const t15Opp = trade.side === "LONG" && tf15.trend === "BEARISH" || trade.side === "SHORT" && tf15.trend === "BULLISH";
    const t1hOpp = tf1h && (trade.side === "LONG" && tf1h.trend === "BEARISH" || trade.side === "SHORT" && tf1h.trend === "BULLISH");
    const t4hOpp = tf4h && (trade.side === "LONG" && tf4h.trend === "BEARISH" || trade.side === "SHORT" && tf4h.trend === "BULLISH");
    if (t15Match) structureScore += 22;
    else if (t15Opp) structureScore -= 28;
    if (tf1h && !t1hOpp && tf1h.trend !== "RANGING") structureScore += 12;
    if (t1hOpp) {
      structureScore -= 18;
      cautionEvidence.push(`1H trend (${tf1h.trend}) opposes open ${trade.side}.`);
    }
    if (t4hOpp) {
      structureScore -= 12;
      watchEvidence.push(`4H bias (${tf4h.trend}) leans against position.`);
    }
    const recent15 = tf15.structureEvents.slice(0, 2);
    const oppChoch = recent15.find(
      (e) => trade.side === "LONG" ? e.type === "CHOCH_BEAR" : e.type === "CHOCH_BULL"
    );
    const oppBos = recent15.find(
      (e) => trade.side === "LONG" ? e.type === "BOS_BEAR" : e.type === "BOS_BULL"
    );
    if (oppChoch) {
      structureScore -= 22;
      exitEvidence.push(`Opposite 15M CHoCH detected (${oppChoch.description}).`);
    } else if (oppBos) {
      structureScore -= 14;
      cautionEvidence.push(`Opposite 15M BOS detected (${oppBos.description}).`);
    }
    if (livePrice !== null) {
      const breached = trade.side === "LONG" ? livePrice <= trade.stopLoss : livePrice >= trade.stopLoss;
      if (breached) {
        structureScore = 5;
        exitEvidence.push(`Live price ${fmtNum(livePrice)} breached stop-loss ${fmtNum(trade.stopLoss)}.`);
      }
      const opposingZone = srZones.find(
        (z2) => trade.side === "LONG" ? z2.type === "RESISTANCE" && livePrice >= z2.priceLow * 0.996 && livePrice <= z2.priceHigh * 1.003 : z2.type === "SUPPORT" && livePrice <= z2.priceHigh * 1.004 && livePrice >= z2.priceLow * 0.997
      );
      if (opposingZone && (trade.side === "LONG" && !tf15.lastClosedCandleBullish || trade.side === "SHORT" && tf15.lastClosedCandleBullish)) {
        structureScore -= 8;
        cautionEvidence.push(`Rejection developing at ${opposingZone.timeframe.toUpperCase()} ${opposingZone.type.toLowerCase()} zone.`);
      }
    }
    structureScore = clamp(structureScore);
    structureState = structureScore >= 72 ? "INTACT" : structureScore >= 52 ? "TESTING" : structureScore >= 32 ? "WEAKENING" : "BROKEN";
  }
  let momentumScore = 55;
  let momentumState = "NEUTRAL";
  if (tf15) {
    if (tf15.ema20 !== null && tf15.ema50 !== null && livePrice !== null) {
      const emaAligned = trade.side === "LONG" ? livePrice > tf15.ema20 && tf15.ema20 >= tf15.ema50 : livePrice < tf15.ema20 && tf15.ema20 <= tf15.ema50;
      const emaLost = trade.side === "LONG" ? livePrice < tf15.ema50 : livePrice > tf15.ema50;
      if (emaAligned) momentumScore += 18;
      else if (emaLost) {
        momentumScore -= 20;
        watchEvidence.push(`Price lost 15M EMA50 (${fmtNum(tf15.ema50)}).`);
      }
    }
    if (tf15.ema200 !== null && livePrice !== null) {
      const macroLost = trade.side === "LONG" ? livePrice < tf15.ema200 : livePrice > tf15.ema200;
      if (macroLost) momentumScore -= 10;
    }
    if (tf15.rsi14 !== null) {
      if (trade.side === "LONG") {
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
      const favorable = trade.side === "LONG" && tf15.macdHistogramDelta > 0 || trade.side === "SHORT" && tf15.macdHistogramDelta < 0;
      if (favorable) momentumScore += 10;
      else {
        momentumScore -= 10;
        watchEvidence.push("MACD histogram momentum decelerating against position.");
      }
    }
    if (tf5 && tf15.atr14 !== null && livePrice !== null && Math.abs(livePrice - tf15.lastPrice) >= tf15.atr14 * 1.15 && (trade.side === "LONG" && livePrice < tf15.lastPrice || trade.side === "SHORT" && livePrice > tf15.lastPrice)) {
      momentumScore -= 18;
      exitEvidence.push("Strong opposite price displacement (>1.15 ATR) against position.");
    }
    momentumScore = clamp(momentumScore);
    momentumState = momentumScore >= 72 ? "SUPPORTIVE" : momentumScore >= 52 ? "NEUTRAL" : momentumScore >= 34 ? "WEAKENING" : "OPPOSED";
  }
  let orderFlowScore = 55;
  if (orderFlow.available) {
    const flowAligned = trade.side === "LONG" && orderFlow.aggressiveBias === "AGGRESSIVE_BUY" || trade.side === "SHORT" && orderFlow.aggressiveBias === "AGGRESSIVE_SELL";
    const flowOpp = trade.side === "LONG" && orderFlow.aggressiveBias === "AGGRESSIVE_SELL" || trade.side === "SHORT" && orderFlow.aggressiveBias === "AGGRESSIVE_BUY";
    if (flowAligned) orderFlowScore += 20;
    if (flowOpp) {
      orderFlowScore -= 22;
      cautionEvidence.push(`Taker order flow reversed (${orderFlow.aggressiveBias.replace("_", " ")}).`);
    }
    if (trade.side === "LONG" && orderFlowIntel.deltaDivergence === "BEARISH_DIV" || trade.side === "SHORT" && orderFlowIntel.deltaDivergence === "BULLISH_DIV") {
      orderFlowScore -= 18;
      cautionEvidence.push(`Opposing delta divergence (${orderFlowIntel.deltaDivergence}).`);
    }
    if (trade.side === "LONG" && orderFlowIntel.absorptionCandidate === "BEARISH_ABSORPTION" || trade.side === "SHORT" && orderFlowIntel.absorptionCandidate === "BULLISH_ABSORPTION") {
      orderFlowScore -= 12;
      watchEvidence.push(`Opposing absorption candidate (${orderFlowIntel.absorptionCandidate.replace("_", " ")}).`);
    }
    if (orderFlowIntel.liquidityWithdrawalDetected) {
      orderFlowScore -= 8;
      watchEvidence.push(`L2 depth dropped ${orderFlowIntel.depthChangePct?.toFixed(1)}% (liquidity withdrawal).`);
    }
    const imb = orderFlow.orderBook?.imbalance;
    if (imb !== null && imb !== void 0) {
      orderFlowScore += trade.side === "LONG" ? imb * 18 : -imb * 18;
    }
  }
  orderFlowScore = clamp(orderFlowScore);
  let volumeScore = 55;
  if (tf15?.relativeVolume !== null && tf15?.relativeVolume !== void 0) {
    const moveFavorable = trade.side === "LONG" && tf15.lastClosedCandleBullish || trade.side === "SHORT" && !tf15.lastClosedCandleBullish;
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
  let derivativesScore = 58;
  if (derivatives.available) {
    if (trade.side === "LONG" && derivatives.fundingRateExtreme === "LONG_CROWDED" || trade.side === "SHORT" && derivatives.fundingRateExtreme === "SHORT_CROWDED") {
      derivativesScore -= 18;
      watchEvidence.push(`Funding rate indicates crowded ${trade.side.toLowerCase()} positioning.`);
    }
    if (trade.side === "LONG" && liquidationIntel.longSqueezeCandidate || trade.side === "SHORT" && liquidationIntel.shortSqueezeCandidate) {
      derivativesScore -= 24;
      cautionEvidence.push(`${trade.side} squeeze candidate active (OI/funding/liquidation pressure).`);
    }
    if (liquidationIntel.cascadeDetected) {
      derivativesScore -= 15;
      exitEvidence.push("Active liquidation cascade detected in live exchange feed.");
    }
    if (trade.side === "LONG" && derivatives.priceOiDivergence === "BULLISH_ACCUMULATION" || trade.side === "SHORT" && derivatives.priceOiDivergence === "BEARISH_DISTRIBUTION") {
      derivativesScore += 16;
    }
  }
  derivativesScore = clamp(derivativesScore);
  let marketAlignmentScore = 55;
  if (context.btc.available || context.eth.available) {
    const btcOpp = context.btc.available && (trade.side === "LONG" && context.btc.intradayTrend === "BEARISH" || trade.side === "SHORT" && context.btc.intradayTrend === "BULLISH");
    const ethOpp = context.eth.available && (trade.side === "LONG" && context.eth.intradayTrend === "BEARISH" || trade.side === "SHORT" && context.eth.intradayTrend === "BULLISH");
    if (!btcOpp && !ethOpp) marketAlignmentScore = 82;
    else if (btcOpp && ethOpp) {
      marketAlignmentScore = 25;
      cautionEvidence.push(`Both BTC (${context.btc.intradayTrend}) and ETH (${context.eth.intradayTrend}) oppose ${trade.side}.`);
    } else {
      marketAlignmentScore = 48;
    }
  }
  marketAlignmentScore = clamp(marketAlignmentScore);
  const weightedPillars = [
    { score: structureScore, weight: 0.25, available: tf15 !== null },
    { score: momentumScore, weight: 0.2, available: tf15 !== null },
    { score: orderFlowScore, weight: 0.2, available: orderFlow.available },
    { score: volumeScore, weight: 0.1, available: tf15?.relativeVolume !== null && tf15?.relativeVolume !== void 0 },
    { score: derivativesScore, weight: 0.15, available: derivatives.available },
    { score: marketAlignmentScore, weight: 0.1, available: context.btc.available || context.eth.available }
  ];
  const activeWeightSum = weightedPillars.reduce((sum, p) => sum + (p.available ? p.weight : 0), 0);
  const overall = activeWeightSum > 0 ? clamp(
    weightedPillars.reduce((sum, p) => sum + (p.available ? p.score * p.weight : 0), 0) / activeWeightSum
  ) : 50;
  const reversalRisk = clamp(
    (100 - overall) * 0.6 + exitEvidence.length * 18 + cautionEvidence.length * 8 + watchEvidence.length * 3
  );
  const htfIntact = !tf1h || trade.side === "LONG" && tf1h.trend === "BULLISH" || trade.side === "SHORT" && tf1h.trend === "BEARISH";
  const isPullbackLikely = exitEvidence.length === 0 && cautionEvidence.length <= 1 && htfIntact && structureScore >= 45;
  const warnings = [];
  const totalConfirmations = exitEvidence.length + cautionEvidence.length;
  const slBreached = livePrice !== null && (trade.side === "LONG" ? livePrice <= trade.stopLoss : livePrice >= trade.stopLoss);
  if (slBreached || exitEvidence.length >= 2 || exitEvidence.length >= 1 && totalConfirmations >= policy.minConfirmationsForExitAlert) {
    warnings.push({
      id: `warn-exit-${trade.id}-${now}`,
      timestamp: now,
      severity: "EXIT_ALERT",
      affectedTimeframe: "15m",
      confidence: exitEvidence.length >= 2 || slBreached ? "HIGH" : "MEDIUM",
      evidence: [...exitEvidence, ...cautionEvidence].slice(0, 8),
      recommendedAction: policy.onExitAlert,
      thesisValid: false,
      isPullbackLikely: false,
      summary: slBreached ? "Stop-loss level breached \u2014 original trade thesis invalidated." : "Multiple confirmed invalidation signals oppose the open thesis."
    });
  } else if (cautionEvidence.length >= policy.minFactorsForCaution || cautionEvidence.length >= 1 && watchEvidence.length >= 2) {
    warnings.push({
      id: `warn-caut-${trade.id}-${now}`,
      timestamp: now,
      severity: "CAUTION",
      affectedTimeframe: "15m",
      confidence: cautionEvidence.length >= 3 ? "HIGH" : "MEDIUM",
      evidence: [...cautionEvidence, ...watchEvidence].slice(0, 8),
      recommendedAction: policy.onCaution,
      thesisValid: structureScore >= 40,
      isPullbackLikely: false,
      summary: "Multiple independent warning factors detected against open position."
    });
  } else if (watchEvidence.length >= 1 || cautionEvidence.length === 1) {
    warnings.push({
      id: `warn-watch-${trade.id}-${now}`,
      timestamp: now,
      severity: "WATCH",
      affectedTimeframe: "15m",
      confidence: "LOW",
      evidence: [...cautionEvidence, ...watchEvidence].slice(0, 6),
      recommendedAction: isPullbackLikely ? "HOLD" : policy.onWatch,
      thesisValid: true,
      isPullbackLikely,
      summary: isPullbackLikely ? "Minor pullback / early deterioration detected \u2014 higher-timeframe structure remains intact." : "Early momentum or volume deterioration \u2014 monitor closely without premature exit."
    });
  }
  const latestWarning = warnings[0] ?? null;
  const remQty = trade.quantity * trade.remainingFraction;
  const unrealizedPnlUsd = livePrice !== null ? (livePrice - trade.entryPrice) * dir * remQty : null;
  const riskPerUnit = Math.abs(trade.entryPrice - trade.stopLoss);
  const currentRMultiple = livePrice !== null && riskPerUnit > 0 ? (livePrice - trade.entryPrice) * dir / riskPerUnit : null;
  const tradeAgeMinutes = Math.max(0, Math.round((now - Date.parse(trade.createdAt)) / 6e4));
  const exitThesis = latestWarning ? latestWarning.thesisValid ? `Thesis remains valid (${latestWarning.isPullbackLikely ? "likely normal pullback" : "caution warranted"}). Suggested action: ${latestWarning.recommendedAction.replace(/_/g, " ")}.` : `Thesis invalidated by ${latestWarning.evidence[0] ?? "confirmed opposing structure"}. Suggested action: ${latestWarning.recommendedAction.replace(/_/g, " ")}.` : `Original ${trade.side} thesis remains intact across structure, momentum, and flow checks.`;
  const timelineEntry = {
    timestamp: now,
    overallScore: overall,
    reversalRisk,
    severity: latestWarning?.severity ?? "HEALTHY",
    note: latestWarning ? latestWarning.summary : "All monitored pillars supportive or neutral."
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
      reversalRisk
    },
    momentumState,
    structureState,
    latestWarning,
    warnings,
    exitThesis,
    missingMetrics,
    relevantNews: relevantNews.slice(0, 4),
    timeline,
    disclaimer: "Trade-health score (0\u2013100) is a transparent heuristic supervision index \u2014 never a guaranteed probability of trade success. Never modifies or closes real exchange positions."
  };
}

// src/signals/signalEngine.ts
function clamp2(v, lo = 0, hi = 100) {
  return Math.max(lo, Math.min(hi, Math.round(v)));
}
function evaluateSignalCandidate(params) {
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
    existingActiveDedupKeys = []
  } = params;
  const tf4h = mtf["4h"];
  const tf1h = mtf["1h"];
  const tf15 = mtf["15m"];
  const tf5 = mtf["5m"];
  if (!tf15 || !currentPrice || currentPrice <= 0) return null;
  let side = null;
  let setupType = null;
  if (enabledEntryStyles.includes("BREAKOUT_RETEST") && (breakout.classification === "BREAKOUT_RETEST_BULL" || breakout.classification === "CONFIRMED_BULLISH_BREAKOUT")) {
    side = "LONG";
    setupType = "BREAKOUT_RETEST";
  } else if (enabledEntryStyles.includes("BREAKOUT_RETEST") && (breakout.classification === "BREAKOUT_RETEST_BEAR" || breakout.classification === "CONFIRMED_BEARISH_BREAKDOWN")) {
    side = "SHORT";
    setupType = "BREAKOUT_RETEST";
  } else if (enabledEntryStyles.includes("LIQUIDITY_SWEEP_REVERSAL") && (breakout.classification === "LIQUIDITY_GRAB_LOW" || breakout.classification === "FAILED_BREAKDOWN")) {
    side = "LONG";
    setupType = "LIQUIDITY_SWEEP_REVERSAL";
  } else if (enabledEntryStyles.includes("LIQUIDITY_SWEEP_REVERSAL") && (breakout.classification === "LIQUIDITY_GRAB_HIGH" || breakout.classification === "FAILED_BREAKOUT")) {
    side = "SHORT";
    setupType = "LIQUIDITY_SWEEP_REVERSAL";
  } else if (enabledEntryStyles.includes("TREND_CONTINUATION")) {
    if (tf4h?.trend === "BULLISH" && tf1h?.trend === "BULLISH" && tf15.trend !== "BEARISH") {
      side = "LONG";
      setupType = "TREND_CONTINUATION";
    } else if (tf4h?.trend === "BEARISH" && tf1h?.trend === "BEARISH" && tf15.trend !== "BULLISH") {
      side = "SHORT";
      setupType = "TREND_CONTINUATION";
    }
  }
  if (!side && enabledEntryStyles.includes("SR_REJECTION")) {
    const nearSup = srZones.find(
      (z2) => z2.type === "SUPPORT" && currentPrice >= z2.priceLow && currentPrice <= z2.priceHigh * 1.006
    );
    const nearRes = srZones.find(
      (z2) => z2.type === "RESISTANCE" && currentPrice <= z2.priceHigh && currentPrice >= z2.priceLow * 0.994
    );
    if (nearSup && tf15.lastClosedCandleBullish) {
      side = "LONG";
      setupType = "SR_REJECTION";
    } else if (nearRes && !tf15.lastClosedCandleBullish) {
      side = "SHORT";
      setupType = "SR_REJECTION";
    }
  }
  if (!side || !setupType) return null;
  const dir = side === "LONG" ? 1 : -1;
  const atrRef = tf15.atr14 ?? currentPrice * 8e-3;
  const entryZoneHalf = atrRef * 0.2;
  const stopDist = Math.max(atrRef * 1.6, currentPrice * 45e-4);
  const stopLoss = Number((currentPrice - dir * stopDist).toFixed(currentPrice >= 100 ? 2 : 5));
  const tp1 = Number((currentPrice + dir * stopDist * 1.2).toFixed(currentPrice >= 100 ? 2 : 5));
  const tp2 = Number((currentPrice + dir * stopDist * 2).toFixed(currentPrice >= 100 ? 2 : 5));
  const tp3 = Number((currentPrice + dir * stopDist * 3.2).toFixed(currentPrice >= 100 ? 2 : 5));
  const riskRewardTp1 = 1.2;
  const riskRewardTp2 = 2;
  const riskRewardTp3 = 3.2;
  const zoneBucket = Math.round(currentPrice / Math.max(atrRef * 0.8, 1e-6));
  const dedupKey = `${symbol}:${side}:${setupType}:${zoneBucket}`;
  const weightSum = Object.values(weights).reduce((a, b) => a + b, 0) || 100;
  const mkFactor = (key, label, rawScore, available, detail) => {
    const w = weights[key];
    const score = available ? clamp2(rawScore) : 0;
    const weightedPoints = available ? score / 100 * (w / weightSum) * 100 : 0;
    return { key, label, weight: w, rawScore: score, weightedPoints: Number(weightedPoints.toFixed(2)), available, detail };
  };
  let htfRaw = 40;
  if (tf4h && tf1h) {
    const h4Match = side === "LONG" && tf4h.trend === "BULLISH" || side === "SHORT" && tf4h.trend === "BEARISH";
    const h1Match = side === "LONG" && tf1h.trend === "BULLISH" || side === "SHORT" && tf1h.trend === "BEARISH";
    const h4Opp = side === "LONG" && tf4h.trend === "BEARISH" || side === "SHORT" && tf4h.trend === "BULLISH";
    if (h4Match && h1Match) htfRaw = 95;
    else if (h4Match || h1Match) htfRaw = 70;
    else if (h4Opp) htfRaw = 20;
    else htfRaw = 50;
  }
  const fHtf = mkFactor(
    "htfStructure",
    "Higher-Timeframe Structure",
    htfRaw,
    Boolean(tf4h || tf1h),
    `4H: ${tf4h?.trend ?? "UNAVAIL"} \xB7 1H: ${tf1h?.trend ?? "UNAVAIL"}`
  );
  const nearestZone = srZones.find(
    (z2) => side === "LONG" ? z2.type === "SUPPORT" && currentPrice - z2.priceHigh <= atrRef * 2.5 : z2.type === "RESISTANCE" && z2.priceLow - currentPrice <= atrRef * 2.5
  );
  const srRaw = nearestZone ? Math.min(100, nearestZone.strength + (nearestZone.tier === "PRIMARY" ? 10 : 0)) : 40;
  const fSr = mkFactor(
    "supportResistance",
    "Support / Resistance Zone",
    srRaw,
    srZones.length > 0,
    nearestZone ? `${nearestZone.tier} ${nearestZone.timeframe.toUpperCase()} zone (${nearestZone.strength}/100)` : "No close S/R band"
  );
  const alignedSweep = smc.sweeps.find(
    (sw) => side === "LONG" && sw.side === "SSL_SWEEP" || side === "SHORT" && sw.side === "BSL_SWEEP"
  );
  const liqRaw = alignedSweep ? 92 : breakout.classification.startsWith("LIQUIDITY_GRAB") ? 85 : smc.equalHighs.length > 0 || smc.equalLows.length > 0 ? 55 : 35;
  const fLiq = mkFactor(
    "liquiditySweep",
    "Liquidity Sweep Evidence",
    liqRaw,
    true,
    alignedSweep ? `Confirmed ${alignedSweep.side} at ${alignedSweep.level.toFixed(4)}` : "No recent opposing sweep confirmed"
  );
  let boRaw = 45;
  if (side === "LONG" && (breakout.classification === "BREAKOUT_RETEST_BULL" || breakout.classification === "CONFIRMED_BULLISH_BREAKOUT") || side === "SHORT" && (breakout.classification === "BREAKOUT_RETEST_BEAR" || breakout.classification === "CONFIRMED_BEARISH_BREAKDOWN")) {
    boRaw = breakout.rvolConfirmed && breakout.atrExpanded ? 92 : 74;
  } else if (side === "LONG" && breakout.classification === "FAILED_BREAKDOWN" || side === "SHORT" && breakout.classification === "FAILED_BREAKOUT") {
    boRaw = 80;
  }
  const fBo = mkFactor("breakoutFakeout", "Breakout / Fakeout", boRaw, true, breakout.rationale);
  const alignedFvg = smc.fvgs.some((f) => side === "LONG" ? f.type === "BULLISH_FVG" : f.type === "BEARISH_FVG");
  const alignedOb = smc.orderBlocks.some((o) => side === "LONG" ? o.type === "BULLISH_OB" : o.type === "BEARISH_OB");
  const zoneFav = smc.dealingRange && (side === "LONG" && smc.dealingRange.currentZone === "DISCOUNT" || side === "SHORT" && smc.dealingRange.currentZone === "PREMIUM");
  let smcRaw = 35;
  if (alignedFvg) smcRaw += 22;
  if (alignedOb) smcRaw += 18;
  if (zoneFav) smcRaw += 20;
  if (smc.displacementDetected === (side === "LONG" ? "BULLISH" : "BEARISH")) smcRaw += 12;
  const fSmc = mkFactor(
    "smcConfluence",
    "SMC Confluence",
    smcRaw,
    smc.dealingRange !== null,
    `Zone: ${smc.dealingRange?.currentZone ?? "N/A"} \xB7 FVG: ${alignedFvg ? "Yes" : "No"} \xB7 OB: ${alignedOb ? "Yes" : "No"}`
  );
  let derivRaw = 50;
  if (derivatives.available && derivatives.fundingRate !== null) {
    const fr = derivatives.fundingRate * 100;
    const crowdedAgainst = side === "LONG" && fr >= 0.04 || side === "SHORT" && fr <= -0.03;
    const tailwind = side === "LONG" && fr < 0 || side === "SHORT" && fr > 0.015;
    derivRaw = crowdedAgainst ? 20 : tailwind ? 88 : 68;
    if (side === "LONG" && derivatives.priceOiDivergence === "BULLISH_ACCUMULATION" || side === "SHORT" && derivatives.priceOiDivergence === "BEARISH_DISTRIBUTION") {
      derivRaw = Math.min(100, derivRaw + 12);
    }
  }
  const fDeriv = mkFactor(
    "fundingOi",
    "Funding & Open Interest",
    derivRaw,
    derivatives.available,
    derivatives.available ? `Funding ${(derivatives.fundingRate * 100).toFixed(4)}% \xB7 OI div: ${derivatives.priceOiDivergence}` : "Derivatives DATA UNAVAILABLE"
  );
  let volRaw = 45;
  if (orderFlow.available && orderFlow.takerBuyRatio !== null) {
    const aligned = side === "LONG" && orderFlow.aggressiveBias === "AGGRESSIVE_BUY" || side === "SHORT" && orderFlow.aggressiveBias === "AGGRESSIVE_SELL";
    const opposed = side === "LONG" && orderFlow.aggressiveBias === "AGGRESSIVE_SELL" || side === "SHORT" && orderFlow.aggressiveBias === "AGGRESSIVE_BUY";
    volRaw = aligned ? 86 : opposed ? 24 : 55;
    if ((tf15.relativeVolume ?? 0) >= 1.25) volRaw = Math.min(100, volRaw + 12);
  }
  const fVol = mkFactor(
    "volumeTakerFlow",
    "Volume & Taker Flow",
    volRaw,
    orderFlow.available,
    `Taker buy ${orderFlow.takerBuyRatio !== null ? `${(orderFlow.takerBuyRatio * 100).toFixed(1)}%` : "N/A"} \xB7 RVOL ${tf15.relativeVolume?.toFixed(2) ?? "N/A"}x`
  );
  const m5Match = !tf5 || (side === "LONG" ? tf5.lastClosedCandleBullish : !tf5.lastClosedCandleBullish);
  const rsiOk = tf15.rsi14 !== null && (side === "LONG" && tf15.rsi14 >= 42 && tf15.rsi14 <= 72 || side === "SHORT" && tf15.rsi14 <= 58 && tf15.rsi14 >= 28);
  const macdOk = tf15.macdHistogramDelta !== null && (side === "LONG" && tf15.macdHistogramDelta > 0 || side === "SHORT" && tf15.macdHistogramDelta < 0);
  let entryRaw = 40;
  if (m5Match) entryRaw += 22;
  if (rsiOk) entryRaw += 20;
  if (macdOk) entryRaw += 18;
  const fEntry = mkFactor(
    "entryConfirmation",
    "Entry Confirmation (15M/5M)",
    entryRaw,
    true,
    `5M close: ${m5Match ? "aligned" : "opposed"} \xB7 RSI ${tf15.rsi14?.toFixed(1) ?? "N/A"}`
  );
  const btcAligned = context.btc.available && (side === "LONG" ? context.btc.intradayTrend !== "BEARISH" : context.btc.intradayTrend !== "BULLISH");
  const ethAligned = context.eth.available && (side === "LONG" ? context.eth.intradayTrend !== "BEARISH" : context.eth.intradayTrend !== "BULLISH");
  const alignRaw = btcAligned && ethAligned ? 92 : btcAligned || ethAligned ? 60 : 25;
  const fCtx = mkFactor(
    "btcEthAlignment",
    "BTC & ETH Alignment",
    alignRaw,
    context.btc.available || context.eth.available,
    `BTC ${context.btc.intradayTrend} / ETH ${context.eth.intradayTrend}`
  );
  const imb = orderFlow.orderBook?.imbalance ?? null;
  let bookRaw = 50;
  if (imb !== null) {
    bookRaw = side === "LONG" ? clamp2(50 + imb * 60) : clamp2(50 - imb * 60);
  }
  const fBook = mkFactor(
    "orderBookImbalance",
    "Order-Book Imbalance",
    bookRaw,
    imb !== null,
    imb !== null ? `L2 imbalance ${(imb * 100).toFixed(1)}%` : "L2 book unavailable"
  );
  const factors = [fHtf, fSr, fLiq, fBo, fSmc, fDeriv, fVol, fEntry, fCtx, fBook];
  const confluenceScore = Math.round(factors.reduce((s, f) => s + f.weightedPoints, 0));
  const spreadBps = orderFlow.orderBook?.spreadBps ?? null;
  const fundingAbsPct = derivatives.fundingRate !== null ? Math.abs(derivatives.fundingRate * 100) : null;
  const isDuplicate = existingActiveDedupKeys.includes(dedupKey);
  const htfHardConflict = side === "LONG" && tf4h?.trend === "BEARISH" && tf1h?.trend === "BEARISH" || side === "SHORT" && tf4h?.trend === "BULLISH" && tf1h?.trend === "BULLISH";
  const mandatoryGates = [
    {
      id: "freshness",
      label: "Data freshness (no stale lock)",
      passed: !staleLocked,
      reason: staleLocked ? "Blocked: exchange data stale or disconnected." : "Exchange feed fresh."
    },
    {
      id: "closed-candle",
      label: "Closed-candle confirmation",
      passed: tf15.candleCount >= 25,
      reason: `Evaluated on ${tf15.candleCount} closed 15M candles.`
    },
    {
      id: "htf-align",
      label: "No hard HTF opposition",
      passed: !htfHardConflict,
      reason: htfHardConflict ? `Both 4H and 1H oppose ${side}.` : "4H/1H context permits setup."
    },
    {
      id: "rr",
      label: "Minimum Risk/Reward",
      passed: riskRewardTp2 >= risk.minRiskReward,
      reason: `TP2 R:R ${riskRewardTp2.toFixed(1)} vs min ${risk.minRiskReward.toFixed(1)}.`
    },
    {
      id: "spread",
      label: "Spread filter",
      passed: spreadBps === null || spreadBps <= risk.maxSpreadBpsForEntry,
      reason: spreadBps === null ? "Spread unavailable (not blocking)." : `${spreadBps.toFixed(2)} bps vs max ${risk.maxSpreadBpsForEntry} bps.`
    },
    {
      id: "volatility",
      label: "Volatility circuit breaker",
      passed: !(risk.blockExtremeVolatility && tf15.volatilityRegime === "EXTREME"),
      reason: `Regime: ${tf15.volatilityRegime}.`
    },
    {
      id: "choppy",
      label: "Choppy-market filter",
      passed: !(risk.blockChoppyMarket && tf15.trend === "RANGING" && (tf15.adx14 ?? 20) < 14),
      reason: `ADX(14): ${tf15.adx14?.toFixed(1) ?? "N/A"}.`
    },
    {
      id: "funding",
      label: "Funding-risk filter",
      passed: fundingAbsPct === null || fundingAbsPct <= risk.maxFundingAbsPct,
      reason: fundingAbsPct === null ? "Funding unavailable." : `|Funding| ${fundingAbsPct.toFixed(4)}% vs max ${risk.maxFundingAbsPct}%.`
    },
    {
      id: "event-pause",
      label: "Event-risk pause clear",
      passed: !risk.eventRiskPause,
      reason: risk.eventRiskPause ? "Manual event-risk pause is active." : "No event-risk pause active."
    },
    {
      id: "dedup",
      label: "No duplicate active setup",
      passed: !isDuplicate,
      reason: isDuplicate ? "Matching active signal already exists." : "Unique setup zone."
    }
  ];
  const allMandatoryPassed = mandatoryGates.every((g) => g.passed);
  let qualityTier = "REJECTED";
  let status = "CANCELLED";
  if (!allMandatoryPassed || confluenceScore < 70) {
    qualityTier = "REJECTED";
    status = "CANCELLED";
  } else if (confluenceScore >= 90) {
    qualityTier = "HIGHEST_QUALITY";
    status = "CONFIRMED";
  } else if (confluenceScore >= 80) {
    qualityTier = "HIGH_QUALITY";
    status = "CONFIRMED";
  } else {
    qualityTier = "WATCHLIST";
    status = "WATCHING";
  }
  const supportingEvidence = factors.filter((f) => f.available && f.rawScore >= 65).map((f) => `${f.label}: ${f.detail} (${f.rawScore}/100)`);
  const failedOrMissingEvidence = [
    ...mandatoryGates.filter((g) => !g.passed).map((g) => `GATE FAIL \u2014 ${g.label}: ${g.reason}`),
    ...factors.filter((f) => !f.available || f.rawScore < 45).map((f) => `${f.label}: ${f.detail}`)
  ];
  const now = Date.now();
  return {
    id: `sig_${symbol}_${side}_${now}`,
    dedupKey,
    symbol,
    side,
    status,
    setupType,
    timeframe: "15m",
    createdAt: now,
    exchangeDataTimestamp: exchangeEventTime,
    expiryAt: now + signalExpiryMinutes * 60 * 1e3,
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
    timeframeAlignment: `4H ${tf4h?.trend ?? "N/A"} \xB7 1H ${tf1h?.trend ?? "N/A"} \xB7 15M ${tf15.trend} \xB7 5M ${tf5?.trend ?? "N/A"}`,
    regime: tf15.volatilityRegime,
    supportingEvidence,
    failedOrMissingEvidence,
    invalidationConditions: [
      `15M candle close beyond stop-loss ${stopLoss}`,
      `Confirmed opposite CHoCH on 15M or 1H`
    ],
    expiryCondition: `Expires after ${signalExpiryMinutes} min (${new Date(now + signalExpiryMinutes * 60 * 1e3).toISOString().slice(11, 16)} UTC) if unexecuted.`,
    mandatoryGates,
    allMandatoryPassed,
    factors,
    disclaimer: "Confluence score is a transparent rule-based index \u2014 never a statistically calibrated probability of winning."
  };
}

// src/server/newsService.ts
var ALLOWED_FEEDS = [
  { name: "CoinDesk", url: "https://www.coindesk.com/arc/outboundfeeds/rss/", verification: "VERIFIED_FEED" },
  { name: "Cointelegraph", url: "https://cointelegraph.com/rss", verification: "VERIFIED_FEED" },
  { name: "Decrypt", url: "https://decrypt.co/feed", verification: "EXTERNAL_REPORT" }
];
var ASSET_KEYWORDS = [
  { symbol: "BTC", terms: ["bitcoin", " btc ", "btc/", "btc-"] },
  { symbol: "ETH", terms: ["ethereum", "ether ", " eth ", "eth/"] },
  { symbol: "SOL", terms: ["solana", " sol "] },
  { symbol: "BNB", terms: ["binance coin", " bnb ", "bnb chain"] },
  { symbol: "XRP", terms: ["ripple", " xrp "] },
  { symbol: "DOGE", terms: ["dogecoin", "doge "] },
  { symbol: "ADA", terms: ["cardano", " ada "] },
  { symbol: "AVAX", terms: ["avalanche", "avax"] },
  { symbol: "LINK", terms: ["chainlink", " link "] },
  { symbol: "ARB", terms: ["arbitrum"] },
  { symbol: "OP", terms: ["optimism"] },
  { symbol: "SUI", terms: [" sui "] }
];
function stripCdataAndTags(raw) {
  return raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/\s+/g, " ").trim();
}
function safeHttpsUrl(raw) {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "https:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}
function classifyCategory(title) {
  const t = title.toLowerCase();
  if (/hack|exploit|breach|drain|attack|stolen|vulnerability/.test(t)) {
    return { category: "SECURITY_INCIDENT", relevance: "HIGH" };
  }
  if (/outage|halt|downtime|paused withdrawals|network down/.test(t)) {
    return { category: "NETWORK_OUTAGE", relevance: "HIGH" };
  }
  if (/delist|listing|lists |binance announces|exchange announcement/.test(t)) {
    return { category: "LISTING_DELISTING", relevance: "HIGH" };
  }
  if (/token unlock|vesting/.test(t)) {
    return { category: "TOKEN_UNLOCK", relevance: "MEDIUM" };
  }
  if (/sec |cftc|fomc|fed |cpi|interest rate|inflation|etf|lawsuit|regulat|ban /.test(t)) {
    return { category: /fomc|fed |cpi|sec |etf/.test(t) ? "MACRO" : "REGULATORY", relevance: "HIGH" };
  }
  if (/upgrade|mainnet|fork|protocol|airdrop|governance/.test(t)) {
    return { category: "PROTOCOL", relevance: "MEDIUM" };
  }
  if (/binance|coinbase|bybit|okx|kraken/.test(t)) {
    return { category: "EXCHANGE_ANNOUNCEMENT", relevance: "MEDIUM" };
  }
  return { category: "MARKET_NEWS", relevance: "LOW" };
}
function detectAssets(title) {
  const padded = ` ${title.toLowerCase()} `;
  const found = [];
  for (const entry of ASSET_KEYWORDS) {
    if (entry.terms.some((term) => padded.includes(term))) {
      found.push(entry.symbol);
    }
  }
  return found.length > 0 ? found : ["MARKET"];
}
function parseRssItems(xml, source, verification) {
  const items = [];
  const matches = xml.match(/<item\b[\s\S]*?<\/item>/gi) ?? [];
  for (const block of matches.slice(0, 12)) {
    const titleMatch = block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
    const linkMatch = block.match(/<link\b[^>]*>([\s\S]*?)<\/link>/i);
    const pubMatch = block.match(/<pubDate\b[^>]*>([\s\S]*?)<\/pubDate>/i);
    if (!titleMatch || !linkMatch) continue;
    const title = stripCdataAndTags(titleMatch[1]).slice(0, 220);
    const url = safeHttpsUrl(stripCdataAndTags(linkMatch[1]));
    if (!title || !url) continue;
    const pubRaw = pubMatch ? stripCdataAndTags(pubMatch[1]) : "";
    const pubMs = pubRaw ? Date.parse(pubRaw) : NaN;
    const publishedAt = Number.isFinite(pubMs) ? new Date(pubMs).toISOString() : (/* @__PURE__ */ new Date()).toISOString();
    const { category, relevance } = classifyCategory(title);
    const affectedAssets = detectAssets(title);
    items.push({
      id: `${source.toLowerCase()}-${Math.abs(hashStr(url))}`,
      title,
      source,
      url,
      publishedAt,
      eventTimestamp: null,
      affectedAssets,
      category,
      relevance,
      verificationStatus: verification
    });
  }
  return items;
}
function hashStr(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = (h << 5) - h + s.charCodeAt(i) | 0;
  }
  return h;
}
var NewsIntelligenceService = class {
  constructor() {
    this.cache = null;
    this.ttlMs = 3 * 60 * 1e3;
  }
  async fetchSnapshot(symbol) {
    if (!this.cache || Date.now() - this.cache.ts > this.ttlMs) {
      const sourcesChecked = [];
      const unavailableSources = [];
      const allItems = [];
      await Promise.allSettled(
        ALLOWED_FEEDS.map(async (feed) => {
          sourcesChecked.push(feed.name);
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 5e3);
          try {
            const res = await fetch(feed.url, {
              signal: controller.signal,
              headers: { "User-Agent": "NEXUS-Futures-Terminal/2.0" }
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const text = await res.text();
            const parsed = parseRssItems(text, feed.name, feed.verification);
            if (parsed.length === 0) throw new Error("Empty feed");
            allItems.push(...parsed);
          } catch {
            unavailableSources.push(feed.name);
          } finally {
            clearTimeout(timer);
          }
        })
      );
      const seen = /* @__PURE__ */ new Set();
      const deduped = allItems.filter((it) => {
        if (seen.has(it.url)) return false;
        seen.add(it.url);
        return true;
      }).sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt)).slice(0, 30);
      const recentCutoff = Date.now() - 6 * 3600 * 1e3;
      const highRiskRecent = deduped.filter(
        (it) => Date.parse(it.publishedAt) >= recentCutoff && it.relevance === "HIGH" && (it.category === "SECURITY_INCIDENT" || it.category === "NETWORK_OUTAGE" || it.category === "MACRO" || it.category === "REGULATORY")
      );
      const snap = {
        available: deduped.length > 0,
        items: deduped,
        sourcesChecked,
        unavailableSources,
        fetchedAt: Date.now(),
        eventRiskFlag: highRiskRecent.length > 0,
        eventRiskNote: deduped.length === 0 ? "DATA UNAVAILABLE \u2014 No live RSS news sources could be reached from this host." : highRiskRecent.length > 0 ? `${highRiskRecent.length} high-relevance macro/regulatory/security item(s) published in the last 6h.` : "No high-impact macro/security/outage alert detected in recent verified feeds."
      };
      this.cache = { data: snap, ts: Date.now() };
    }
    const base = this.cache.data;
    if (!symbol) return base;
    const baseAsset = symbol.toUpperCase().replace(/USDT$|BUSD$|USDC$/, "");
    const relevant = base.items.filter(
      (it) => it.affectedAssets.includes(baseAsset) || it.relevance === "HIGH" || it.affectedAssets.includes("MARKET")
    );
    return {
      ...base,
      items: relevant.length > 0 ? relevant : base.items
    };
  }
};

// src/server/scannerService.ts
var TerminalOrchestrator = class {
  constructor(ingestion2, newsService = new NewsIntelligenceService()) {
    this.contextCache = null;
    this.scannerCache = null;
    this.tradeTimelines = /* @__PURE__ */ new Map();
    this.forwardObservationsCount = 0;
    this.ingestion = ingestion2;
    this.newsService = newsService;
  }
  async getNewsSnapshot(symbol) {
    return this.newsService.fetchSnapshot(symbol);
  }
  getLastEligibleCount() {
    return this.scannerCache?.eligibleCount ?? 0;
  }
  async runScanner(filters) {
    if (this.scannerCache && Date.now() - this.scannerCache.ts < 18e3) {
      return {
        rows: this.scannerCache.rows,
        totalUniverse: this.scannerCache.totalUniverse,
        eligibleCount: this.scannerCache.eligibleCount,
        updatedAt: this.scannerCache.ts
      };
    }
    const metaMap = await this.ingestion.ensureExchangeInfo();
    const { tickers, premiums } = await this.ingestion.refreshBatchMarketData();
    const excluded = new Set(filters.excludedSymbols.map((s) => s.toUpperCase()));
    const candidates = [];
    for (const [symbol, ticker] of tickers.entries()) {
      const meta = metaMap.get(symbol);
      if (filters.onlyPerpetualTrading && (!meta || meta.status !== "TRADING" || meta.contractType !== "PERPETUAL")) {
        continue;
      }
      if (excluded.has(symbol)) continue;
      const quoteVol = Number(ticker.quoteVolume);
      const price = Number(ticker.lastPrice);
      if (!Number.isFinite(quoteVol) || !Number.isFinite(price) || price <= 0) continue;
      if (quoteVol < filters.minVolume24hUsd) continue;
      candidates.push({
        symbol,
        quoteVol,
        price,
        changePct24h: Number(ticker.priceChangePercent) || 0,
        closeTime: ticker.closeTime || Date.now()
      });
    }
    candidates.sort((a, b) => b.quoteVol - a.quoteVol);
    const topSlice = candidates.slice(0, 14);
    const now = Date.now();
    const rowsSettled = await Promise.allSettled(
      topSlice.map(async (c) => {
        const [book, klines15] = await Promise.all([
          this.ingestion.fetchOrderBook(c.symbol, 10).catch(() => null),
          this.ingestion.fetchKlines(c.symbol, "15m", 65).catch(() => [])
        ]);
        const prem = premiums.get(c.symbol);
        const markPrice = prem ? Number(prem.markPrice) : null;
        const fundingRate = prem ? Number(prem.lastFundingRate) : null;
        const depthUsd = book ? book.bidDepthUsd + book.askDepthUsd : null;
        const spreadBps = book?.spreadBps ?? null;
        const tf15 = klines15.length >= 25 ? analyzeTimeframe(klines15, "15m") : null;
        let filterReason;
        if (spreadBps !== null && spreadBps > filters.maxSpreadBps) {
          filterReason = `Spread ${spreadBps.toFixed(1)} bps > max ${filters.maxSpreadBps}`;
        } else if (depthUsd !== null && depthUsd < filters.minLiquidityDepthUsd) {
          filterReason = `Depth $${Math.round(depthUsd)} < min $${filters.minLiquidityDepthUsd}`;
        } else if (tf15?.atrPct !== null && tf15?.atrPct !== void 0 && tf15.atrPct < filters.minVolatilityPct) {
          filterReason = `Volatility ${tf15.atrPct.toFixed(2)}% < min ${filters.minVolatilityPct}%`;
        }
        const trendDirection = tf15?.trend ?? "RANGING";
        const proposedSide = trendDirection === "BULLISH" ? "LONG" : trendDirection === "BEARISH" ? "SHORT" : null;
        let setupQuality = null;
        if (tf15) {
          let score = 40;
          if (tf15.trend !== "RANGING") score += 16;
          if (tf15.phase === "TREND_CONTINUATION") score += 12;
          else if (tf15.phase === "RANGE_EXPANSION") score += 6;
          if (tf15.adx14 !== null) {
            if (tf15.adx14 >= 28) score += 12;
            else if (tf15.adx14 >= 20) score += 6;
            else if (tf15.adx14 < 15) score -= 8;
          }
          if (tf15.relativeVolume !== null) {
            if (tf15.relativeVolume >= 1.5) score += 10;
            else if (tf15.relativeVolume >= 1.1) score += 5;
            else if (tf15.relativeVolume < 0.65) score -= 6;
          }
          if (spreadBps !== null) {
            if (spreadBps <= 2) score += 6;
            else if (spreadBps <= 5) score += 2;
            else if (spreadBps > filters.maxSpreadBps) score -= 12;
          }
          if (depthUsd !== null && depthUsd < filters.minLiquidityDepthUsd) score -= 12;
          if (tf15.volatilityRegime === "EXTREME") score -= 10;
          else if (tf15.volatilityRegime === "LOW_COMPRESSION") score -= 8;
          setupQuality = Math.max(0, Math.min(100, Math.round(score)));
        }
        return {
          symbol: c.symbol,
          price: c.price,
          markPrice,
          changePct24h: c.changePct24h,
          quoteVolume24h: c.quoteVol,
          spreadBps,
          depthUsd,
          fundingRate,
          openInterestUsd: null,
          relativeVolume: tf15?.relativeVolume ?? null,
          trendDirection,
          volatilityPct: tf15?.atrPct ?? null,
          volatilityRegime: tf15?.volatilityRegime ?? "NORMAL",
          setupQuality,
          signalStatus: filterReason ? "FILTERED" : tf15 && tf15.phase === "TREND_CONTINUATION" ? "WATCHING" : "NO_SETUP",
          filterReason,
          proposedSide,
          exchangeEventTime: c.closeTime,
          freshnessMs: Math.max(0, now - c.closeTime)
        };
      })
    );
    const rows = rowsSettled.flatMap((r) => r.status === "fulfilled" ? [r.value] : []);
    const totalUniverse = tickers.size;
    const eligibleCount = candidates.length;
    this.scannerCache = { rows, totalUniverse, eligibleCount, ts: now };
    return { rows, totalUniverse, eligibleCount, updatedAt: now };
  }
  async getBTCETHContext(symbolCandles15) {
    if (!this.contextCache || Date.now() - this.contextCache.ts > 2e4) {
      const { tickers } = await this.ingestion.refreshBatchMarketData();
      const [btc4h, btc15, eth4h, eth15] = await Promise.all([
        this.ingestion.fetchKlines("BTCUSDT", "4h", 80).catch(() => []),
        this.ingestion.fetchKlines("BTCUSDT", "15m", 80).catch(() => []),
        this.ingestion.fetchKlines("ETHUSDT", "4h", 80).catch(() => []),
        this.ingestion.fetchKlines("ETHUSDT", "15m", 80).catch(() => [])
      ]);
      const btcHtf = btc4h.length >= 25 ? analyzeTimeframe(btc4h, "4h") : null;
      const btcInt = btc15.length >= 25 ? analyzeTimeframe(btc15, "15m") : null;
      const ethHtf = eth4h.length >= 25 ? analyzeTimeframe(eth4h, "4h") : null;
      const ethInt = eth15.length >= 25 ? analyzeTimeframe(eth15, "15m") : null;
      const btcT = tickers.get("BTCUSDT");
      const ethT = tickers.get("ETHUSDT");
      const btcSup = btcHtf?.pivots.filter((p) => p.type === "LOW").slice(-1)[0]?.price ?? null;
      const btcRes = btcHtf?.pivots.filter((p) => p.type === "HIGH").slice(-1)[0]?.price ?? null;
      const ethSup = ethHtf?.pivots.filter((p) => p.type === "LOW").slice(-1)[0]?.price ?? null;
      const ethRes = ethHtf?.pivots.filter((p) => p.type === "HIGH").slice(-1)[0]?.price ?? null;
      const btcBull = btcHtf?.trend === "BULLISH" && btcInt?.trend !== "BEARISH";
      const btcBear = btcHtf?.trend === "BEARISH" && btcInt?.trend !== "BULLISH";
      const marketRegimeLabel = btcBull ? "Risk-on / Bullish context" : btcBear ? "Risk-off / Bearish context" : "Mixed / Transitional context";
      const ctx = {
        btc: {
          available: btc15.length > 0,
          price: btcT ? Number(btcT.lastPrice) : btc15[btc15.length - 1]?.close ?? null,
          changePct24h: btcT ? Number(btcT.priceChangePercent) : null,
          htfTrend: btcHtf?.trend ?? "RANGING",
          intradayTrend: btcInt?.trend ?? "RANGING",
          rsi14: btcInt?.rsi14 ?? null,
          volatilityRegime: btcInt?.volatilityRegime ?? "NORMAL",
          nearestSupport: btcSup,
          nearestResistance: btcRes
        },
        eth: {
          available: eth15.length > 0,
          price: ethT ? Number(ethT.lastPrice) : eth15[eth15.length - 1]?.close ?? null,
          changePct24h: ethT ? Number(ethT.priceChangePercent) : null,
          htfTrend: ethHtf?.trend ?? "RANGING",
          intradayTrend: ethInt?.trend ?? "RANGING",
          rsi14: ethInt?.rsi14 ?? null,
          volatilityRegime: ethInt?.volatilityRegime ?? "NORMAL",
          nearestSupport: ethSup,
          nearestResistance: ethRes
        },
        correlationWithSymbol: null,
        marketRegimeLabel,
        alignmentNote: `BTC 4H ${btcHtf?.trend ?? "N/A"} / 15M ${btcInt?.trend ?? "N/A"} \xB7 ETH 4H ${ethHtf?.trend ?? "N/A"} / 15M ${ethInt?.trend ?? "N/A"}. Context filter only, not a standalone prediction.`,
        updatedAt: Date.now()
      };
      this.contextCache = { data: ctx, ts: Date.now(), btc15Closes: btc15.map((c) => c.close) };
    }
    const corr = pearsonCorrelation(
      symbolCandles15.map((c) => c.close),
      this.contextCache.btc15Closes
    );
    return { ...this.contextCache.data, correlationWithSymbol: corr };
  }
  async buildSymbolWorkspace(symbol, settings, existingActiveDedupKeys = []) {
    const serverReceivedTime = Date.now();
    this.ingestion.subscribeActiveSymbol(symbol);
    const metaMap = await this.ingestion.ensureExchangeInfo();
    const meta = metaMap.get(symbol) ?? null;
    const swingBars = settings.swingLookbackBars ?? 3;
    const timeframes = ["4h", "1h", "15m", "5m"];
    const [tickerBatch, klines4h, klines1h, klines15m, klines5m, orderBook, aggTrades] = await Promise.all([
      this.ingestion.refreshBatchMarketData(),
      this.ingestion.fetchKlines(symbol, "4h", 180),
      this.ingestion.fetchKlines(symbol, "1h", 180),
      this.ingestion.fetchKlines(symbol, "15m", 200),
      this.ingestion.fetchKlines(symbol, "5m", 160),
      this.ingestion.fetchOrderBook(symbol, 20).catch(() => this.ingestion.getCachedOrderBook(symbol)),
      this.ingestion.fetchAggTrades(symbol, 120).catch(() => this.ingestion.getCachedTrades(symbol))
    ]);
    const ticker = tickerBatch.tickers.get(symbol);
    const currentPrice = ticker ? Number(ticker.lastPrice) : klines15m[klines15m.length - 1]?.close ?? null;
    const changePct24h = ticker ? Number(ticker.priceChangePercent) : null;
    const quoteVolume24h = ticker ? Number(ticker.quoteVolume) : null;
    const candles = {
      "4h": klines4h,
      "1h": klines1h,
      "15m": klines15m,
      "5m": klines5m
    };
    const mtf = {
      "4h": analyzeTimeframe(klines4h, "4h", swingBars, swingBars),
      "1h": analyzeTimeframe(klines1h, "1h", swingBars, swingBars),
      "15m": analyzeTimeframe(klines15m, "15m", swingBars, swingBars),
      "5m": analyzeTimeframe(klines5m, "5m", swingBars, swingBars)
    };
    const price1hAgo = klines15m.length >= 5 ? klines15m[klines15m.length - 5].close : currentPrice ?? 0;
    const priceChangePct1h = currentPrice && price1hAgo > 0 ? (currentPrice - price1hAgo) / price1hAgo * 100 : 0;
    const [derivatives, context, news] = await Promise.all([
      this.ingestion.fetchDerivativesMetrics(symbol, priceChangePct1h, currentPrice),
      this.getBTCETHContext(klines15m),
      this.newsService.fetchSnapshot(symbol)
    ]);
    const orderFlow = buildOrderFlowSummary(klines15m, orderBook ?? null);
    const orderFlowIntel = buildOrderFlowIntelligence({
      candles15m: klines15m,
      orderFlow,
      orderBook: orderBook ?? null,
      prevOrderBook: this.ingestion.getPreviousOrderBook(symbol),
      aggTrades: aggTrades ?? []
    });
    const srZones = detectSRZones(mtf, candles, currentPrice ?? 0);
    const breakout = evaluateBreakout(klines15m, mtf["15m"], srZones, orderFlow);
    const smc = analyzeSMC(klines15m, mtf["15m"]);
    const liquidations = this.ingestion.getLiquidationsForSymbol(symbol);
    const liquidationIntel = analyzeLiquidationIntel({
      currentPrice,
      liquidations,
      derivatives,
      orderFlow
    });
    const developingStructure = analyzeDevelopingStructure(klines15m, mtf["15m"], swingBars);
    const volumeProfile = computeVolumeProfile(klines15m, 24);
    const wyckoff = analyzeWyckoff(klines15m, mtf["15m"], mtf["1h"], "15m");
    const regime = classifyMarketRegime({
      mtf,
      orderFlow,
      derivatives,
      wyckoff,
      liquidationIntel,
      developing: developingStructure
    });
    const mlReadiness = evaluateMLReadiness(0, this.forwardObservationsCount);
    const health = this.ingestion.getDataHealth(settings.staleLockMs, this.getLastEligibleCount());
    const exchangeEventTime = orderBook?.exchangeEventTime ?? derivatives.exchangeEventTime ?? klines15m[klines15m.length - 1]?.closeTime ?? serverReceivedTime;
    const referenceTs = health.lastRestSuccessAt ?? health.lastWsMessageAt ?? exchangeEventTime;
    const freshnessMs = Math.max(0, serverReceivedTime - referenceTs);
    const signal = currentPrice !== null ? evaluateSignalCandidate({
      symbol,
      currentPrice,
      exchangeEventTime,
      staleLocked: health.staleDataLocked,
      mtf,
      srZones,
      breakout,
      smc,
      derivatives,
      orderFlow,
      context,
      weights: settings.weights,
      risk: settings.risk,
      enabledEntryStyles: settings.enabledEntryStyles,
      signalExpiryMinutes: settings.signalExpiryMinutes,
      existingActiveDedupKeys
    }) : null;
    return {
      symbol,
      meta,
      exchange: "Binance USD-M Futures",
      dataAvailable: currentPrice !== null && timeframes.some((tf) => candles[tf].length > 0),
      exchangeEventTime,
      serverReceivedTime,
      freshnessMs,
      staleLocked: health.staleDataLocked,
      price: currentPrice,
      changePct24h,
      quoteVolume24h,
      candles,
      mtf,
      srZones,
      breakout,
      smc,
      derivatives,
      orderFlow,
      liquidations,
      context,
      signal,
      intelligence: {
        developingStructure,
        wyckoff,
        volumeProfile,
        orderFlowIntel,
        liquidationIntel,
        regime,
        news,
        mlReadiness
      }
    };
  }
  async evaluateOpenTradesHealth(trades, settings) {
    if (trades.length === 0) return [];
    const results = [];
    const uniqueSymbols = [...new Set(trades.map((t) => t.symbol))];
    const workspaces = /* @__PURE__ */ new Map();
    await Promise.allSettled(
      uniqueSymbols.map(async (sym) => {
        const ws = await this.buildSymbolWorkspace(sym, settings);
        workspaces.set(sym, ws);
      })
    );
    for (const trade of trades) {
      const ws = workspaces.get(trade.symbol);
      if (!ws || !ws.dataAvailable || !ws.intelligence) continue;
      const priorTimeline = this.tradeTimelines.get(trade.id) ?? [];
      const snap = evaluateTradeHealth({
        trade,
        livePrice: ws.price,
        mtf: ws.mtf,
        srZones: ws.srZones,
        orderFlow: ws.orderFlow,
        orderFlowIntel: ws.intelligence.orderFlowIntel,
        derivatives: ws.derivatives,
        liquidationIntel: ws.intelligence.liquidationIntel,
        context: ws.context,
        relevantNews: ws.intelligence.news.items,
        exitPolicy: settings.exitPolicy,
        priorTimeline
      });
      this.tradeTimelines.set(trade.id, snap.timeline);
      this.forwardObservationsCount += 1;
      results.push(snap);
    }
    return results;
  }
};

// server.ts
var __filename = fileURLToPath(import.meta.url);
var __dirname = path.dirname(__filename);
var PORT = Number(process.env.PORT) || 3e3;
var app = express();
app.use(express.json({ limit: "128kb" }));
var ingestion = new BinanceFuturesIngestion();
var orchestrator = new TerminalOrchestrator(ingestion);
ingestion.start();
var activeServerSettings = DEFAULT_TERMINAL_SETTINGS;
app.get("/api/health", async (_req, res) => {
  try {
    const scan = await orchestrator.runScanner(activeServerSettings.scanner).catch(() => null);
    res.json(
      ingestion.getDataHealth(
        activeServerSettings.staleLockMs,
        scan?.eligibleCount ?? 0
      )
    );
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : "CONNECTION ERROR"
    });
  }
});
app.get("/api/scanner", async (_req, res) => {
  try {
    const data = await orchestrator.runScanner(activeServerSettings.scanner);
    res.json(data);
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : "DATA UNAVAILABLE: Binance USD-M Futures scanner unreachable."
    });
  }
});
app.get("/api/workspace", async (req, res) => {
  const parsed = futuresSymbolSchema.safeParse(req.query.symbol ?? "BTCUSDT");
  const symbol = parsed.success ? parsed.data : "BTCUSDT";
  const activeDedupRaw = typeof req.query.dedupKeys === "string" ? req.query.dedupKeys : "";
  const dedupKeys = activeDedupRaw ? activeDedupRaw.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 20) : [];
  try {
    const workspace = await orchestrator.buildSymbolWorkspace(symbol, activeServerSettings, dedupKeys);
    res.json(workspace);
  } catch (err) {
    res.status(502).json({
      dataAvailable: false,
      error: err instanceof Error ? err.message : `CONNECTION ERROR: unable to load ${symbol} from Binance USD-M Futures.`
    });
  }
});
app.get("/api/news", async (req, res) => {
  const rawSym = typeof req.query.symbol === "string" ? req.query.symbol.trim().toUpperCase() : void 0;
  const sym = rawSym && /^[A-Z0-9]{4,20}$/.test(rawSym) ? rawSym : void 0;
  try {
    const news = await orchestrator.getNewsSnapshot(sym);
    res.json(news);
  } catch (err) {
    res.status(502).json({
      available: false,
      items: [],
      sourcesChecked: [],
      unavailableSources: ["RSS Feeds"],
      fetchedAt: Date.now(),
      eventRiskFlag: false,
      eventRiskNote: err instanceof Error ? err.message : "DATA UNAVAILABLE"
    });
  }
});
app.post("/api/trade-health", async (req, res) => {
  const parsed = tradeHealthRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid trade-health payload", details: parsed.error.issues });
    return;
  }
  try {
    const snapshots = await orchestrator.evaluateOpenTradesHealth(parsed.data.trades, activeServerSettings);
    const totalObs = snapshots.reduce((s, x) => s + x.timeline.length, 0);
    const mlReadiness = evaluateMLReadiness(parsed.data.verifiedClosedTradesCount ?? 0, totalObs);
    res.json({ snapshots, mlReadiness, evaluatedAt: Date.now() });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : "Unable to evaluate live trade health."
    });
  }
});
app.post("/api/settings/sync", (req, res) => {
  const parsed = terminalSettingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid settings payload", details: parsed.error.issues });
    return;
  }
  activeServerSettings = parsed.data;
  res.json({ ok: true });
});
async function bootstrap() {
  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: "/ws/terminal" });
  const clients = /* @__PURE__ */ new Map();
  wss.on("connection", (ws) => {
    clients.set(ws, { symbol: "BTCUSDT" });
    ws.on("message", async (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.type === "subscribe") {
          const parsed = futuresSymbolSchema.safeParse(msg.symbol ?? "BTCUSDT");
          const symbol = parsed.success ? parsed.data : "BTCUSDT";
          clients.set(ws, { symbol });
          ingestion.subscribeActiveSymbol(symbol);
          const [workspace, health] = await Promise.all([
            orchestrator.buildSymbolWorkspace(symbol, activeServerSettings),
            Promise.resolve(
              ingestion.getDataHealth(activeServerSettings.staleLockMs, orchestrator.getLastEligibleCount())
            )
          ]);
          if (ws.readyState === WebSocket2.OPEN) {
            ws.send(JSON.stringify({ type: "workspace", data: workspace, health }));
          }
        }
      } catch (err) {
        if (ws.readyState === WebSocket2.OPEN) {
          ws.send(
            JSON.stringify({
              type: "error",
              error: err instanceof Error ? err.message : "CONNECTION ERROR"
            })
          );
        }
      }
    });
    ws.on("close", () => {
      clients.delete(ws);
    });
  });
  setInterval(async () => {
    if (clients.size === 0) return;
    const bySymbol = /* @__PURE__ */ new Map();
    for (const [ws, state] of clients.entries()) {
      if (ws.readyState !== WebSocket2.OPEN) continue;
      const arr = bySymbol.get(state.symbol) ?? [];
      arr.push(ws);
      bySymbol.set(state.symbol, arr);
    }
    for (const [symbol, sockets] of bySymbol.entries()) {
      try {
        const workspace = await orchestrator.buildSymbolWorkspace(symbol, activeServerSettings);
        const health = ingestion.getDataHealth(
          activeServerSettings.staleLockMs,
          orchestrator.getLastEligibleCount()
        );
        const msg = JSON.stringify({ type: "workspace", data: workspace, health });
        for (const ws of sockets) {
          if (ws.readyState === WebSocket2.OPEN) ws.send(msg);
        }
      } catch (err) {
        const msg = JSON.stringify({
          type: "error",
          error: err instanceof Error ? err.message : "DATA UNAVAILABLE"
        });
        for (const ws of sockets) {
          if (ws.readyState === WebSocket2.OPEN) ws.send(msg);
        }
      }
    }
  }, 1e4);
  if (process.env.NODE_ENV === "production") {
    const distPath = path.resolve(__dirname, "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: "spa"
    });
    app.use(vite.middlewares);
  }
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`NEXUS Futures Terminal server running on http://localhost:${PORT}`);
  });
}
bootstrap().catch((err) => {
  console.error("Fatal server error:", err);
  process.exit(1);
});
