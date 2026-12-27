import type {
  AggTrade,
  FuturesCandle,
  OrderBookData,
  OrderFlowIntelligence,
  OrderFlowSummary,
} from '../shared/types';

/**
 * Module 5 — Deep Order Flow Intelligence.
 * Strictly observational: never claims hidden orders, whale identity, spoofing, or manipulation.
 */
export function buildOrderFlowIntelligence(params: {
  candles15m: FuturesCandle[];
  orderFlow: OrderFlowSummary;
  orderBook: OrderBookData | null;
  prevOrderBook: OrderBookData | null;
  aggTrades: AggTrade[];
}): OrderFlowIntelligence {
  const { candles15m, orderFlow, orderBook, prevOrderBook, aggTrades } = params;
  const disclaimer =
    'Public L2 snapshots and taker-side trades cannot identify whales, hidden orders, spoofing, or manipulation. Signals are strictly observational.';

  const closed = candles15m.filter((c) => c.isClosed).slice(-16);

  // 1. CVD / Price Delta Divergence
  let deltaDivergence: OrderFlowIntelligence['deltaDivergence'] = 'NONE';
  let deltaDivergenceDetail = 'Price and cumulative delta moved directionally together.';
  if (closed.length >= 8 && orderFlow.cvdSeries.length >= 8) {
    const pStart = closed[closed.length - 8].close;
    const pEnd = closed[closed.length - 1].close;
    const cStart = orderFlow.cvdSeries[orderFlow.cvdSeries.length - 8].cvd;
    const cEnd = orderFlow.cvdSeries[orderFlow.cvdSeries.length - 1].cvd;
    const pPct = pStart > 0 ? ((pEnd - pStart) / pStart) * 100 : 0;

    if (pPct >= 0.35 && cEnd < cStart) {
      deltaDivergence = 'BEARISH_DIV';
      deltaDivergenceDetail = `Price rose +${pPct.toFixed(2)}% over last 8 bars while CVD declined (potential buy exhaustion).`;
    } else if (pPct <= -0.35 && cEnd > cStart) {
      deltaDivergence = 'BULLISH_DIV';
      deltaDivergenceDetail = `Price fell ${pPct.toFixed(2)}% over last 8 bars while CVD rose (potential passive bid absorption).`;
    }
  }

  // 2. Volume imbalance % (-100..+100)
  const totalVol = orderFlow.takerBuyUsdWindow + orderFlow.takerSellUsdWindow;
  const volumeImbalancePct =
    totalVol > 0 ? ((orderFlow.takerBuyUsdWindow - orderFlow.takerSellUsdWindow) / totalVol) * 100 : null;

  // 3. Absorption candidates (large volume + small body / long wick against aggressive flow)
  let absorptionCandidate: OrderFlowIntelligence['absorptionCandidate'] = 'NONE';
  let absorptionDetail = 'No high-volume passive absorption candidate on recent closed candle.';
  if (closed.length >= 10) {
    const last = closed[closed.length - 1];
    const avgVol = closed.slice(0, -1).reduce((s, c) => s + c.quoteVolume, 0) / (closed.length - 1);
    const range = Math.max(last.high - last.low, 1e-9);
    const bodyRatio = Math.abs(last.close - last.open) / range;
    const takerBuyPct = last.quoteVolume > 0 ? last.takerBuyQuoteVolume / last.quoteVolume : 0.5;
    if (last.quoteVolume >= avgVol * 1.4 && bodyRatio <= 0.35) {
      if (takerBuyPct <= 0.42 && last.close >= (last.high + last.low) / 2) {
        absorptionCandidate = 'BULLISH_ABSORPTION';
        absorptionDetail = `High sell-volume (${((1 - takerBuyPct) * 100).toFixed(0)}% taker sell) absorbed without breaking lower.`;
      } else if (takerBuyPct >= 0.58 && last.close <= (last.high + last.low) / 2) {
        absorptionCandidate = 'BEARISH_ABSORPTION';
        absorptionDetail = `High buy-volume (${(takerBuyPct * 100).toFixed(0)}% taker buy) absorbed near highs without follow-through.`;
      }
    }
  }

  // 4. L2 Depth change & liquidity withdrawal detection
  let depthChangePct: number | null = null;
  let liquidityWithdrawalDetected = false;
  if (orderBook && prevOrderBook) {
    const currDepth = orderBook.bidDepthUsd + orderBook.askDepthUsd;
    const prevDepth = prevOrderBook.bidDepthUsd + prevOrderBook.askDepthUsd;
    if (prevDepth > 0) {
      depthChangePct = ((currDepth - prevDepth) / prevDepth) * 100;
      liquidityWithdrawalDetected = depthChangePct <= -28;
    }
  }

  // 5. Large-trade detection from genuine aggTrades (trades >= 3.5x mean trade notional)
  let largeTradesCount = 0;
  let largeTradesBuyUsd = 0;
  let largeTradesSellUsd = 0;
  if (aggTrades.length >= 15) {
    const avgNotional = aggTrades.reduce((s, t) => s + t.quoteQty, 0) / aggTrades.length;
    const threshold = Math.max(avgNotional * 3.5, 10_000);
    for (const t of aggTrades) {
      if (t.quoteQty >= threshold) {
        largeTradesCount += 1;
        if (t.isBuyerMaker) largeTradesSellUsd += t.quoteQty;
        else largeTradesBuyUsd += t.quoteQty;
      }
    }
  }

  // 6. Short-term order-flow deterioration
  let shortTermDeterioration: OrderFlowIntelligence['shortTermDeterioration'] = 'NONE';
  let deteriorationDetail = 'Order flow remains balanced or aligned.';
  const flags: string[] = [];
  if (deltaDivergence !== 'NONE') flags.push(`CVD ${deltaDivergence}`);
  if (liquidityWithdrawalDetected) flags.push(`L2 depth drop ${depthChangePct?.toFixed(1)}%`);
  if (absorptionCandidate !== 'NONE') flags.push(absorptionCandidate.replace('_', ' '));
  if (orderBook?.imbalance !== null && orderBook?.imbalance !== undefined && Math.abs(orderBook.imbalance) >= 0.45) {
    flags.push(`Extreme book imbalance ${(orderBook.imbalance * 100).toFixed(0)}%`);
  }

  if (flags.length >= 2) {
    shortTermDeterioration = 'SIGNIFICANT';
    deteriorationDetail = `Multiple micro-flow shifts observed: ${flags.join(', ')}.`;
  } else if (flags.length === 1) {
    shortTermDeterioration = 'MILD';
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
    disclaimer,
  };
}
