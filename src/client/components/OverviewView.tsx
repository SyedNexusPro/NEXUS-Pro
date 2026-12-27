import { ArrowRight } from 'lucide-react';
import type {
  DataHealthSnapshot,
  FullSymbolWorkspace,
  PaperTradeRecord,
  ScannerRow,
  SectionId,
} from '../../shared/types';
import { fmtPct, fmtPrice, fmtUsd } from '../lib/format';
import { MTFChart } from './MTFChart';

interface OverviewViewProps {
  workspace: FullSymbolWorkspace | null;
  scannerRows: ScannerRow[];
  health: DataHealthSnapshot | null;
  trades: PaperTradeRecord[];
  startingBalance: number;
  onNavigate: (section: SectionId) => void;
  onSelectSymbol: (symbol: string) => void;
}

export function OverviewView({
  workspace,
  scannerRows,
  health,
  trades,
  startingBalance,
  onNavigate,
  onSelectSymbol,
}: OverviewViewProps) {
  const openTrades = trades.filter((t) => t.status !== 'CLOSED');
  const closedTrades = trades.filter((t) => t.status === 'CLOSED');
  const realizedPnl = trades.reduce((s, t) => s + t.realizedPnlUsd, 0);
  const sig = workspace?.signal ?? null;
  const topRows = scannerRows.slice(0, 8);
  const activeOpenTrade = openTrades.find((t) => t.symbol === workspace?.symbol) ?? null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-[#F1F5F9]">Market Overview</h2>
          <p className="text-xs text-[#94A3B8] font-mono">
            Binance USD-M Futures · Live multi-timeframe intelligence & paper-trading terminal
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('scanner')}
          className="inline-flex items-center gap-1 text-xs font-medium text-[#38BDF8] hover:underline cursor-pointer"
        >
          Open Full Scanner <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Top KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 font-mono tabular-nums">
        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-3">
          <div className="text-[10px] uppercase text-[#64748B]">{workspace?.symbol ?? '—'}</div>
          <div className="text-base font-semibold text-[#F1F5F9] mt-1">
            {workspace?.price ? fmtPrice(workspace.price) : 'DATA UNAVAILABLE'}
          </div>
          <div className={`text-[11px] ${(workspace?.changePct24h ?? 0) >= 0 ? 'text-[#22C55E]' : 'text-[#EF4444]'}`}>
            {workspace?.changePct24h !== null && workspace?.changePct24h !== undefined
              ? fmtPct(workspace.changePct24h, 2, true)
              : '—'}
          </div>
        </div>
        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-3">
          <div className="text-[10px] uppercase text-[#64748B]">BTC Benchmark</div>
          <div className="text-base font-semibold text-[#F1F5F9] mt-1">
            {workspace?.context.btc.price ? fmtPrice(workspace.context.btc.price) : 'DATA UNAVAILABLE'}
          </div>
          <div className="text-[11px] text-[#94A3B8]">{workspace?.context.btc.htfTrend ?? '—'}</div>
        </div>
        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-3">
          <div className="text-[10px] uppercase text-[#64748B]">ETH Benchmark</div>
          <div className="text-base font-semibold text-[#F1F5F9] mt-1">
            {workspace?.context.eth.price ? fmtPrice(workspace.context.eth.price) : 'DATA UNAVAILABLE'}
          </div>
          <div className="text-[11px] text-[#94A3B8]">{workspace?.context.eth.htfTrend ?? '—'}</div>
        </div>
        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-3">
          <div className="text-[10px] uppercase text-[#64748B]">Signal Status</div>
          <div className={`text-sm font-semibold mt-1.5 ${sig?.allMandatoryPassed ? 'text-[#22C55E]' : sig ? 'text-[#EAB308]' : 'text-[#64748B]'}`}>
            {sig ? `${sig.side} · ${sig.status}` : 'NO SETUP'}
          </div>
          <div className="text-[11px] text-[#94A3B8]">
            {sig ? `Score ${sig.confluenceScore}/100` : 'Awaiting confluence'}
          </div>
        </div>
        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-3">
          <div className="text-[10px] uppercase text-[#64748B]">Paper Equity</div>
          <div className="text-base font-semibold text-[#F1F5F9] mt-1">
            {fmtUsd(startingBalance + realizedPnl)}
          </div>
          <div className="text-[11px] text-[#94A3B8]">
            {openTrades.length} open · {closedTrades.length} closed
          </div>
        </div>
        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-3">
          <div className="text-[10px] uppercase text-[#64748B]">Data Feed</div>
          <div className={`text-sm font-semibold mt-1.5 ${health?.wsStatus === 'CONNECTED' ? 'text-[#22C55E]' : 'text-[#EAB308]'}`}>
            {health?.staleDataLocked ? 'STALE LOCK' : health?.wsStatus ?? 'CONNECTING'}
          </div>
          <div className="text-[11px] text-[#94A3B8]">
            {health?.freshnessMs !== null && health?.freshnessMs !== undefined
              ? `${(health.freshnessMs / 1000).toFixed(1)}s age`
              : 'No timestamp'}
          </div>
        </div>
      </div>

      {/* Main Chart + Signal Summary */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div className="xl:col-span-2">
          <MTFChart
            symbol={workspace?.symbol ?? 'BTCUSDT'}
            timeframe="15m"
            candles={workspace?.candles['15m'] ?? []}
            pivots={workspace?.mtf['15m']?.pivots ?? []}
            srZones={workspace?.srZones ?? []}
            signal={sig}
            openTrade={activeOpenTrade}
            height={360}
          />
        </div>
        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-4 flex flex-col justify-between gap-4 text-xs font-mono">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-[#F1F5F9] font-sans">Active Signal Assessment</span>
              <button
                type="button"
                onClick={() => onNavigate('signal-detail')}
                className="text-[11px] text-[#38BDF8] hover:underline cursor-pointer"
              >
                Inspect →
              </button>
            </div>
            {!sig ? (
              <div className="text-[#64748B] py-4">
                No validated setup emitted for {workspace?.symbol ?? 'symbol'} on the current scan.
              </div>
            ) : (
              <div className="space-y-2 tabular-nums">
                <div className="flex justify-between py-1 border-b border-[#182235]">
                  <span className="text-[#94A3B8]">Setup / Side</span>
                  <span className={sig.side === 'LONG' ? 'text-[#22C55E]' : 'text-[#EF4444]'}>
                    {sig.side} · {sig.setupType.replace(/_/g, ' ')}
                  </span>
                </div>
                <div className="flex justify-between py-1 border-b border-[#182235]">
                  <span className="text-[#94A3B8]">Confluence Score</span>
                  <span className="text-[#F1F5F9]">{sig.confluenceScore}/100 ({sig.qualityTier})</span>
                </div>
                <div className="flex justify-between py-1 border-b border-[#182235]">
                  <span className="text-[#94A3B8]">Mandatory Gates</span>
                  <span className={sig.allMandatoryPassed ? 'text-[#22C55E]' : 'text-[#EF4444]'}>
                    {sig.mandatoryGates.filter((g) => g.passed).length}/{sig.mandatoryGates.length} passed
                  </span>
                </div>
                <div className="flex justify-between py-1 border-b border-[#182235]">
                  <span className="text-[#94A3B8]">Entry / SL</span>
                  <span className="text-[#F1F5F9]">
                    {fmtPrice(sig.entryPrice)} / <span className="text-[#EF4444]">{fmtPrice(sig.stopLoss)}</span>
                  </span>
                </div>
                <div className="flex justify-between py-1 border-b border-[#182235]">
                  <span className="text-[#94A3B8]">TP2 / R:R</span>
                  <span className="text-[#22C55E]">
                    {fmtPrice(sig.tp2)} (1:{sig.riskRewardTp2.toFixed(2)})
                  </span>
                </div>
              </div>
            )}
          </div>
          <div className="text-[10px] text-[#64748B] pt-2 border-t border-[#1F2A3F]">
            Confluence scores rank technical alignment only — never a calibrated win probability.
          </div>
        </div>
      </div>

      {/* Compact Live Scanner Preview */}
      <div className="bg-[#111826] border border-[#1F2A3F] rounded-md overflow-hidden">
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-[#1F2A3F]">
          <span className="text-xs font-medium text-[#F1F5F9]">Top Liquid Perpetuals</span>
          <button
            type="button"
            onClick={() => onNavigate('scanner')}
            className="text-[11px] text-[#38BDF8] hover:underline cursor-pointer"
          >
            View all {scannerRows.length}
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs font-mono tabular-nums">
            <thead>
              <tr className="border-b border-[#1F2A3F] text-[10px] uppercase text-[#64748B]">
                <th className="py-2 px-3">Symbol</th>
                <th className="py-2 px-3 text-right">Price</th>
                <th className="py-2 px-3 text-right">24h %</th>
                <th className="py-2 px-3 text-right">Volume</th>
                <th className="py-2 px-3 text-right">Funding</th>
                <th className="py-2 px-3">Trend</th>
                <th className="py-2 px-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#182235]">
              {topRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-[#64748B]">
                    Loading live Binance USD-M Futures market snapshot...
                  </td>
                </tr>
              ) : (
                topRows.map((r) => (
                  <tr
                    key={r.symbol}
                    onClick={() => onSelectSymbol(r.symbol)}
                    className="hover:bg-[#141D2E] cursor-pointer"
                  >
                    <td className="py-2 px-3 font-semibold text-[#F1F5F9]">{r.symbol}</td>
                    <td className="py-2 px-3 text-right text-[#F1F5F9]">{fmtPrice(r.price)}</td>
                    <td className={`py-2 px-3 text-right ${r.changePct24h >= 0 ? 'text-[#22C55E]' : 'text-[#EF4444]'}`}>
                      {fmtPct(r.changePct24h, 2, true)}
                    </td>
                    <td className="py-2 px-3 text-right text-[#CBD5E1]">{fmtUsd(r.quoteVolume24h, true)}</td>
                    <td className="py-2 px-3 text-right text-[#94A3B8]">
                      {r.fundingRate !== null ? fmtPct(r.fundingRate * 100, 4, true) : '—'}
                    </td>
                    <td className={`py-2 px-3 ${r.trendDirection === 'BULLISH' ? 'text-[#22C55E]' : r.trendDirection === 'BEARISH' ? 'text-[#EF4444]' : 'text-[#94A3B8]'}`}>
                      {r.trendDirection}
                    </td>
                    <td className="py-2 px-3 text-[#94A3B8]">{r.signalStatus.replace('_', ' ')}</td>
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
