import { useEffect, useRef } from 'react';
import {
  CandlestickSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  type IChartApi,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import type {
  FuturesCandle,
  FuturesTimeframe,
  PaperTradeRecord,
  SignalCandidate,
  SRZone,
  SwingPivot,
} from '../../shared/types';
import { ema } from '../../analysis/indicators';
import { fmtPrice } from '../lib/format';

interface MTFChartProps {
  symbol: string;
  timeframe: FuturesTimeframe;
  candles: FuturesCandle[];
  pivots?: SwingPivot[];
  srZones?: SRZone[];
  signal?: SignalCandidate | null;
  openTrade?: PaperTradeRecord | null;
  height?: number;
  showEma?: boolean;
  showSr?: boolean;
  showMarkers?: boolean;
}

export function MTFChart({
  symbol,
  timeframe,
  candles,
  pivots = [],
  srZones = [],
  signal = null,
  openTrade = null,
  height = 380,
  showEma = true,
  showSr = true,
  showMarkers = true,
}: MTFChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = createChart(el, {
      width: el.clientWidth || 640,
      height,
      layout: {
        background: { type: ColorType.Solid, color: '#0E1420' },
        textColor: '#94A3B8',
        fontFamily: 'IBM Plex Mono, ui-monospace, monospace',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: '#182235' },
        horzLines: { color: '#182235' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: '#334669', width: 1, style: LineStyle.Dashed },
        horzLine: { color: '#334669', width: 1, style: LineStyle.Dashed },
      },
      rightPriceScale: {
        borderColor: '#1F2A3F',
        scaleMargins: { top: 0.08, bottom: 0.22 },
      },
      timeScale: {
        borderColor: '#1F2A3F',
        timeVisible: true,
        secondsVisible: false,
      },
    });
    chartRef.current = chart;

    // Deduplicate & sort candles strictly ascending by UTCTimestamp
    const dedup = new Map<number, FuturesCandle>();
    for (const c of candles) {
      const sec = Math.floor(c.openTime / 1000);
      if (Number.isFinite(sec) && c.close > 0) dedup.set(sec, c);
    }
    const sorted = [...dedup.entries()].sort((a, b) => a[0] - b[0]);

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#22C55E',
      downColor: '#EF4444',
      borderVisible: false,
      wickUpColor: '#22C55E',
      wickDownColor: '#EF4444',
    });

    const volSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: '',
    });
    volSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 },
    });

    if (sorted.length > 0) {
      candleSeries.setData(
        sorted.map(([t, c]) => ({
          time: t as UTCTimestamp,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        })),
      );
      volSeries.setData(
        sorted.map(([t, c]) => ({
          time: t as UTCTimestamp,
          value: c.quoteVolume,
          color: c.close >= c.open ? 'rgba(34, 197, 94, 0.24)' : 'rgba(239, 68, 68, 0.24)',
        })),
      );

      // EMA 20 and EMA 50 overlays computed on actual candle closes
      if (showEma && sorted.length >= 25) {
        const closes = sorted.map(([, c]) => c.close);
        const ema20Vals = ema(closes, 20);
        const ema50Vals = sorted.length >= 55 ? ema(closes, 50) : [];

        const ema20Series = chart.addSeries(LineSeries, {
          color: '#38BDF8',
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        ema20Series.setData(
          sorted
            .map(([t], i) => {
              const v = ema20Vals[i];
              return v !== null && v !== undefined && Number.isFinite(v)
                ? { time: t as UTCTimestamp, value: v }
                : null;
            })
            .filter((x): x is { time: UTCTimestamp; value: number } => x !== null),
        );

        if (ema50Vals.length > 0) {
          const ema50Series = chart.addSeries(LineSeries, {
            color: '#F59E0B',
            lineWidth: 1,
            priceLineVisible: false,
            lastValueVisible: false,
          });
          ema50Series.setData(
            sorted
              .map(([t], i) => {
                const v = ema50Vals[i];
                return v !== null && v !== undefined && Number.isFinite(v)
                  ? { time: t as UTCTimestamp, value: v }
                  : null;
              })
              .filter((x): x is { time: UTCTimestamp; value: number } => x !== null),
          );
        }
      }

      // Confirmed non-repainting swing pivot markers
      if (showMarkers && pivots.length > 0) {
        const timeSet = new Set(sorted.map(([t]) => t));
        const markers: SeriesMarker<Time>[] = [];
        for (const p of pivots.slice(-14)) {
          if (!p.confirmed || p.label === 'START') continue;
          const t = Math.floor(p.time / 1000);
          if (!timeSet.has(t)) continue;
          markers.push({
            time: t as UTCTimestamp,
            position: p.type === 'HIGH' ? 'aboveBar' : 'belowBar',
            color: p.type === 'HIGH' ? '#F97316' : '#22C55E',
            shape: p.type === 'HIGH' ? 'arrowDown' : 'arrowUp',
            text: p.label,
          });
        }
        markers.sort((a, b) => Number(a.time) - Number(b.time));
        if (markers.length > 0) {
          createSeriesMarkers(candleSeries, markers);
        }
      }

      // S/R zone price lines (top 4 strongest zones on/near TF)
      if (showSr && srZones.length > 0) {
        const picked = [...srZones]
          .sort((a, b) => b.strength - a.strength)
          .slice(0, 4);
        for (const z of picked) {
          candleSeries.createPriceLine({
            price: z.midPrice,
            color: z.type === 'SUPPORT' ? 'rgba(34, 197, 94, 0.55)' : 'rgba(239, 68, 68, 0.55)',
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            axisLabelVisible: true,
            title: `${z.type === 'SUPPORT' ? 'S' : 'R'} ${z.timeframe.toUpperCase()}`,
          });
        }
      }

      // Active paper trade or live signal Entry / SL / TP lines
      const activePlan = openTrade
        ? {
            label: 'POS',
            entry: openTrade.entryPrice,
            sl: openTrade.stopLoss,
            tp1: openTrade.tp1,
            tp2: openTrade.tp2,
            tp3: openTrade.tp3,
          }
        : signal && signal.allMandatoryPassed
          ? {
              label: 'SIG',
              entry: signal.entryPrice,
              sl: signal.stopLoss,
              tp1: signal.tp1,
              tp2: signal.tp2,
              tp3: signal.tp3,
            }
          : null;

      if (activePlan) {
        candleSeries.createPriceLine({
          price: activePlan.entry,
          color: '#38BDF8',
          lineWidth: 1,
          lineStyle: LineStyle.Solid,
          axisLabelVisible: true,
          title: `${activePlan.label} ENTRY`,
        });
        candleSeries.createPriceLine({
          price: activePlan.sl,
          color: '#EF4444',
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: `${activePlan.label} SL`,
        });
        candleSeries.createPriceLine({
          price: activePlan.tp1,
          color: '#22C55E',
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: 'TP1',
        });
        candleSeries.createPriceLine({
          price: activePlan.tp2,
          color: '#10B981',
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: 'TP2',
        });
        candleSeries.createPriceLine({
          price: activePlan.tp3,
          color: '#059669',
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: true,
          title: 'TP3',
        });
      }

      chart.timeScale().fitContent();
    }

    let disposed = false;
    const ro = new ResizeObserver((entries) => {
      if (disposed) return;
      for (const entry of entries) {
        const w = Math.floor(entry.contentRect.width);
        if (w > 0) chart.applyOptions({ width: w });
      }
    });
    ro.observe(el);

    return () => {
      disposed = true;
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
    };
  }, [symbol, timeframe, candles, pivots, srZones, signal, openTrade, height, showEma, showSr, showMarkers]);

  const last = candles.length > 0 ? candles[candles.length - 1] : null;

  return (
    <div className="bg-[#0E1420] border border-[#1F2A3F] rounded-md overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[#1F2A3F] text-xs">
        <div className="flex items-center gap-2 font-mono">
          <span className="font-semibold text-[#F1F5F9]">{symbol}</span>
          <span className="text-[#64748B]">·</span>
          <span className="text-[#38BDF8] uppercase">{timeframe}</span>
          <span className="text-[#64748B]">·</span>
          <span className="text-[#94A3B8] tabular-nums">
            {candles.length} bars
          </span>
        </div>
        <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums">
          {last ? (
            <>
              <span className="text-[#94A3B8]">O {fmtPrice(last.open)}</span>
              <span className="text-[#22C55E]">H {fmtPrice(last.high)}</span>
              <span className="text-[#EF4444]">L {fmtPrice(last.low)}</span>
              <span className="text-[#F1F5F9]">C {fmtPrice(last.close)}</span>
            </>
          ) : (
            <span className="text-[#EF4444]">DATA UNAVAILABLE</span>
          )}
        </div>
      </div>
      {candles.length === 0 ? (
        <div
          className="flex items-center justify-center text-xs font-mono text-[#64748B]"
          style={{ height }}
        >
          DATA UNAVAILABLE — No live Binance USD-M Futures candles returned for {symbol} {timeframe}.
        </div>
      ) : (
        <div ref={containerRef} className="w-full" style={{ height }} />
      )}
    </div>
  );
}
