import { pearsonCorrelation } from '../analysis/indicators';
import { analyzeTimeframe } from '../analysis/mtfStructure';
import { buildOrderFlowSummary } from '../analysis/orderFlow';
import { buildOrderFlowIntelligence } from '../analysis/orderFlowIntel';
import { evaluateBreakout } from '../analysis/breakoutEngine';
import { analyzeSMC } from '../analysis/smcEngine';
import { detectSRZones } from '../analysis/supportResistance';
import {
  analyzeDevelopingStructure,
  analyzeWyckoff,
  computeVolumeProfile,
} from '../analysis/wyckoffVolumeProfile';
import { analyzeLiquidationIntel } from '../analysis/liquidationIntel';
import { classifyMarketRegime } from '../analysis/regimeClassifier';
import { evaluateMLReadiness } from '../analysis/mlReadiness';
import { evaluateTradeHealth, type MonitoredTradeInput } from '../analysis/tradeHealthEngine';
import { evaluateSignalCandidate } from '../signals/signalEngine';
import type {
  BTCETHContext,
  FullSymbolWorkspace,
  FuturesCandle,
  FuturesTimeframe,
  NewsFeedSnapshot,
  ScannerFilters,
  ScannerRow,
  TerminalSettings,
  TimeframeAnalysis,
  TradeHealthSnapshot,
  TradeHealthTimelineEntry,
} from '../shared/types';
import { BinanceFuturesIngestion } from './binanceIngestion';
import { NewsIntelligenceService } from './newsService';

export class TerminalOrchestrator {
  private readonly ingestion: BinanceFuturesIngestion;
  private readonly newsService: NewsIntelligenceService;
  private contextCache: { data: BTCETHContext; ts: number; btc15Closes: number[] } | null = null;
  private scannerCache: { rows: ScannerRow[]; totalUniverse: number; eligibleCount: number; ts: number } | null = null;
  private tradeTimelines = new Map<string, TradeHealthTimelineEntry[]>();
  private forwardObservationsCount = 0;

  constructor(ingestion: BinanceFuturesIngestion, newsService = new NewsIntelligenceService()) {
    this.ingestion = ingestion;
    this.newsService = newsService;
  }

  async getNewsSnapshot(symbol?: string): Promise<NewsFeedSnapshot> {
    return this.newsService.fetchSnapshot(symbol);
  }

  getLastEligibleCount(): number {
    return this.scannerCache?.eligibleCount ?? 0;
  }

  async runScanner(filters: ScannerFilters): Promise<{
    rows: ScannerRow[];
    totalUniverse: number;
    eligibleCount: number;
    updatedAt: number;
  }> {
    if (this.scannerCache && Date.now() - this.scannerCache.ts < 18_000) {
      return {
        rows: this.scannerCache.rows,
        totalUniverse: this.scannerCache.totalUniverse,
        eligibleCount: this.scannerCache.eligibleCount,
        updatedAt: this.scannerCache.ts,
      };
    }

    const metaMap = await this.ingestion.ensureExchangeInfo();
    const { tickers, premiums } = await this.ingestion.refreshBatchMarketData();
    const excluded = new Set(filters.excludedSymbols.map((s) => s.toUpperCase()));

    // First-pass batch filter across all USDT-M PERPETUAL contracts
    const candidates: { symbol: string; quoteVol: number; price: number; changePct24h: number; closeTime: number }[] = [];
    for (const [symbol, ticker] of tickers.entries()) {
      const meta = metaMap.get(symbol);
      if (filters.onlyPerpetualTrading && (!meta || meta.status !== 'TRADING' || meta.contractType !== 'PERPETUAL')) {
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
        closeTime: ticker.closeTime || Date.now(),
      });
    }

    candidates.sort((a, b) => b.quoteVol - a.quoteVol);
    const topSlice = candidates.slice(0, 14);
    const now = Date.now();

    const rowsSettled = await Promise.allSettled(
      topSlice.map(async (c): Promise<ScannerRow> => {
        const [book, klines15] = await Promise.all([
          this.ingestion.fetchOrderBook(c.symbol, 10).catch(() => null),
          this.ingestion.fetchKlines(c.symbol, '15m', 65).catch(() => [] as FuturesCandle[]),
        ]);
        const prem = premiums.get(c.symbol);
        const markPrice = prem ? Number(prem.markPrice) : null;
        const fundingRate = prem ? Number(prem.lastFundingRate) : null;
        const depthUsd = book ? book.bidDepthUsd + book.askDepthUsd : null;
        const spreadBps = book?.spreadBps ?? null;
        const tf15 = klines15.length >= 25 ? analyzeTimeframe(klines15, '15m') : null;

        let filterReason: string | undefined;
        if (spreadBps !== null && spreadBps > filters.maxSpreadBps) {
          filterReason = `Spread ${spreadBps.toFixed(1)} bps > max ${filters.maxSpreadBps}`;
        } else if (depthUsd !== null && depthUsd < filters.minLiquidityDepthUsd) {
          filterReason = `Depth $${Math.round(depthUsd)} < min $${filters.minLiquidityDepthUsd}`;
        } else if (tf15?.atrPct !== null && tf15?.atrPct !== undefined && tf15.atrPct < filters.minVolatilityPct) {
          filterReason = `Volatility ${tf15.atrPct.toFixed(2)}% < min ${filters.minVolatilityPct}%`;
        }

        const trendDirection = tf15?.trend ?? 'RANGING';
        const proposedSide =
          trendDirection === 'BULLISH' ? 'LONG' : trendDirection === 'BEARISH' ? 'SHORT' : null;

        let setupQuality: number | null = null;
        if (tf15) {
          let score = 40;
          if (tf15.trend !== 'RANGING') score += 16;
          if (tf15.phase === 'TREND_CONTINUATION') score += 12;
          else if (tf15.phase === 'RANGE_EXPANSION') score += 6;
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
          if (tf15.volatilityRegime === 'EXTREME') score -= 10;
          else if (tf15.volatilityRegime === 'LOW_COMPRESSION') score -= 8;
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
          volatilityRegime: tf15?.volatilityRegime ?? 'NORMAL',
          setupQuality,
          signalStatus: filterReason ? 'FILTERED' : tf15 && tf15.phase === 'TREND_CONTINUATION' ? 'WATCHING' : 'NO_SETUP',
          filterReason,
          proposedSide,
          exchangeEventTime: c.closeTime,
          freshnessMs: Math.max(0, now - c.closeTime),
        };
      }),
    );

    const rows = rowsSettled.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    const totalUniverse = tickers.size;
    const eligibleCount = candidates.length;
    this.scannerCache = { rows, totalUniverse, eligibleCount, ts: now };
    return { rows, totalUniverse, eligibleCount, updatedAt: now };
  }

  async getBTCETHContext(symbolCandles15: FuturesCandle[]): Promise<BTCETHContext> {
    if (!this.contextCache || Date.now() - this.contextCache.ts > 20_000) {
      const { tickers } = await this.ingestion.refreshBatchMarketData();
      const [btc4h, btc15, eth4h, eth15] = await Promise.all([
        this.ingestion.fetchKlines('BTCUSDT', '4h', 80).catch(() => [] as FuturesCandle[]),
        this.ingestion.fetchKlines('BTCUSDT', '15m', 80).catch(() => [] as FuturesCandle[]),
        this.ingestion.fetchKlines('ETHUSDT', '4h', 80).catch(() => [] as FuturesCandle[]),
        this.ingestion.fetchKlines('ETHUSDT', '15m', 80).catch(() => [] as FuturesCandle[]),
      ]);

      const btcHtf = btc4h.length >= 25 ? analyzeTimeframe(btc4h, '4h') : null;
      const btcInt = btc15.length >= 25 ? analyzeTimeframe(btc15, '15m') : null;
      const ethHtf = eth4h.length >= 25 ? analyzeTimeframe(eth4h, '4h') : null;
      const ethInt = eth15.length >= 25 ? analyzeTimeframe(eth15, '15m') : null;

      const btcT = tickers.get('BTCUSDT');
      const ethT = tickers.get('ETHUSDT');
      const btcSup = btcHtf?.pivots.filter((p) => p.type === 'LOW').slice(-1)[0]?.price ?? null;
      const btcRes = btcHtf?.pivots.filter((p) => p.type === 'HIGH').slice(-1)[0]?.price ?? null;
      const ethSup = ethHtf?.pivots.filter((p) => p.type === 'LOW').slice(-1)[0]?.price ?? null;
      const ethRes = ethHtf?.pivots.filter((p) => p.type === 'HIGH').slice(-1)[0]?.price ?? null;

      const btcBull = btcHtf?.trend === 'BULLISH' && btcInt?.trend !== 'BEARISH';
      const btcBear = btcHtf?.trend === 'BEARISH' && btcInt?.trend !== 'BULLISH';
      const marketRegimeLabel = btcBull
        ? 'Risk-on / Bullish context'
        : btcBear
          ? 'Risk-off / Bearish context'
          : 'Mixed / Transitional context';

      const ctx: BTCETHContext = {
        btc: {
          available: btc15.length > 0,
          price: btcT ? Number(btcT.lastPrice) : btc15[btc15.length - 1]?.close ?? null,
          changePct24h: btcT ? Number(btcT.priceChangePercent) : null,
          htfTrend: btcHtf?.trend ?? 'RANGING',
          intradayTrend: btcInt?.trend ?? 'RANGING',
          rsi14: btcInt?.rsi14 ?? null,
          volatilityRegime: btcInt?.volatilityRegime ?? 'NORMAL',
          nearestSupport: btcSup,
          nearestResistance: btcRes,
        },
        eth: {
          available: eth15.length > 0,
          price: ethT ? Number(ethT.lastPrice) : eth15[eth15.length - 1]?.close ?? null,
          changePct24h: ethT ? Number(ethT.priceChangePercent) : null,
          htfTrend: ethHtf?.trend ?? 'RANGING',
          intradayTrend: ethInt?.trend ?? 'RANGING',
          rsi14: ethInt?.rsi14 ?? null,
          volatilityRegime: ethInt?.volatilityRegime ?? 'NORMAL',
          nearestSupport: ethSup,
          nearestResistance: ethRes,
        },
        correlationWithSymbol: null,
        marketRegimeLabel,
        alignmentNote: `BTC 4H ${btcHtf?.trend ?? 'N/A'} / 15M ${btcInt?.trend ?? 'N/A'} · ETH 4H ${ethHtf?.trend ?? 'N/A'} / 15M ${ethInt?.trend ?? 'N/A'}. Context filter only, not a standalone prediction.`,
        updatedAt: Date.now(),
      };
      this.contextCache = { data: ctx, ts: Date.now(), btc15Closes: btc15.map((c) => c.close) };
    }

    const corr = pearsonCorrelation(
      symbolCandles15.map((c) => c.close),
      this.contextCache.btc15Closes,
    );
    return { ...this.contextCache.data, correlationWithSymbol: corr };
  }

  async buildSymbolWorkspace(
    symbol: string,
    settings: TerminalSettings,
    existingActiveDedupKeys: string[] = [],
  ): Promise<FullSymbolWorkspace> {
    const serverReceivedTime = Date.now();
    this.ingestion.subscribeActiveSymbol(symbol);

    const metaMap = await this.ingestion.ensureExchangeInfo();
    const meta = metaMap.get(symbol) ?? null;

    const swingBars = settings.swingLookbackBars ?? 3;
    const timeframes: FuturesTimeframe[] = ['4h', '1h', '15m', '5m'];
    const [tickerBatch, klines4h, klines1h, klines15m, klines5m, orderBook, aggTrades] = await Promise.all([
      this.ingestion.refreshBatchMarketData(),
      this.ingestion.fetchKlines(symbol, '4h', 180),
      this.ingestion.fetchKlines(symbol, '1h', 180),
      this.ingestion.fetchKlines(symbol, '15m', 200),
      this.ingestion.fetchKlines(symbol, '5m', 160),
      this.ingestion.fetchOrderBook(symbol, 20).catch(() => this.ingestion.getCachedOrderBook(symbol)),
      this.ingestion.fetchAggTrades(symbol, 120).catch(() => this.ingestion.getCachedTrades(symbol)),
    ]);

    const ticker = tickerBatch.tickers.get(symbol);
    const currentPrice = ticker ? Number(ticker.lastPrice) : klines15m[klines15m.length - 1]?.close ?? null;
    const changePct24h = ticker ? Number(ticker.priceChangePercent) : null;
    const quoteVolume24h = ticker ? Number(ticker.quoteVolume) : null;

    const candles: Record<FuturesTimeframe, FuturesCandle[]> = {
      '4h': klines4h,
      '1h': klines1h,
      '15m': klines15m,
      '5m': klines5m,
    };

    const mtf: Record<FuturesTimeframe, TimeframeAnalysis | null> = {
      '4h': analyzeTimeframe(klines4h, '4h', swingBars, swingBars),
      '1h': analyzeTimeframe(klines1h, '1h', swingBars, swingBars),
      '15m': analyzeTimeframe(klines15m, '15m', swingBars, swingBars),
      '5m': analyzeTimeframe(klines5m, '5m', swingBars, swingBars),
    };

    const price1hAgo = klines15m.length >= 5 ? klines15m[klines15m.length - 5].close : currentPrice ?? 0;
    const priceChangePct1h =
      currentPrice && price1hAgo > 0 ? ((currentPrice - price1hAgo) / price1hAgo) * 100 : 0;

    const [derivatives, context, news] = await Promise.all([
      this.ingestion.fetchDerivativesMetrics(symbol, priceChangePct1h, currentPrice),
      this.getBTCETHContext(klines15m),
      this.newsService.fetchSnapshot(symbol),
    ]);

    const orderFlow = buildOrderFlowSummary(klines15m, orderBook ?? null);
    const orderFlowIntel = buildOrderFlowIntelligence({
      candles15m: klines15m,
      orderFlow,
      orderBook: orderBook ?? null,
      prevOrderBook: this.ingestion.getPreviousOrderBook(symbol),
      aggTrades: aggTrades ?? [],
    });
    const srZones = detectSRZones(mtf, candles, currentPrice ?? 0);
    const breakout = evaluateBreakout(klines15m, mtf['15m'], srZones, orderFlow);
    const smc = analyzeSMC(klines15m, mtf['15m']);
    const liquidations = this.ingestion.getLiquidationsForSymbol(symbol);
    const liquidationIntel = analyzeLiquidationIntel({
      currentPrice,
      liquidations,
      derivatives,
      orderFlow,
    });
    const developingStructure = analyzeDevelopingStructure(klines15m, mtf['15m'], swingBars);
    const volumeProfile = computeVolumeProfile(klines15m, 24);
    const wyckoff = analyzeWyckoff(klines15m, mtf['15m'], mtf['1h'], '15m');
    const regime = classifyMarketRegime({
      mtf,
      orderFlow,
      derivatives,
      wyckoff,
      liquidationIntel,
      developing: developingStructure,
    });
    const mlReadiness = evaluateMLReadiness(0, this.forwardObservationsCount);

    const health = this.ingestion.getDataHealth(settings.staleLockMs, this.getLastEligibleCount());

    const exchangeEventTime =
      orderBook?.exchangeEventTime ??
      derivatives.exchangeEventTime ??
      klines15m[klines15m.length - 1]?.closeTime ??
      serverReceivedTime;
    const referenceTs = health.lastRestSuccessAt ?? health.lastWsMessageAt ?? exchangeEventTime;
    const freshnessMs = Math.max(0, serverReceivedTime - referenceTs);

    const signal =
      currentPrice !== null
        ? evaluateSignalCandidate({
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
            existingActiveDedupKeys,
          })
        : null;

    return {
      symbol,
      meta,
      exchange: 'Binance USD-M Futures',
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
        mlReadiness,
      },
    };
  }

  async evaluateOpenTradesHealth(
    trades: MonitoredTradeInput[],
    settings: TerminalSettings,
  ): Promise<TradeHealthSnapshot[]> {
    if (trades.length === 0) return [];
    const results: TradeHealthSnapshot[] = [];
    const uniqueSymbols = [...new Set(trades.map((t) => t.symbol))];
    const workspaces = new Map<string, FullSymbolWorkspace>();

    await Promise.allSettled(
      uniqueSymbols.map(async (sym) => {
        const ws = await this.buildSymbolWorkspace(sym, settings);
        workspaces.set(sym, ws);
      }),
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
        priorTimeline,
      });
      this.tradeTimelines.set(trade.id, snap.timeline);
      this.forwardObservationsCount += 1;
      results.push(snap);
    }

    return results;
  }
}
