import type { FuturesCandle, OrderBookData, OrderFlowSummary } from '../shared/types';

export function buildOrderFlowSummary(
  candles15m: FuturesCandle[],
  orderBook: OrderBookData | null,
): OrderFlowSummary {
  const closed = candles15m.filter((c) => c.isClosed).slice(-32);
  const note =
    'Order-book walls and taker delta are observational evidence — never proof of hidden participant intent or manipulation.';

  if (closed.length < 5 && !orderBook) {
    return {
      available: false,
      unavailableReason: 'DATA UNAVAILABLE: insufficient taker volume candles and L2 depth.',
      takerBuyRatio: null,
      takerBuyUsdWindow: 0,
      takerSellUsdWindow: 0,
      deltaUsdWindow: 0,
      aggressiveBias: 'BALANCED',
      cvdSeries: [],
      orderBook: null,
      note,
    };
  }

  let cvd = 0;
  const cvdSeries: { time: number; cvd: number; delta: number }[] = [];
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
  const aggressiveBias: OrderFlowSummary['aggressiveBias'] =
    takerBuyRatio !== null && takerBuyRatio >= 0.54
      ? 'AGGRESSIVE_BUY'
      : takerBuyRatio !== null && takerBuyRatio <= 0.46
        ? 'AGGRESSIVE_SELL'
        : 'BALANCED';

  return {
    available: true,
    takerBuyRatio,
    takerBuyUsdWindow,
    takerSellUsdWindow,
    deltaUsdWindow: takerBuyUsdWindow - takerSellUsdWindow,
    aggressiveBias,
    cvdSeries: cvdSeries.slice(-24),
    orderBook,
    note,
  };
}
