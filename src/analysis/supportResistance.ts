import type { FuturesCandle, FuturesTimeframe, SRZone, TimeframeAnalysis } from '../shared/types';

/**
 * Zone-based Support & Resistance detector (price bands, never falsely precise single lines).
 * Evaluates reaction count, volume confirmation, role reversal, strength, and freshness.
 */
export function detectSRZones(
  mtf: Record<FuturesTimeframe, TimeframeAnalysis | null>,
  candlesByTf: Record<FuturesTimeframe, FuturesCandle[]>,
  currentPrice: number,
): SRZone[] {
  if (!currentPrice || currentPrice <= 0) return [];

  interface RawPoint {
    price: number;
    time: number;
    tf: FuturesTimeframe;
    kind: 'HIGH' | 'LOW';
    volumeRatio: number;
  }

  const points: RawPoint[] = [];
  const tfs: FuturesTimeframe[] = ['4h', '1h', '15m'];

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
        volumeRatio: volRatio,
      });
    }
  }

  if (points.length === 0) return [];
  const atrRef = mtf['1h']?.atr14 ?? mtf['15m']?.atr14 ?? currentPrice * 0.008;
  const bandTol = Math.max(atrRef * 0.55, currentPrice * 0.0035);

  const clusters: {
    points: RawPoint[];
    sum: number;
    avg: number;
    min: number;
    max: number;
  }[] = [];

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
  const zones: SRZone[] = clusters.map((c, idx) => {
    const has4h = c.points.some((p) => p.tf === '4h');
    const has1h = c.points.some((p) => p.tf === '1h');
    const tf: FuturesTimeframe = has4h ? '4h' : has1h ? '1h' : '15m';
    const touches = c.points.length;
    const highCount = c.points.filter((p) => p.kind === 'HIGH').length;
    const lowCount = c.points.filter((p) => p.kind === 'LOW').length;
    const roleReversed = highCount > 0 && lowCount > 0;
    const volumeConfirmed = c.points.some((p) => p.volumeRatio >= 1.25);
    const lastInteractionTime = Math.max(...c.points.map((p) => p.time));
    const ageHours = (now - lastInteractionTime) / (3600 * 1000);

    const freshness: SRZone['freshness'] =
      ageHours <= 12 ? 'FRESH' : ageHours <= 48 ? 'TESTED' : 'AGING';

    let strength = 35;
    if (has4h) strength += 24;
    else if (has1h) strength += 14;
    strength += Math.min(24, touches * 8);
    if (volumeConfirmed) strength += 10;
    if (roleReversed) strength += 8;
    if (freshness === 'AGING') strength -= 8;
    strength = Math.max(15, Math.min(100, Math.round(strength)));

    const pad = Math.max((c.max - c.min) * 0.15, atrRef * 0.15);
    const priceLow = c.min - pad;
    const priceHigh = c.max + pad;
    const midPrice = (priceLow + priceHigh) / 2;
    const type: SRZone['type'] = currentPrice >= midPrice ? 'SUPPORT' : 'RESISTANCE';
    const tier: SRZone['tier'] = has4h || strength >= 70 ? 'PRIMARY' : 'SECONDARY';

    return {
      id: `sr-${tf}-${idx}`,
      type,
      tier,
      timeframe: tf,
      origin: roleReversed
        ? `${tf.toUpperCase()} flipped S/R (${touches} reactions)`
        : `${tf.toUpperCase()} ${type === 'SUPPORT' ? 'swing lows' : 'swing highs'} (${touches} touches)`,
      priceLow,
      priceHigh,
      midPrice,
      touches,
      volumeConfirmed,
      roleReversed,
      strength,
      freshness,
      lastInteractionTime,
    };
  });

  // Sort nearest zones around current price while keeping top strong levels
  const supports = zones
    .filter((z) => z.type === 'SUPPORT')
    .sort((a, b) => b.midPrice - a.midPrice)
    .slice(0, 4);
  const resistances = zones
    .filter((z) => z.type === 'RESISTANCE')
    .sort((a, b) => a.midPrice - b.midPrice)
    .slice(0, 4);

  return [...resistances.reverse(), ...supports];
}
