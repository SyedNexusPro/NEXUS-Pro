import { useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import type {
  FullSymbolWorkspace,
  FuturesTimeframe,
  PaperTradeRecord,
} from '../../shared/types';
import { fmtDateTime, fmtPct, fmtPrice, fmtTime, fmtUsd } from '../lib/format';
import { MTFChart } from './MTFChart';

const TFS: FuturesTimeframe[] = ['4h', '1h', '15m', '5m'];

export function ChartsView({
  workspace,
  openTrade,
}: {
  workspace: FullSymbolWorkspace | null;
  openTrade: PaperTradeRecord | null;
}) {
  const [selectedTf, setSelectedTf] = useState<FuturesTimeframe>('15m');
  const [gridMode, setGridMode] = useState(true);
  const [showEma, setShowEma] = useState(true);
  const [showSr, setShowSr] = useState(true);
  const [showMarkers, setShowMarkers] = useState(true);

  if (!workspace || !workspace.dataAvailable) {
    return (
      <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-6 text-xs font-mono text-[#EF4444]">
        DATA UNAVAILABLE — Multi-timeframe candles could not be loaded from Binance USD-M Futures.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-[#F1F5F9]">
            Multi-Timeframe Charts · {workspace.symbol}
          </h2>
          <p className="text-xs text-[#94A3B8] font-mono">
            Closed-candle non-repainting structure across 4H · 1H · 15M · 5M
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <div className="inline-flex border border-[#1F2A3F] rounded overflow-hidden">
            <button
              type="button"
              onClick={() => setGridMode(true)}
              className={`px-2.5 py-1 cursor-pointer ${gridMode ? 'bg-[#1F2A3F] text-[#F1F5F9]' : 'bg-[#111826] text-[#94A3B8]'}`}
            >
              2×2 Grid
            </button>
            <button
              type="button"
              onClick={() => setGridMode(false)}
              className={`px-2.5 py-1 cursor-pointer ${!gridMode ? 'bg-[#1F2A3F] text-[#F1F5F9]' : 'bg-[#111826] text-[#94A3B8]'}`}
            >
              Focus
            </button>
          </div>
          {!gridMode && (
            <div className="inline-flex border border-[#1F2A3F] rounded overflow-hidden font-mono">
              {TFS.map((tf) => (
                <button
                  key={tf}
                  type="button"
                  onClick={() => setSelectedTf(tf)}
                  className={`px-2.5 py-1 uppercase cursor-pointer ${selectedTf === tf ? 'bg-[#38BDF8] text-[#0B0F17] font-semibold' : 'bg-[#111826] text-[#94A3B8]'}`}
                >
                  {tf}
                </button>
              ))}
            </div>
          )}
          <label className="inline-flex items-center gap-1.5 text-[#94A3B8] cursor-pointer">
            <input type="checkbox" checked={showEma} onChange={(e) => setShowEma(e.target.checked)} className="accent-[#38BDF8]" />
            EMA 20/50
          </label>
          <label className="inline-flex items-center gap-1.5 text-[#94A3B8] cursor-pointer">
            <input type="checkbox" checked={showSr} onChange={(e) => setShowSr(e.target.checked)} className="accent-[#38BDF8]" />
            S/R
          </label>
          <label className="inline-flex items-center gap-1.5 text-[#94A3B8] cursor-pointer">
            <input type="checkbox" checked={showMarkers} onChange={(e) => setShowMarkers(e.target.checked)} className="accent-[#38BDF8]" />
            Pivots
          </label>
        </div>
      </div>

      {gridMode ? (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {TFS.map((tf) => (
            <MTFChart
              key={tf}
              symbol={workspace.symbol}
              timeframe={tf}
              candles={workspace.candles[tf]}
              pivots={workspace.mtf[tf]?.pivots ?? []}
              srZones={workspace.srZones}
              signal={workspace.signal}
              openTrade={openTrade}
              height={300}
              showEma={showEma}
              showSr={showSr}
              showMarkers={showMarkers}
            />
          ))}
        </div>
      ) : (
        <MTFChart
          symbol={workspace.symbol}
          timeframe={selectedTf}
          candles={workspace.candles[selectedTf]}
          pivots={workspace.mtf[selectedTf]?.pivots ?? []}
          srZones={workspace.srZones}
          signal={workspace.signal}
          openTrade={openTrade}
          height={520}
          showEma={showEma}
          showSr={showSr}
          showMarkers={showMarkers}
        />
      )}

      {/* Timeframe Indicator Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        {TFS.map((tf) => {
          const a = workspace.mtf[tf];
          return (
            <div key={tf} className="bg-[#111826] border border-[#1F2A3F] rounded-md p-3 text-xs font-mono tabular-nums space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[#38BDF8] font-semibold uppercase">{tf} Structure</span>
                <span className={a?.trend === 'BULLISH' ? 'text-[#22C55E]' : a?.trend === 'BEARISH' ? 'text-[#EF4444]' : 'text-[#94A3B8]'}>
                  {a?.trend ?? 'DATA UNAVAILABLE'}
                </span>
              </div>
              {a ? (
                <>
                  <div className="flex justify-between text-[#94A3B8]">
                    <span>Phase</span>
                    <span className="text-[#CBD5E1]">{a.phase.replace(/_/g, ' ')}</span>
                  </div>
                  <div className="flex justify-between text-[#94A3B8]">
                    <span>RSI14 / ADX14</span>
                    <span className="text-[#CBD5E1]">
                      {a.rsi14 !== null ? a.rsi14.toFixed(1) : '—'} / {a.adx14 !== null ? a.adx14.toFixed(1) : '—'}
                    </span>
                  </div>
                  <div className="flex justify-between text-[#94A3B8]">
                    <span>ATR% / RVOL</span>
                    <span className="text-[#CBD5E1]">
                      {a.atrPct !== null ? `${a.atrPct.toFixed(2)}%` : '—'} / {a.relativeVolume !== null ? `${a.relativeVolume.toFixed(2)}x` : '—'}
                    </span>
                  </div>
                  <div className="flex justify-between text-[#94A3B8]">
                    <span>Volatility</span>
                    <span className="text-[#CBD5E1]">{a.volatilityRegime.replace(/_/g, ' ')}</span>
                  </div>
                </>
              ) : (
                <div className="text-[#64748B]">Insufficient closed candles.</div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function SRZonesView({ workspace }: { workspace: FullSymbolWorkspace | null }) {
  if (!workspace || !workspace.dataAvailable) {
    return (
      <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-6 text-xs font-mono text-[#EF4444]">
        DATA UNAVAILABLE — Cannot compute S/R zones without live candles.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold tracking-tight text-[#F1F5F9]">
          Support & Resistance Zones · {workspace.symbol}
        </h2>
        <p className="text-xs text-[#94A3B8] font-mono">
          Price-band clustering · Last Price {fmtPrice(workspace.price)} · Breakout Assessment:{' '}
          <span className="text-[#38BDF8]">{workspace.breakout.classification.replace(/_/g, ' ')}</span>
        </p>
      </div>

      <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-4 text-xs font-mono space-y-2">
        <div className="text-[#F1F5F9] font-medium">Breakout / Fakeout Assessment</div>
        <div className="text-[#CBD5E1]">{workspace.breakout.rationale}</div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[#94A3B8]">
          <span>Closed Beyond: {workspace.breakout.closedBeyondLevel ? 'YES' : 'NO'}</span>
          <span>RVOL Confirmed: {workspace.breakout.rvolConfirmed ? 'YES' : 'NO'}</span>
          <span>ATR Expanded: {workspace.breakout.atrExpanded ? 'YES' : 'NO'}</span>
          <span>Follow-Through: {workspace.breakout.followThroughConfirmed ? 'YES' : 'NO'}</span>
          <span>Retest Held: {workspace.breakout.retestHeld ? 'YES' : 'NO'}</span>
          <span>Order-Flow Confirmed: {workspace.breakout.orderFlowConfirmed ? 'YES' : 'NO'}</span>
        </div>
      </div>

      <div className="bg-[#111826] border border-[#1F2A3F] rounded-md overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#1F2A3F] text-[10px] uppercase tracking-wider text-[#64748B] font-mono">
                <th className="py-2.5 px-3">Type</th>
                <th className="py-2.5 px-3">Tier</th>
                <th className="py-2.5 px-3">TF</th>
                <th className="py-2.5 px-3">Origin</th>
                <th className="py-2.5 px-3 text-right">Band Low</th>
                <th className="py-2.5 px-3 text-right">Band High</th>
                <th className="py-2.5 px-3 text-right">Mid Price</th>
                <th className="py-2.5 px-3 text-right">Touches</th>
                <th className="py-2.5 px-3">Vol Conf</th>
                <th className="py-2.5 px-3">Role Rev</th>
                <th className="py-2.5 px-3 text-right">Strength</th>
                <th className="py-2.5 px-3">Freshness</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#182235] font-mono tabular-nums">
              {workspace.srZones.length === 0 ? (
                <tr>
                  <td colSpan={12} className="py-8 text-center text-[#64748B]">
                    No validated S/R zones detected on current live history.
                  </td>
                </tr>
              ) : (
                workspace.srZones.map((z) => (
                  <tr key={z.id} className="hover:bg-[#141D2E]">
                    <td className={`py-2 px-3 font-semibold ${z.type === 'SUPPORT' ? 'text-[#22C55E]' : 'text-[#EF4444]'}`}>
                      {z.type}
                    </td>
                    <td className="py-2 px-3 text-[#CBD5E1]">{z.tier}</td>
                    <td className="py-2 px-3 text-[#38BDF8] uppercase">{z.timeframe}</td>
                    <td className="py-2 px-3 text-[#94A3B8]">{z.origin}</td>
                    <td className="py-2 px-3 text-right text-[#CBD5E1]">{fmtPrice(z.priceLow)}</td>
                    <td className="py-2 px-3 text-right text-[#CBD5E1]">{fmtPrice(z.priceHigh)}</td>
                    <td className="py-2 px-3 text-right text-[#F1F5F9]">{fmtPrice(z.midPrice)}</td>
                    <td className="py-2 px-3 text-right text-[#F1F5F9]">{z.touches}</td>
                    <td className="py-2 px-3 text-[#94A3B8]">{z.volumeConfirmed ? 'YES' : 'NO'}</td>
                    <td className="py-2 px-3 text-[#EAB308]">{z.roleReversed ? 'FLIPPED' : 'NO'}</td>
                    <td className="py-2 px-3 text-right text-[#F1F5F9]">{z.strength}/100</td>
                    <td className="py-2 px-3 text-[#94A3B8]">{z.freshness}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function SMCView({ workspace }: { workspace: FullSymbolWorkspace | null }) {
  if (!workspace || !workspace.dataAvailable) {
    return (
      <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-6 text-xs font-mono text-[#EF4444]">
        DATA UNAVAILABLE — Cannot analyze Liquidity & SMC without live candles.
      </div>
    );
  }
  const { smc } = workspace;

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold tracking-tight text-[#F1F5F9]">
          Liquidity & Smart Money Concepts · {workspace.symbol}
        </h2>
        <p className="text-xs text-[#94A3B8] font-mono">
          Displacement: <span className="text-[#38BDF8]">{smc.displacementDetected}</span>
          {smc.dealingRange && (
            <>
              {' '}· Dealing Range {fmtPrice(smc.dealingRange.low)} – {fmtPrice(smc.dealingRange.high)} · Equilibrium{' '}
              {fmtPrice(smc.dealingRange.equilibrium)} ({smc.dealingRange.currentZone})
            </>
          )}
        </p>
      </div>

      <div className="flex items-start gap-2 px-3 py-2 text-[11px] text-[#94A3B8] bg-[#111826] border border-[#1F2A3F] rounded">
        <ShieldAlert className="w-4 h-4 text-[#EAB308] shrink-0 mt-0.5" />
        <span>{smc.disclaimer}</span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-4 space-y-3 text-xs font-mono">
          <div className="text-[#F1F5F9] font-medium font-sans">Observed Liquidity Pools (BSL / SSL)</div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <div className="text-[10px] uppercase text-[#EF4444] mb-1">Buy-Side Liquidity (Above)</div>
              {smc.buySideLiquidity.length === 0 ? (
                <div className="text-[#64748B]">None detected.</div>
              ) : (
                smc.buySideLiquidity.map((b, i) => (
                  <div key={i} className="py-1 border-b border-[#182235] tabular-nums">
                    <div className="text-[#F1F5F9]">{fmtPrice(b.price)}</div>
                    <div className="text-[10px] text-[#64748B]">{b.note}</div>
                  </div>
                ))
              )}
            </div>
            <div>
              <div className="text-[10px] uppercase text-[#22C55E] mb-1">Sell-Side Liquidity (Below)</div>
              {smc.sellSideLiquidity.length === 0 ? (
                <div className="text-[#64748B]">None detected.</div>
              ) : (
                smc.sellSideLiquidity.map((b, i) => (
                  <div key={i} className="py-1 border-b border-[#182235] tabular-nums">
                    <div className="text-[#F1F5F9]">{fmtPrice(b.price)}</div>
                    <div className="text-[10px] text-[#64748B]">{b.note}</div>
                  </div>
                ))
              )}
            </div>
          </div>
          <div className="pt-2 border-t border-[#1F2A3F] grid grid-cols-2 gap-4 text-[11px]">
            <div>
              <span className="text-[#64748B]">EQH Clusters:</span> {smc.equalHighs.length}
            </div>
            <div>
              <span className="text-[#64748B]">EQL Clusters:</span> {smc.equalLows.length}
            </div>
          </div>
        </div>

        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-4 space-y-2 text-xs font-mono">
          <div className="text-[#F1F5F9] font-medium font-sans">Confirmed Liquidity Sweeps</div>
          {smc.sweeps.length === 0 ? (
            <div className="text-[#64748B] py-4">No confirmed BSL/SSL sweeps on recent closed bars.</div>
          ) : (
            <div className="divide-y divide-[#182235] tabular-nums">
              {smc.sweeps.slice(0, 8).map((sw, i) => (
                <div key={i} className="py-2 flex items-center justify-between gap-2">
                  <div>
                    <span className={sw.side === 'SSL_SWEEP' ? 'text-[#22C55E] font-semibold' : 'text-[#EF4444] font-semibold'}>
                      {sw.side}
                    </span>
                    <span className="text-[#64748B] ml-2">{fmtDateTime(sw.time)}</span>
                  </div>
                  <div className="text-right text-[#CBD5E1]">
                    Lvl {fmtPrice(sw.level)} · Close {fmtPrice(sw.closePrice)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-4 space-y-2 text-xs font-mono">
          <div className="text-[#F1F5F9] font-medium font-sans">Fair Value Gaps (Confirmed Imbalances)</div>
          {smc.fvgs.length === 0 ? (
            <div className="text-[#64748B] py-4">No active FVGs detected.</div>
          ) : (
            <div className="divide-y divide-[#182235] tabular-nums max-h-60 overflow-y-auto">
              {smc.fvgs.slice(-10).reverse().map((f) => (
                <div key={f.id} className="py-1.5 flex items-center justify-between gap-2">
                  <span className={f.type === 'BULLISH_FVG' ? 'text-[#22C55E]' : 'text-[#EF4444]'}>{f.type}</span>
                  <span className="text-[#F1F5F9]">{fmtPrice(f.priceLow)} – {fmtPrice(f.priceHigh)}</span>
                  <span className="text-[#64748B]">{f.filled ? 'FILLED' : 'OPEN'}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-4 space-y-2 text-xs font-mono">
          <div className="text-[#F1F5F9] font-medium font-sans">Order Blocks (Inferred Interpretation)</div>
          {smc.orderBlocks.length === 0 ? (
            <div className="text-[#64748B] py-4">No inferred order blocks detected.</div>
          ) : (
            <div className="divide-y divide-[#182235] tabular-nums max-h-60 overflow-y-auto">
              {smc.orderBlocks.slice(-10).reverse().map((ob) => (
                <div key={ob.id} className="py-1.5 flex items-center justify-between gap-2">
                  <span className={ob.type === 'BULLISH_OB' ? 'text-[#22C55E]' : 'text-[#EF4444]'}>{ob.type}</span>
                  <span className="text-[#F1F5F9]">{fmtPrice(ob.priceLow)} – {fmtPrice(ob.priceHigh)}</span>
                  <span className="text-[#64748B]">{ob.mitigated ? 'MITIGATED' : 'UNMITIGATED'}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function DerivativesView({ workspace }: { workspace: FullSymbolWorkspace | null }) {
  if (!workspace || !workspace.dataAvailable) {
    return (
      <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-6 text-xs font-mono text-[#EF4444]">
        DATA UNAVAILABLE — Derivatives and order-flow metrics require a live Binance USD-M Futures connection.
      </div>
    );
  }
  const { derivatives: d, orderFlow: of, liquidations } = workspace;
  const ob = of.orderBook;

  const maxDepthQty = ob
    ? Math.max(
        ...ob.bids.slice(0, 10).map((b) => b.quantity),
        ...ob.asks.slice(0, 10).map((a) => a.quantity),
        1e-9,
      )
    : 1;

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold tracking-tight text-[#F1F5F9]">
          Funding, Open Interest & Order Flow · {workspace.symbol}
        </h2>
        <p className="text-xs text-[#94A3B8] font-mono">
          Binance USD-M Futures · Basis, OI change, CVD, L2 depth, and observed force-order prints
        </p>
      </div>

      {/* Top Metrics */}
      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
        {[
          { label: 'Mark Price', val: fmtPrice(d.markPrice) },
          { label: 'Index Price', val: fmtPrice(d.indexPrice) },
          { label: 'Mark/Last Basis', val: d.markLastBasisPct !== null ? fmtPct(d.markLastBasisPct, 4, true) : 'DATA UNAVAILABLE' },
          { label: 'Funding Rate', val: d.fundingRate !== null ? fmtPct(d.fundingRate * 100, 4, true) : 'DATA UNAVAILABLE', sub: d.fundingRateExtreme },
          { label: 'Open Interest', val: fmtUsd(d.openInterestUsd, true), sub: d.oiChangePct1h !== null ? `1h ${fmtPct(d.oiChangePct1h, 2, true)}` : '1h N/A' },
          { label: 'Taker Buy Ratio', val: of.takerBuyRatio !== null ? fmtPct(of.takerBuyRatio * 100, 1) : 'DATA UNAVAILABLE', sub: of.aggressiveBias.replace('_', ' ') },
        ].map((m) => (
          <div key={m.label} className="bg-[#111826] border border-[#1F2A3F] rounded-md p-3 font-mono tabular-nums">
            <div className="text-[10px] uppercase text-[#64748B]">{m.label}</div>
            <div className="text-sm font-semibold text-[#F1F5F9] mt-1">{m.val}</div>
            {m.sub && <div className="text-[10px] text-[#94A3B8] mt-0.5">{m.sub}</div>}
          </div>
        ))}
      </div>

      {/* Divergences & Funding History */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-4 space-y-2 text-xs font-mono">
          <div className="text-[#F1F5F9] font-medium font-sans">OI & Funding Divergences</div>
          <div className="flex justify-between py-1 border-b border-[#182235]">
            <span className="text-[#94A3B8]">OI Change 15m / 1h / 4h</span>
            <span className="text-[#F1F5F9] tabular-nums">
              {d.oiChangePct15m !== null ? fmtPct(d.oiChangePct15m, 2, true) : '—'} /{' '}
              {d.oiChangePct1h !== null ? fmtPct(d.oiChangePct1h, 2, true) : '—'} /{' '}
              {d.oiChangePct4h !== null ? fmtPct(d.oiChangePct4h, 2, true) : '—'}
            </span>
          </div>
          <div className="flex justify-between py-1 border-b border-[#182235]">
            <span className="text-[#94A3B8]">Price / OI Divergence</span>
            <span className="text-[#38BDF8]">{d.priceOiDivergence.replace(/_/g, ' ')}</span>
          </div>
          <div className="py-1 text-[#CBD5E1]">{d.fundingOiDivergence}</div>
          <div className="pt-2">
            <div className="text-[10px] uppercase text-[#64748B] mb-1">Recent Funding Prints</div>
            <div className="flex flex-wrap gap-3 tabular-nums">
              {d.fundingHistory.length === 0 ? (
                <span className="text-[#64748B]">DATA UNAVAILABLE</span>
              ) : (
                d.fundingHistory.slice(-6).map((f) => (
                  <span key={f.time} className={f.rate >= 0 ? 'text-[#22C55E]' : 'text-[#EF4444]'}>
                    {fmtPct(f.rate * 100, 4, true)}
                  </span>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Order Flow Summary */}
        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-4 space-y-2 text-xs font-mono">
          <div className="text-[#F1F5F9] font-medium font-sans">Aggregated Taker Order Flow & CVD</div>
          <div className="flex justify-between py-1 border-b border-[#182235]">
            <span className="text-[#94A3B8]">Taker Buy Volume</span>
            <span className="text-[#22C55E] tabular-nums">{fmtUsd(of.takerBuyUsdWindow, true)}</span>
          </div>
          <div className="flex justify-between py-1 border-b border-[#182235]">
            <span className="text-[#94A3B8]">Taker Sell Volume</span>
            <span className="text-[#EF4444] tabular-nums">{fmtUsd(of.takerSellUsdWindow, true)}</span>
          </div>
          <div className="flex justify-between py-1 border-b border-[#182235]">
            <span className="text-[#94A3B8]">Net Delta</span>
            <span className={`tabular-nums ${of.deltaUsdWindow >= 0 ? 'text-[#22C55E]' : 'text-[#EF4444]'}`}>
              {of.deltaUsdWindow >= 0 ? '+' : ''}{fmtUsd(of.deltaUsdWindow, true)}
            </span>
          </div>
          <div className="text-[11px] text-[#94A3B8] pt-1">{of.note}</div>
        </div>
      </div>

      {/* Order Book Depth + Live Liquidations */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-4 space-y-3 text-xs font-mono">
          <div className="flex items-center justify-between">
            <span className="text-[#F1F5F9] font-medium font-sans">L2 Order-Book Depth (Top 10)</span>
            <span className="text-[11px] text-[#94A3B8] tabular-nums">
              Spread {ob?.spreadBps !== null && ob?.spreadBps !== undefined ? `${ob.spreadBps.toFixed(2)} bps` : '—'} ·
              Imb {ob?.imbalance !== null && ob?.imbalance !== undefined ? `${(ob.imbalance * 100).toFixed(1)}%` : '—'}
            </span>
          </div>
          {!ob ? (
            <div className="text-[#64748B]">DATA UNAVAILABLE — Depth snapshot missing.</div>
          ) : (
            <div className="grid grid-cols-2 gap-3 tabular-nums">
              <div className="space-y-1">
                <div className="text-[10px] text-[#22C55E] uppercase flex justify-between">
                  <span>Bid</span><span>Qty</span>
                </div>
                {ob.bids.slice(0, 10).map((b, i) => (
                  <div key={i} className="relative flex justify-between px-1.5 py-0.5 text-[11px]">
                    <div
                      className="absolute inset-y-0 right-0 bg-[#22C55E]/15"
                      style={{ width: `${(b.quantity / maxDepthQty) * 100}%` }}
                    />
                    <span className="relative text-[#22C55E]">{fmtPrice(b.price)}</span>
                    <span className="relative text-[#CBD5E1]">{b.quantity.toFixed(3)}</span>
                  </div>
                ))}
              </div>
              <div className="space-y-1">
                <div className="text-[10px] text-[#EF4444] uppercase flex justify-between">
                  <span>Ask</span><span>Qty</span>
                </div>
                {ob.asks.slice(0, 10).map((a, i) => (
                  <div key={i} className="relative flex justify-between px-1.5 py-0.5 text-[11px]">
                    <div
                      className="absolute inset-y-0 left-0 bg-[#EF4444]/15"
                      style={{ width: `${(a.quantity / maxDepthQty) * 100}%` }}
                    />
                    <span className="relative text-[#EF4444]">{fmtPrice(a.price)}</span>
                    <span className="relative text-[#CBD5E1]">{a.quantity.toFixed(3)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-4 space-y-2 text-xs font-mono">
          <div className="text-[#F1F5F9] font-medium font-sans">Observed Liquidation Prints (!forceOrder@arr)</div>
          {liquidations.length === 0 ? (
            <div className="text-[#64748B] py-4">
              No recent force-order prints received for this stream session. (Live stream only — never fabricated.)
            </div>
          ) : (
            <div className="divide-y divide-[#182235] max-h-64 overflow-y-auto tabular-nums">
              {liquidations.slice(0, 20).map((liq) => (
                <div key={liq.id} className="py-1.5 flex items-center justify-between gap-2 text-[11px]">
                  <span className={liq.side === 'LONG_LIQ' ? 'text-[#EF4444]' : 'text-[#22C55E]'}>
                    {liq.side}
                  </span>
                  <span className="text-[#F1F5F9]">{liq.symbol}</span>
                  <span className="text-[#CBD5E1]">{fmtPrice(liq.price)}</span>
                  <span className="text-[#94A3B8]">{fmtUsd(liq.notionalUsd, true)}</span>
                  <span className="text-[#64748B]">{fmtTime(liq.exchangeEventTime)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function BTCETHContextView({ workspace }: { workspace: FullSymbolWorkspace | null }) {
  if (!workspace || !workspace.context) {
    return (
      <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-6 text-xs font-mono text-[#EF4444]">
        DATA UNAVAILABLE — BTC/ETH market context unavailable.
      </div>
    );
  }
  const ctx = workspace.context;

  const renderAssetCard = (label: string, asset: typeof ctx.btc) => (
    <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-4 space-y-2.5 text-xs font-mono tabular-nums">
      <div className="flex items-center justify-between">
        <span className="text-sm font-semibold text-[#F1F5F9] font-sans">{label}</span>
        <span className={asset.htfTrend === 'BULLISH' ? 'text-[#22C55E]' : asset.htfTrend === 'BEARISH' ? 'text-[#EF4444]' : 'text-[#94A3B8]'}>
          {asset.htfTrend}
        </span>
      </div>
      <div className="text-xl font-semibold text-[#F1F5F9]">{fmtPrice(asset.price)}</div>
      <div className="space-y-1.5 pt-2 border-t border-[#182235]">
        <div className="flex justify-between">
          <span className="text-[#94A3B8]">24h Change</span>
          <span className={(asset.changePct24h ?? 0) >= 0 ? 'text-[#22C55E]' : 'text-[#EF4444]'}>
            {fmtPct(asset.changePct24h, 2, true)}
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-[#94A3B8]">Intraday Trend</span>
          <span className="text-[#CBD5E1]">{asset.intradayTrend}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-[#94A3B8]">RSI (14)</span>
          <span className="text-[#CBD5E1]">{asset.rsi14 !== null ? asset.rsi14.toFixed(1) : 'DATA UNAVAILABLE'}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-[#94A3B8]">Volatility Regime</span>
          <span className="text-[#CBD5E1]">{asset.volatilityRegime.replace(/_/g, ' ')}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-[#94A3B8]">Nearest Support</span>
          <span className="text-[#22C55E]">{fmtPrice(asset.nearestSupport)}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-[#94A3B8]">Nearest Resistance</span>
          <span className="text-[#EF4444]">{fmtPrice(asset.nearestResistance)}</span>
        </div>
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold tracking-tight text-[#F1F5F9]">BTC / ETH Market Context</h2>
        <p className="text-xs text-[#94A3B8] font-mono">
          {ctx.marketRegimeLabel} · Updated {fmtTime(ctx.updatedAt)}
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {renderAssetCard('BTCUSDT (Benchmark)', ctx.btc)}
        {renderAssetCard('ETHUSDT (Alt Benchmark)', ctx.eth)}
      </div>

      <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-4 space-y-2 text-xs font-mono">
        <div className="flex items-center justify-between">
          <span className="text-[#94A3B8]">Rolling 15m Return Correlation ({workspace.symbol} vs BTC)</span>
          <span className="text-sm font-semibold text-[#38BDF8] tabular-nums">
            {ctx.correlationWithSymbol !== null ? ctx.correlationWithSymbol.toFixed(3) : 'DATA UNAVAILABLE'}
          </span>
        </div>
        <p className="text-[#CBD5E1]">{ctx.alignmentNote}</p>
      </div>
    </div>
  );
}
