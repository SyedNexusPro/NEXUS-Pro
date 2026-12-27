import WebSocket from 'ws';
import type {
  AggTrade,
  ConnectionState,
  DataHealthSnapshot,
  DerivativesMetrics,
  FuturesCandle,
  FuturesSymbolMeta,
  FuturesTimeframe,
  LiquidationPrint,
  OrderBookData,
} from '../shared/types';

const FAPI_BASE = 'https://fapi.binance.com';
const FSTREAM_WS = 'wss://fstream.binance.com';

interface RawTicker24h {
  symbol: string;
  lastPrice: string;
  priceChangePercent: string;
  quoteVolume: string;
  closeTime: number;
}

interface RawPremiumIndex {
  symbol: string;
  markPrice: string;
  indexPrice: string;
  lastFundingRate: string;
  nextFundingTime: number;
  time: number;
}

export class BinanceFuturesIngestion {
  private symbolsMeta = new Map<string, FuturesSymbolMeta>();
  private lastMetaSyncAt = 0;

  private tickers24h = new Map<string, RawTicker24h>();
  private premiumMap = new Map<string, RawPremiumIndex>();
  private lastBatchScanAt = 0;

  private activeSymbol = 'BTCUSDT';
  private marketWs: WebSocket | null = null;
  private liqWs: WebSocket | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private liqReconnectTimer: NodeJS.Timeout | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;

  private restStatus: ConnectionState = 'DISCONNECTED';
  private wsStatus: ConnectionState = 'DISCONNECTED';
  private liqWsStatus: ConnectionState = 'DISCONNECTED';
  private reconnectAttempts = 0;
  private lastRestSuccessAt: number | null = null;
  private lastWsMessageAt: number | null = null;
  private lastExchangeEventTime: number | null = null;
  private clockSkewMs: number | null = null;
  private rateLimitUsedWeight1m: number | null = null;
  private driftWarning: string | null = null;

  private latestBook = new Map<string, OrderBookData>();
  private prevBook = new Map<string, OrderBookData>();
  private latestMark = new Map<string, { markPrice: number; indexPrice: number; fundingRate: number; nextFundingTime: number; ts: number }>();
  private latestCandles = new Map<string, FuturesCandle[]>(); // key: SYMBOL:tf
  private recentTrades = new Map<string, AggTrade[]>();
  private seenTradeIds = new Set<string>();
  private liquidations: LiquidationPrint[] = [];
  private seenLiqIds = new Set<string>();

  private events: DataHealthSnapshot['recentEvents'] = [];
  private errors: DataHealthSnapshot['serverErrors'] = [];
  private onLiveTick?: (symbol: string) => void;

  private recordEvent(level: 'INFO' | 'WARN' | 'ERROR', category: string, message: string) {
    this.events.unshift({
      id: `dq-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: Date.now(),
      level,
      category,
      message,
    });
    if (this.events.length > 80) this.events.length = 80;
  }

  private recordError(endpoint: string, message: string) {
    this.errors.unshift({
      id: `err-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: Date.now(),
      endpoint,
      message,
    });
    if (this.errors.length > 40) this.errors.length = 40;
    this.recordEvent('ERROR', 'REST', `${endpoint}: ${message}`);
  }

  setOnLiveTick(cb: (symbol: string) => void) {
    this.onLiveTick = cb;
  }

  private async fapiGet<T>(path: string, timeoutMs = 8000): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${FAPI_BASE}${path}`, {
        signal: controller.signal,
        headers: { 'User-Agent': 'NEXUS-Futures-Terminal/2.0' },
      });
      const weightHeader = res.headers.get('x-mbx-used-weight-1m');
      if (weightHeader) {
        const w = Number(weightHeader);
        if (Number.isFinite(w)) this.rateLimitUsedWeight1m = w;
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as T;
      this.restStatus = 'CONNECTED';
      this.lastRestSuccessAt = Date.now();
      return data;
    } catch (err) {
      this.restStatus = 'ERROR';
      const msg = err instanceof Error ? err.message : 'Network error';
      this.recordError(path.split('?')[0], msg);
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async ensureExchangeInfo(force = false): Promise<Map<string, FuturesSymbolMeta>> {
    if (!force && this.symbolsMeta.size > 0 && Date.now() - this.lastMetaSyncAt < 15 * 60 * 1000) {
      return this.symbolsMeta;
    }
    const raw = await this.fapiGet<{
      serverTime: number;
      symbols: {
        symbol: string;
        baseAsset: string;
        quoteAsset: string;
        status: string;
        contractType: string;
        pricePrecision: number;
        quantityPrecision: number;
        filters: { filterType: string; tickSize?: string; stepSize?: string; minQty?: string; notional?: string }[];
      }[];
    }>('/fapi/v1/exchangeInfo');

    if (raw.serverTime) {
      this.clockSkewMs = Date.now() - raw.serverTime;
    }

    const next = new Map<string, FuturesSymbolMeta>();
    for (const s of raw.symbols ?? []) {
      if (s.quoteAsset !== 'USDT' || s.contractType !== 'PERPETUAL') continue;
      const priceFilter = s.filters.find((f) => f.filterType === 'PRICE_FILTER');
      const lotFilter = s.filters.find((f) => f.filterType === 'LOT_SIZE');
      const minNotionalFilter = s.filters.find((f) => f.filterType === 'MIN_NOTIONAL');
      next.set(s.symbol, {
        symbol: s.symbol,
        baseAsset: s.baseAsset,
        quoteAsset: s.quoteAsset,
        status: s.status,
        contractType: s.contractType,
        pricePrecision: s.pricePrecision,
        quantityPrecision: s.quantityPrecision,
        tickSize: Number(priceFilter?.tickSize ?? 0.01),
        stepSize: Number(lotFilter?.stepSize ?? 0.001),
        minQty: Number(lotFilter?.minQty ?? 0.001),
        minNotional: Number(minNotionalFilter?.notional ?? 5),
      });
    }
    this.symbolsMeta = next;
    this.lastMetaSyncAt = Date.now();
    this.recordEvent('INFO', 'META', `Synced ${next.size} USDT-M PERPETUAL contracts from exchangeInfo.`);
    return next;
  }

  getSymbolMeta(symbol: string): FuturesSymbolMeta | null {
    return this.symbolsMeta.get(symbol) ?? null;
  }

  getAllSymbolsMeta(): FuturesSymbolMeta[] {
    return [...this.symbolsMeta.values()];
  }

  async refreshBatchMarketData(force = false): Promise<{
    tickers: Map<string, RawTicker24h>;
    premiums: Map<string, RawPremiumIndex>;
  }> {
    if (!force && this.tickers24h.size > 0 && Date.now() - this.lastBatchScanAt < 8000) {
      return { tickers: this.tickers24h, premiums: this.premiumMap };
    }
    const [rawTickers, rawPrem] = await Promise.all([
      this.fapiGet<RawTicker24h[]>('/fapi/v1/ticker/24hr'),
      this.fapiGet<RawPremiumIndex[]>('/fapi/v1/premiumIndex'),
    ]);

    const tMap = new Map<string, RawTicker24h>();
    for (const t of rawTickers) {
      if (this.symbolsMeta.size === 0 || this.symbolsMeta.has(t.symbol)) {
        tMap.set(t.symbol, t);
      }
    }
    const pMap = new Map<string, RawPremiumIndex>();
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
            ts: p.time || Date.now(),
          });
        }
      }
    }
    this.tickers24h = tMap;
    this.premiumMap = pMap;
    this.lastBatchScanAt = Date.now();
    return { tickers: tMap, premiums: pMap };
  }

  async fetchKlines(symbol: string, timeframe: FuturesTimeframe, limit = 200): Promise<FuturesCandle[]> {
    const raw = await this.fapiGet<unknown[][]>(
      `/fapi/v1/klines?symbol=${symbol}&interval=${timeframe}&limit=${limit}`,
    );
    const now = Date.now();
    const candles: FuturesCandle[] = raw.map((k) => {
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
        isClosed: closeTime <= now,
      };
    });
    this.latestCandles.set(`${symbol}:${timeframe}`, candles);
    return candles;
  }

  async fetchOrderBook(symbol: string, limit = 20): Promise<OrderBookData> {
    const raw = await this.fapiGet<{
      lastUpdateId: number;
      E?: number;
      T?: number;
      bids: [string, string][];
      asks: [string, string][];
    }>(`/fapi/v1/depth?symbol=${symbol}&limit=${limit}`);

    const prev = this.latestBook.get(symbol);
    if (prev) this.prevBook.set(symbol, prev);
    const parsed = this.buildOrderBook(symbol, raw.bids, raw.asks, raw.lastUpdateId, raw.E ?? raw.T ?? Date.now());
    this.latestBook.set(symbol, parsed);
    return parsed;
  }

  getPreviousOrderBook(symbol: string): OrderBookData | null {
    return this.prevBook.get(symbol) ?? null;
  }

  private buildOrderBook(
    symbol: string,
    rawBids: [string, string][],
    rawAsks: [string, string][],
    lastUpdateId: number,
    exchangeEventTime: number,
  ): OrderBookData {
    const bids = (rawBids ?? []).map(([p, q]) => ({ price: Number(p), quantity: Number(q) }));
    const asks = (rawAsks ?? []).map(([p, q]) => ({ price: Number(p), quantity: Number(q) }));
    const bestBid = bids[0]?.price ?? null;
    const bestAsk = asks[0]?.price ?? null;
    const spreadAbs = bestBid !== null && bestAsk !== null ? bestAsk - bestBid : null;
    const mid = bestBid !== null && bestAsk !== null ? (bestBid + bestAsk) / 2 : null;
    const spreadBps = spreadAbs !== null && mid && mid > 0 ? (spreadAbs / mid) * 10000 : null;

    let bidDepthUsd = 0;
    let askDepthUsd = 0;
    let largestBidWall: OrderBookData['largestBidWall'] = null;
    let largestAskWall: OrderBookData['largestAskWall'] = null;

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
      serverReceivedTime: Date.now(),
    };
  }

  getCachedOrderBook(symbol: string): OrderBookData | null {
    return this.latestBook.get(symbol) ?? null;
  }

  async fetchAggTrades(symbol: string, limit = 120): Promise<AggTrade[]> {
    const raw = await this.fapiGet<
      { a: number; p: string; q: string; T: number; m: boolean }[]
    >(`/fapi/v1/aggTrades?symbol=${symbol}&limit=${limit}`);
    const trades: AggTrade[] = raw.map((t) => {
      const price = Number(t.p);
      const quantity = Number(t.q);
      return {
        id: t.a,
        price,
        quantity,
        quoteQty: price * quantity,
        timestamp: t.T,
        isBuyerMaker: Boolean(t.m),
      };
    });
    this.recentTrades.set(symbol, trades);
    return trades;
  }

  getCachedTrades(symbol: string): AggTrade[] {
    return this.recentTrades.get(symbol) ?? [];
  }

  async fetchDerivativesMetrics(symbol: string, priceChangePct1h: number, lastPrice: number | null): Promise<DerivativesMetrics> {
    const serverReceivedTime = Date.now();
    try {
      const [prem, oiRes, oiHist, fundHist] = await Promise.all([
        this.fapiGet<RawPremiumIndex>(`/fapi/v1/premiumIndex?symbol=${symbol}`),
        this.fapiGet<{ openInterest: string; time?: number }>(`/fapi/v1/openInterest?symbol=${symbol}`),
        this.fapiGet<{ sumOpenInterest: string; sumOpenInterestValue: string; timestamp: number }[]>(
          `/futures/data/openInterestHist?symbol=${symbol}&period=15m&limit=17`,
        ).catch(() => []),
        this.fapiGet<{ fundingRate: string; fundingTime: number }[]>(
          `/fapi/v1/fundingRate?symbol=${symbol}&limit=12`,
        ).catch(() => []),
      ]);

      const markPrice = Number(prem.markPrice);
      const indexPrice = Number(prem.indexPrice);
      const fundingRate = Number(prem.lastFundingRate);
      const openInterest = Number(oiRes.openInterest);
      const openInterestUsd = Number.isFinite(markPrice * openInterest) ? markPrice * openInterest : null;
      const effectiveLast = lastPrice ?? markPrice;
      const markLastBasisPct =
        effectiveLast > 0 ? ((markPrice - effectiveLast) / effectiveLast) * 100 : null;

      let oiChangePct15m: number | null = null;
      let oiChangePct1h: number | null = null;
      let oiChangePct4h: number | null = null;
      if (Array.isArray(oiHist) && oiHist.length >= 2) {
        const latest = Number(oiHist[oiHist.length - 1].sumOpenInterest);
        const prev1 = Number(oiHist[oiHist.length - 2].sumOpenInterest);
        if (prev1 > 0) oiChangePct15m = ((latest - prev1) / prev1) * 100;
        if (oiHist.length >= 5) {
          const prev4 = Number(oiHist[oiHist.length - 5].sumOpenInterest);
          if (prev4 > 0) oiChangePct1h = ((latest - prev4) / prev4) * 100;
        }
        if (oiHist.length >= 17) {
          const prev16 = Number(oiHist[0].sumOpenInterest);
          if (prev16 > 0) oiChangePct4h = ((latest - prev16) / prev16) * 100;
        }
      }

      const fundingRateExtreme: DerivativesMetrics['fundingRateExtreme'] =
        fundingRate >= 0.0004 ? 'LONG_CROWDED' : fundingRate <= -0.0003 ? 'SHORT_CROWDED' : 'NORMAL';

      let priceOiDivergence: DerivativesMetrics['priceOiDivergence'] = 'NONE';
      if (oiChangePct1h !== null) {
        if (priceChangePct1h > 0.3 && oiChangePct1h > 0.6) priceOiDivergence = 'BULLISH_ACCUMULATION';
        else if (priceChangePct1h < -0.3 && oiChangePct1h > 0.6) priceOiDivergence = 'BEARISH_DISTRIBUTION';
        else if (priceChangePct1h > 0.3 && oiChangePct1h < -0.6) priceOiDivergence = 'SHORT_COVERING';
        else if (priceChangePct1h < -0.3 && oiChangePct1h < -0.6) priceOiDivergence = 'LONG_UNWIND';
      }

      let fundingOiDivergence = 'Funding and OI are balanced.';
      if (fundingRate > 0.0003 && oiChangePct1h !== null && oiChangePct1h > 0.8) {
        fundingOiDivergence = 'Elevated positive funding with rising OI flags crowded long buildup.';
      } else if (fundingRate < -0.00025 && oiChangePct1h !== null && oiChangePct1h > 0.8) {
        fundingOiDivergence = 'Negative funding with rising OI flags crowded short buildup.';
      } else if (oiChangePct1h !== null && oiChangePct1h < -1.0) {
        fundingOiDivergence = 'Contracting OI signals position unwinding or forced liquidation cleanup.';
      }

      // Cross-endpoint parity check: WS mark vs REST mark drift
      const wsMark = this.latestMark.get(symbol);
      if (wsMark && Date.now() - wsMark.ts < 10_000 && markPrice > 0) {
        const driftPct = (Math.abs(wsMark.markPrice - markPrice) / markPrice) * 100;
        if (driftPct > 0.25) {
          this.driftWarning = `${symbol} WS/REST mark price drift ${driftPct.toFixed(3)}%`;
          this.recordEvent('WARN', 'PARITY', this.driftWarning);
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
        serverReceivedTime,
      };
    } catch (err) {
      return {
        symbol,
        available: false,
        unavailableReason: `Binance Futures derivatives fetch failed (${err instanceof Error ? err.message : 'error'}).`,
        markPrice: null,
        indexPrice: null,
        lastPrice,
        markLastBasisPct: null,
        fundingRate: null,
        fundingRateExtreme: 'UNAVAILABLE',
        nextFundingTime: null,
        fundingHistory: [],
        openInterest: null,
        openInterestUsd: null,
        oiChangePct15m: null,
        oiChangePct1h: null,
        oiChangePct4h: null,
        priceOiDivergence: 'NONE',
        fundingOiDivergence: 'DATA UNAVAILABLE',
        exchangeEventTime: null,
        serverReceivedTime,
      };
    }
  }

  getLiquidationsForSymbol(symbol: string): LiquidationPrint[] {
    return this.liquidations.filter((l) => l.symbol === symbol).slice(0, 30);
  }

  subscribeActiveSymbol(symbol: string): void {
    const clean = symbol.toUpperCase();
    if (this.activeSymbol === clean && this.marketWs && this.marketWs.readyState === WebSocket.OPEN) {
      return;
    }
    this.activeSymbol = clean;
    this.reconnectMarketWs(true);
  }

  start(): void {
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
      }, 20000);
    }
  }

  private reconnectMarketWs(immediate = false): void {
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
        `${s}@aggTrade`,
      ].join('/');

      this.wsStatus = this.reconnectAttempts === 0 ? 'CONNECTING' : 'RECONNECTING';
      const ws = new WebSocket(`${FSTREAM_WS}/stream?streams=${streams}`);
      this.marketWs = ws;

      ws.on('open', () => {
        this.wsStatus = 'CONNECTED';
        this.reconnectAttempts = 0;
        this.recordEvent('INFO', 'WS', `Connected combined Binance USD-M Futures stream for ${this.activeSymbol}.`);
      });

      ws.on('message', (raw) => {
        const receivedAt = Date.now();
        this.lastWsMessageAt = receivedAt;
        try {
          const envelope = JSON.parse(raw.toString()) as { stream?: string; data?: Record<string, unknown> };
          const d = envelope.data;
          if (!d || !envelope.stream) return;

          const eventTime = typeof d.E === 'number' ? d.E : receivedAt;
          if (eventTime > 1_600_000_000_000) {
            this.lastExchangeEventTime = eventTime;
            this.clockSkewMs = receivedAt - eventTime;
          }

          if (envelope.stream.includes('@markPrice')) {
            const sym = String(d.s ?? this.activeSymbol);
            this.latestMark.set(sym, {
              markPrice: Number(d.p),
              indexPrice: Number(d.i),
              fundingRate: Number(d.r),
              nextFundingTime: Number(d.T),
              ts: eventTime,
            });
          } else if (envelope.stream.includes('@depth20')) {
            const sym = String(d.s ?? this.activeSymbol);
            const bids = d.b as [string, string][];
            const asks = d.a as [string, string][];
            const u = Number(d.u ?? 0);
            if (Array.isArray(bids) && Array.isArray(asks)) {
              const prev = this.latestBook.get(sym);
              if (!prev || u >= prev.lastUpdateId) {
                const lastPrev = this.prevBook.get(sym);
                if (prev && (!lastPrev || receivedAt - lastPrev.serverReceivedTime >= 5000)) {
                  this.prevBook.set(sym, prev);
                }
                this.latestBook.set(sym, this.buildOrderBook(sym, bids, asks, u, eventTime));
              }
            }
          } else if (envelope.stream.includes('@aggTrade')) {
            const sym = String(d.s ?? this.activeSymbol);
            const id = Number(d.a);
            const dedupKey = `${sym}:${id}`;
            if (!this.seenTradeIds.has(dedupKey)) {
              this.seenTradeIds.add(dedupKey);
              if (this.seenTradeIds.size > 2000) {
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
                isBuyerMaker: Boolean(d.m),
              });
              if (list.length > 180) list.shift();
              this.recentTrades.set(sym, list);
            }
          } else if (envelope.stream.includes('@kline_')) {
            const k = d.k as Record<string, unknown> | undefined;
            if (!k) return;
            const sym = String(k.s ?? this.activeSymbol);
            const tf = String(k.i) as FuturesTimeframe;
            const key = `${sym}:${tf}`;
            const existing = this.latestCandles.get(key);
            if (existing && existing.length > 0) {
              const candle: FuturesCandle = {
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
                isClosed: Boolean(k.x),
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
          // Ignore malformed frame safely
        }
      });

      ws.on('error', (err) => {
        this.wsStatus = 'ERROR';
        this.recordEvent('ERROR', 'WS', `Futures stream error: ${err.message}`);
      });

      ws.on('close', () => {
        this.wsStatus = 'DISCONNECTED';
        this.marketWs = null;
        this.reconnectAttempts += 1;
        const delayMs = Math.min(30_000, 1000 * 2 ** Math.min(this.reconnectAttempts, 5));
        this.recordEvent('WARN', 'WS', `Stream disconnected. Reconnecting in ${Math.round(delayMs / 1000)}s (attempt ${this.reconnectAttempts}).`);
        this.reconnectTimer = setTimeout(() => this.reconnectMarketWs(true), delayMs);
      });
    };

    if (immediate) connect();
    else this.reconnectTimer = setTimeout(connect, 1000);
  }

  private startLiquidationWs(): void {
    if (this.liqWs) return;
    this.liqWsStatus = 'CONNECTING';
    try {
      const ws = new WebSocket(`${FSTREAM_WS}/ws/!forceOrder@arr`);
      this.liqWs = ws;

      ws.on('open', () => {
        this.liqWsStatus = 'CONNECTED';
        this.recordEvent('INFO', 'LIQ_WS', 'Connected to !forceOrder@arr live liquidation feed.');
      });

      ws.on('message', (raw) => {
        const now = Date.now();
        try {
          const msg = JSON.parse(raw.toString()) as {
            E?: number;
            o?: { s?: string; S?: string; p?: string; ap?: string; q?: string; T?: number };
          };
          const o = msg.o;
          if (!o?.s || !o.S || !o.q) return;
          const price = Number(o.ap || o.p);
          const qty = Number(o.q);
          const ts = Number(o.T ?? msg.E ?? now);
          const id = `${o.s}-${ts}-${price}-${qty}`;
          if (this.seenLiqIds.has(id)) return;
          this.seenLiqIds.add(id);
          if (this.seenLiqIds.size > 1000) {
            const first = this.seenLiqIds.values().next().value;
            if (first) this.seenLiqIds.delete(first);
          }

          if (price > 0 && qty > 0) {
            this.liquidations.unshift({
              id,
              symbol: o.s.toUpperCase(),
              side: o.S === 'SELL' ? 'LONG_LIQ' : 'SHORT_LIQ',
              price,
              quantity: qty,
              notionalUsd: price * qty,
              exchangeEventTime: ts,
              serverReceivedTime: now,
            });
            if (this.liquidations.length > 200) this.liquidations.length = 200;
          }
        } catch {
          // Ignore malformed liquidation message
        }
      });

      ws.on('error', () => {
        this.liqWsStatus = 'ERROR';
      });

      ws.on('close', () => {
        this.liqWsStatus = 'DISCONNECTED';
        this.liqWs = null;
        if (this.liqReconnectTimer) clearTimeout(this.liqReconnectTimer);
        this.liqReconnectTimer = setTimeout(() => this.startLiquidationWs(), 20_000);
      });
    } catch {
      this.liqWsStatus = 'ERROR';
    }
  }

  getDataHealth(staleLockMs = 30000, eligibleSymbolsCount = 0): DataHealthSnapshot {
    const now = Date.now();
    const lastActiveData = Math.max(this.lastWsMessageAt ?? 0, this.lastRestSuccessAt ?? 0);
    const freshnessMs = lastActiveData > 0 ? Math.max(0, now - lastActiveData) : null;

    let staleDataLocked = false;
    let staleLockReason: string | null = null;
    if (this.restStatus === 'ERROR' && this.wsStatus !== 'CONNECTED') {
      staleDataLocked = true;
      staleLockReason = 'Both REST and WebSocket exchange connections are down.';
    } else if (freshnessMs !== null && freshnessMs > staleLockMs) {
      staleDataLocked = true;
      staleLockReason = `Market data age (${(freshnessMs / 1000).toFixed(1)}s) exceeded stale lock threshold (${(staleLockMs / 1000).toFixed(0)}s).`;
    }

    return {
      exchange: 'Binance USD-M Futures',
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
      serverErrors: this.errors.slice(0, 20),
    };
  }
}
