import {
  AlertTriangle,
  ExternalLink,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { DEFAULT_EXIT_POLICY } from '../../shared/schemas';
import type {
  ExitPolicyAction,
  ExitPolicyConfig,
  FullSymbolWorkspace,
  MLReadinessState,
  NewsFeedSnapshot,
  PaperTradeRecord,
  TradeHealthSnapshot,
} from '../../shared/types';
import { fmtDateTime, fmtPct, fmtPrice, fmtTime, fmtUsd } from '../lib/format';

const POLICY_OPTIONS: ExitPolicyAction[] = [
  'HOLD',
  'TIGHTEN_STOP',
  'MOVE_BREAKEVEN',
  'PARTIAL_EXIT',
  'FULL_PAPER_EXIT',
];

function scoreColor(score: number): string {
  if (score >= 70) return 'text-[#22C55E]';
  if (score >= 50) return 'text-[#EAB308]';
  if (score >= 35) return 'text-[#F97316]';
  return 'text-[#EF4444]';
}

function scoreBar(score: number): string {
  if (score >= 70) return 'bg-[#22C55E]';
  if (score >= 50) return 'bg-[#EAB308]';
  if (score >= 35) return 'bg-[#F97316]';
  return 'bg-[#EF4444]';
}

function roundByPrice(val: number): number {
  const abs = Math.abs(val);
  const digits = abs >= 1000 ? 2 : abs >= 10 ? 3 : abs >= 1 ? 4 : abs >= 0.01 ? 6 : 8;
  return Number(val.toFixed(digits));
}

interface TradeHealthDashboardProps {
  openTrades: PaperTradeRecord[];
  snapshots: TradeHealthSnapshot[];
  loading: boolean;
  error: string | null;
  exitPolicy: ExitPolicyConfig;
  busyTradeId: string | null;
  onRefresh: () => void;
  onUpdatePolicy: (next: ExitPolicyConfig) => void;
  onMoveStop: (trade: PaperTradeRecord, newSl: number, livePrice: number, reason: string) => Promise<void>;
  onPartialOrFullExit: (trade: PaperTradeRecord, label: string, fraction: number, fullClose: boolean) => Promise<void>;
}

export function TradeHealthDashboardView({
  openTrades,
  snapshots,
  loading,
  error,
  exitPolicy,
  busyTradeId,
  onRefresh,
  onUpdatePolicy,
  onMoveStop,
  onPartialOrFullExit,
}: TradeHealthDashboardProps) {
  const effectivePolicy = { ...DEFAULT_EXIT_POLICY, ...exitPolicy };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-[#F1F5F9]">
            Live Trade Health & Exit Supervision
          </h2>
          <p className="text-xs text-[#94A3B8]">
            Independent live health monitoring for every open paper trade. Never modifies real exchange positions.
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#161F31] hover:bg-[#1F2A3F] border border-[#2B3954] rounded text-[#F1F5F9] cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Re-evaluate Health
        </button>
      </div>

      {/* Configurable Exit Warning Policy */}
      <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-4 space-y-3 text-xs font-mono">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-sans font-medium text-[#F1F5F9]">Configurable Exit Warning Policies (Paper Only)</span>
          <span className="text-[10px] text-[#22C55E] inline-flex items-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5" /> Auto-close real exchange positions: LOCKED OFF
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {([
            ['onWatch', 'On WATCH', '#EAB308'],
            ['onCaution', 'On CAUTION', '#F97316'],
            ['onExitAlert', 'On EXIT ALERT', '#EF4444'],
          ] as const).map(([key, label, color]) => (
            <label key={key} className="space-y-1">
              <span className="text-[10px] uppercase" style={{ color }}>{label}</span>
              <select
                value={effectivePolicy[key]}
                onChange={(e) =>
                  onUpdatePolicy({ ...effectivePolicy, [key]: e.target.value as ExitPolicyAction })
                }
                className="w-full px-2.5 py-1.5 bg-[#0E1420] border border-[#1F2A3F] rounded text-[#F1F5F9]"
              >
                {POLICY_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>{opt.replace(/_/g, ' ')}</option>
                ))}
              </select>
            </label>
          ))}
        </div>
      </div>

      {error && (
        <div className="px-3 py-2 text-xs font-mono text-[#EF4444] bg-[#1A1215] border border-[#4C1D24] rounded">
          CONNECTION ERROR: {error}
        </div>
      )}

      {openTrades.length === 0 ? (
        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-8 text-center text-xs font-mono text-[#64748B]">
          No open paper trades currently active. Open a paper trade from a validated signal to activate independent live health monitoring.
        </div>
      ) : snapshots.length === 0 ? (
        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-8 text-center text-xs font-mono text-[#94A3B8]">
          {loading ? 'Evaluating live market structure, flow, derivatives, and news for open trades...' : 'Click Re-evaluate Health to inspect live trade health scores.'}
        </div>
      ) : (
        <div className="space-y-4">
          {snapshots.map((snap) => {
            const trade = openTrades.find((t) => t.id === snap.tradeId);
            if (!trade) return null;
            const warn = snap.latestWarning;
            const busy = busyTradeId === trade.id;
            const tightenedSl =
              snap.livePrice !== null
                ? trade.side === 'LONG'
                  ? roundByPrice((trade.stopLoss + Math.min(snap.livePrice, trade.entryPrice)) / 2)
                  : roundByPrice((trade.stopLoss + Math.max(snap.livePrice, trade.entryPrice)) / 2)
                : trade.stopLoss;
            const canMoveBe =
              snap.livePrice !== null &&
              (trade.side === 'LONG' ? trade.entryPrice < snap.livePrice : trade.entryPrice > snap.livePrice);
            const canTightenSl =
              snap.livePrice !== null &&
              (trade.side === 'LONG'
                ? tightenedSl > trade.stopLoss && tightenedSl < snap.livePrice
                : tightenedSl < trade.stopLoss && tightenedSl > snap.livePrice);

            return (
              <div key={snap.tradeId} className="bg-[#111826] border border-[#1F2A3F] rounded-md p-4 space-y-4">
                {/* Header */}
                <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[#1F2A3F]">
                  <div>
                    <div className="flex items-center gap-2 font-mono text-sm">
                      <span className="font-semibold text-[#F1F5F9]">{snap.symbol}</span>
                      <span className={snap.side === 'LONG' ? 'text-[#22C55E] font-semibold' : 'text-[#EF4444] font-semibold'}>
                        {snap.side}
                      </span>
                      <span className="text-[#64748B]">·</span>
                      <span className="text-xs text-[#94A3B8]">Age {snap.tradeAgeMinutes}m</span>
                    </div>
                    <div className="text-[11px] font-mono text-[#94A3B8] mt-1 tabular-nums">
                      Entry {fmtPrice(snap.entryPrice)} · Live {fmtPrice(snap.livePrice)} · SL {fmtPrice(snap.stopLoss)} · TP1 {fmtPrice(snap.tp1)} · TP2 {fmtPrice(snap.tp2)} · TP3 {fmtPrice(snap.tp3)}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums text-right">
                    <div>
                      <div className="text-[10px] uppercase text-[#64748B]">Unrealized / R</div>
                      <div className={`text-sm font-semibold ${(snap.unrealizedPnlUsd ?? 0) >= 0 ? 'text-[#22C55E]' : 'text-[#EF4444]'}`}>
                        {snap.unrealizedPnlUsd !== null ? fmtUsd(snap.unrealizedPnlUsd) : '—'} ·{' '}
                        {snap.currentRMultiple !== null ? `${snap.currentRMultiple >= 0 ? '+' : ''}${snap.currentRMultiple.toFixed(2)}R` : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase text-[#64748B]">Health Score</div>
                      <div className={`text-xl font-semibold ${scoreColor(snap.scores.overall)}`}>
                        {snap.scores.overall}/100
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase text-[#64748B]">Reversal Risk</div>
                      <div className={`text-xl font-semibold ${scoreColor(100 - snap.scores.reversalRisk)}`}>
                        {snap.scores.reversalRisk}%
                      </div>
                    </div>
                  </div>
                </div>

                {/* Warning Banner */}
                {warn ? (
                  <div
                    className={`px-3 py-2.5 rounded border text-xs font-mono space-y-1.5 ${
                      warn.severity === 'EXIT_ALERT'
                        ? 'bg-[#1A1215] border-[#4C1D24] text-[#EF4444]'
                        : warn.severity === 'CAUTION'
                          ? 'bg-[#1F1710] border-[#593314] text-[#F97316]'
                          : 'bg-[#1F1B10] border-[#594A14] text-[#EAB308]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-semibold">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        {warn.severity.replace('_', ' ')} · {warn.affectedTimeframe.toUpperCase()} · {warn.confidence} CONFIDENCE
                      </span>
                      <span className="text-[11px]">
                        Thesis Valid: {warn.thesisValid ? 'YES' : 'NO'} · Action: {warn.recommendedAction.replace(/_/g, ' ')}
                      </span>
                    </div>
                    <div className="text-[#CBD5E1]">{warn.summary}</div>
                    <ul className="text-[11px] text-[#94A3B8] space-y-0.5">
                      {warn.evidence.map((ev, i) => (
                        <li key={i}>• {ev}</li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <div className="px-3 py-2 rounded border border-[#1D4C2D] bg-[#0F1F16] text-xs font-mono text-[#22C55E]">
                    HEALTHY — {snap.exitThesis}
                  </div>
                )}

                {/* 6 Sub-Score Pillars */}
                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 text-xs font-mono tabular-nums">
                  {[
                    { label: 'Structure', val: snap.scores.structure, sub: snap.structureState },
                    { label: 'Momentum', val: snap.scores.momentum, sub: snap.momentumState },
                    { label: 'Order Flow', val: snap.scores.orderFlow },
                    { label: 'Volume', val: snap.scores.volume },
                    { label: 'Derivatives', val: snap.scores.derivatives },
                    { label: 'BTC/ETH Align', val: snap.scores.marketAlignment },
                  ].map((p) => (
                    <div key={p.label} className="bg-[#0E1420] border border-[#1F2A3F] rounded p-2.5 space-y-1.5">
                      <div className="flex justify-between text-[10px] text-[#94A3B8] uppercase">
                        <span>{p.label}</span>
                        <span className={scoreColor(p.val)}>{p.val}</span>
                      </div>
                      <div className="h-1 bg-[#182235] rounded overflow-hidden">
                        <div className={`h-full ${scoreBar(p.val)}`} style={{ width: `${p.val}%` }} />
                      </div>
                      {p.sub && <div className="text-[10px] text-[#CBD5E1]">{p.sub}</div>}
                    </div>
                  ))}
                </div>

                {/* Exit Thesis + Paper Risk-Management Actions */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#182235]">
                  <div className="text-xs text-[#CBD5E1] max-w-xl">
                    <span className="font-mono text-[#64748B] uppercase text-[10px] mr-2">Exit Thesis:</span>
                    {snap.exitThesis}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                    <button
                      type="button"
                      disabled={busy || !canMoveBe}
                      title={!canMoveBe ? 'Live price must be in profit to move stop to breakeven.' : 'Move paper stop-loss to entry price'}
                      onClick={() => void onMoveStop(trade, trade.entryPrice, snap.livePrice!, 'Move stop to breakeven')}
                      className="px-2.5 py-1 bg-[#161F31] hover:bg-[#1F2A3F] border border-[#2B3954] rounded text-[#CBD5E1] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      Move BE
                    </button>
                    <button
                      type="button"
                      disabled={busy || !canTightenSl}
                      title={!canTightenSl ? 'Cannot tighten stop beyond live price or current stop.' : `Tighten stop-loss to ${fmtPrice(tightenedSl)}`}
                      onClick={() => void onMoveStop(trade, tightenedSl, snap.livePrice!, 'Tighten stop-loss')}
                      className="px-2.5 py-1 bg-[#161F31] hover:bg-[#1F2A3F] border border-[#2B3954] rounded text-[#EAB308] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      Tighten SL
                    </button>
                    <button
                      type="button"
                      disabled={busy || snap.livePrice === null}
                      onClick={() => void onPartialOrFullExit(trade, 'HEALTH PARTIAL 50%', trade.remainingFraction * 0.5, false)}
                      className="px-2.5 py-1 bg-[#161F31] hover:bg-[#1F2A3F] border border-[#2B3954] rounded text-[#F97316] cursor-pointer disabled:opacity-40"
                    >
                      Partial 50%
                    </button>
                    <button
                      type="button"
                      disabled={busy || snap.livePrice === null}
                      onClick={() => void onPartialOrFullExit(trade, 'HEALTH EXIT ALERT', trade.remainingFraction, true)}
                      className="px-2.5 py-1 bg-[#1A1215] hover:bg-[#2A181D] border border-[#4C1D24] rounded text-[#EF4444] cursor-pointer disabled:opacity-40"
                    >
                      Full Paper Exit
                    </button>
                  </div>
                </div>

                {/* Missing metrics & Timeline */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-[11px] font-mono">
                  <div className="bg-[#0E1420] border border-[#1F2A3F] rounded p-3 space-y-1">
                    <div className="text-[10px] uppercase text-[#64748B]">Health & Warning Timeline</div>
                    <div className="max-h-32 overflow-y-auto divide-y divide-[#182235]">
                      {snap.timeline.map((t, i) => (
                        <div key={i} className="py-1 flex items-center justify-between gap-2">
                          <span className="text-[#64748B] shrink-0">{fmtTime(t.timestamp)}</span>
                          <span className={scoreColor(t.overallScore)}>{t.overallScore}/100</span>
                          <span className="text-[#CBD5E1] truncate flex-1">{t.severity} — {t.note}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="bg-[#0E1420] border border-[#1F2A3F] rounded p-3 space-y-1.5">
                    <div className="text-[10px] uppercase text-[#64748B]">Missing / Unavailable Metrics</div>
                    {snap.missingMetrics.length === 0 ? (
                      <div className="text-[#22C55E]">All monitoring feeds available.</div>
                    ) : (
                      <div className="text-[#EAB308]">{snap.missingMetrics.join(' · ')}</div>
                    )}
                    {snap.relevantNews.length > 0 && (
                      <div className="pt-1.5 border-t border-[#182235] space-y-1">
                        <div className="text-[10px] uppercase text-[#64748B]">Relevant News</div>
                        {snap.relevantNews.slice(0, 2).map((n) => (
                          <div key={n.id} className="text-[#94A3B8] truncate">
                            {n.source}: {n.title}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="text-[10px] text-[#64748B]">{snap.disclaimer}</div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function WyckoffRegimeView({
  workspace,
  swingLookbackBars,
  onChangeSwingBars,
}: {
  workspace: FullSymbolWorkspace | null;
  swingLookbackBars: number;
  onChangeSwingBars: (bars: number) => void;
}) {
  const intel = workspace?.intelligence;
  if (!workspace || !intel) {
    return (
      <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-6 text-xs font-mono text-[#EF4444]">
        DATA UNAVAILABLE — Advanced market intelligence requires live Binance USD-M Futures data.
      </div>
    );
  }

  const { regime, developingStructure, wyckoff, volumeProfile, orderFlowIntel, liquidationIntel } = intel;
  const maxBinVol = Math.max(...volumeProfile.bins.map((b) => b.volume), 1e-9);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-[#F1F5F9]">
            Wyckoff, Volume Profile, Flow & Regime · {workspace.symbol}
          </h2>
          <p className="text-xs text-[#94A3B8] font-mono">
            Modules 3, 4, 5, 6 & 8 — Strictly observational, non-repainting closed-candle analytics
          </p>
        </div>
        <label className="inline-flex items-center gap-2 text-xs font-mono text-[#94A3B8]">
          <span>Swing Pivot Bars (L/R):</span>
          <select
            value={swingLookbackBars}
            onChange={(e) => onChangeSwingBars(Number(e.target.value))}
            className="px-2 py-1 bg-[#111826] border border-[#1F2A3F] rounded text-[#F1F5F9]"
          >
            {[2, 3, 4, 5, 6].map((n) => (
              <option key={n} value={n}>{n} bars</option>
            ))}
          </select>
        </label>
      </div>

      {/* Module 8 — Market Regime Classifier */}
      <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-4 space-y-2 text-xs font-mono">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-sans text-sm font-medium text-[#F1F5F9]">Adaptive Market Regime Classifier</span>
          <span className={regime.confidence === 'HIGH' ? 'text-[#22C55E]' : regime.confidence === 'MEDIUM' ? 'text-[#EAB308]' : 'text-[#F97316]'}>
            {regime.confidence} CONFIDENCE · {regime.uncertaintyScore}% UNCERTAINTY
          </span>
        </div>
        <div className="text-base font-semibold text-[#38BDF8]">{regime.regime.replace(/_/g, ' ')}</div>
        <div className="text-[#CBD5E1]">{regime.reasons.join(' · ')}</div>
        {regime.conflicts.length > 0 && (
          <div className="text-[#F97316] text-[11px]">Conflicts: {regime.conflicts.join(' | ')}</div>
        )}
      </div>

      {/* Module 3 — Developing vs Confirmed Structure */}
      <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-4 space-y-2 text-xs font-mono">
        <div className="text-sm font-medium font-sans text-[#F1F5F9]">Confirmed vs. Developing Structure</div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 tabular-nums">
          <div>
            <div className="text-[10px] text-[#64748B] uppercase">Method</div>
            <div className="text-[#CBD5E1]">{developingStructure.swingMethodLabel}</div>
          </div>
          <div>
            <div className="text-[10px] text-[#64748B] uppercase">Developing Bias</div>
            <div className="text-[#38BDF8]">{developingStructure.developingBias}</div>
          </div>
          <div>
            <div className="text-[10px] text-[#64748B] uppercase">Range Formation</div>
            <div className="text-[#F1F5F9]">
              {developingStructure.rangeFormationActive
                ? `ACTIVE (${fmtPrice(developingStructure.rangeLow)} – ${fmtPrice(developingStructure.rangeHigh)})`
                : 'INACTIVE'}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-[#64748B] uppercase">Exhaustion Candidate</div>
            <div className={developingStructure.trendExhaustionCandidate ? 'text-[#EAB308]' : 'text-[#94A3B8]'}>
              {developingStructure.trendExhaustionCandidate ? 'YES' : 'NO'}
            </div>
          </div>
        </div>
        {developingStructure.exhaustionReason && (
          <div className="text-[11px] text-[#EAB308]">{developingStructure.exhaustionReason}</div>
        )}
        <div className="text-[10px] text-[#64748B]">{developingStructure.disclaimer}</div>
      </div>

      {/* Module 4 — Wyckoff & Volume Profile */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-4 space-y-3 text-xs font-mono">
          <div className="flex items-center justify-between">
            <span className="font-sans text-sm font-medium text-[#F1F5F9]">Wyckoff Phase Candidates</span>
            <span className="text-[#38BDF8]">
              {wyckoff.primaryPhase.replace(/_/g, ' ')} · {wyckoff.stage}
            </span>
          </div>
          {wyckoff.events.length === 0 ? (
            <div className="text-[#64748B] py-4">No rule-based Wyckoff candidate events detected.</div>
          ) : (
            <div className="divide-y divide-[#182235]">
              {wyckoff.events.map((ev, i) => (
                <div key={i} className="py-2 space-y-0.5">
                  <div className="flex justify-between">
                    <span className="text-[#F1F5F9] font-semibold">{ev.type.replace(/_/g, ' ')}</span>
                    <span className={ev.stage === 'CONFIRMED' ? 'text-[#22C55E]' : ev.stage === 'DEVELOPING' ? 'text-[#EAB308]' : 'text-[#94A3B8]'}>
                      {ev.stage}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#94A3B8]">{ev.evidence}</div>
                </div>
              ))}
            </div>
          )}
          <div className="text-[10px] text-[#64748B]">{wyckoff.disclaimer}</div>
        </div>

        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-4 space-y-3 text-xs font-mono tabular-nums">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-sans text-sm font-medium text-[#F1F5F9]">Volume Profile (Auction Market)</span>
            <span className="text-[11px] text-[#94A3B8]">
              POC {fmtPrice(volumeProfile.poc)} · VAH {fmtPrice(volumeProfile.vah)} · VAL {fmtPrice(volumeProfile.val)}
            </span>
          </div>
          {!volumeProfile.available ? (
            <div className="text-[#64748B] py-4">DATA UNAVAILABLE — Insufficient closed candles.</div>
          ) : (
            <div className="space-y-1 max-h-64 overflow-y-auto">
              {[...volumeProfile.bins].reverse().map((b, i) => (
                <div key={i} className="flex items-center gap-2 text-[10px]">
                  <span className="w-20 text-right text-[#94A3B8] shrink-0">{fmtPrice(b.priceMid)}</span>
                  <div className="flex-1 h-3 bg-[#0E1420] rounded overflow-hidden">
                    <div
                      className={`h-full ${
                        b.classification === 'POC'
                          ? 'bg-[#38BDF8]'
                          : b.classification === 'HVN'
                            ? 'bg-[#22C55E]/70'
                            : b.classification === 'LVN'
                              ? 'bg-[#F97316]/60'
                              : b.classification === 'VAH_AREA'
                                ? 'bg-[#64748B]/70'
                                : 'bg-[#334155]'
                      }`}
                      style={{ width: `${(b.volume / maxBinVol) * 100}%` }}
                    />
                  </div>
                  <span className="w-12 text-[#CBD5E1] shrink-0">{b.pctOfTotal.toFixed(1)}%</span>
                  <span className="w-10 text-[#64748B] shrink-0">{b.classification === 'VAH_AREA' ? 'VA' : b.classification}</span>
                </div>
              ))}
            </div>
          )}
          <div className="text-[10px] text-[#64748B]">{volumeProfile.note}</div>
        </div>
      </div>

      {/* Module 5 & 6 — Deep Order-Flow Intel & Liquidation / Squeeze Intel */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-4 space-y-2 text-xs font-mono tabular-nums">
          <div className="text-sm font-medium font-sans text-[#F1F5F9]">Order-Flow Intelligence</div>
          <div className="flex justify-between py-1 border-b border-[#182235]">
            <span className="text-[#94A3B8]">CVD Delta Divergence</span>
            <span className={orderFlowIntel.deltaDivergence === 'NONE' ? 'text-[#94A3B8]' : 'text-[#EAB308]'}>
              {orderFlowIntel.deltaDivergence}
            </span>
          </div>
          <div className="flex justify-between py-1 border-b border-[#182235]">
            <span className="text-[#94A3B8]">Volume Imbalance</span>
            <span className="text-[#F1F5F9]">
              {orderFlowIntel.volumeImbalancePct !== null ? fmtPct(orderFlowIntel.volumeImbalancePct, 1, true) : '—'}
            </span>
          </div>
          <div className="flex justify-between py-1 border-b border-[#182235]">
            <span className="text-[#94A3B8]">Absorption Candidate</span>
            <span className="text-[#38BDF8]">{orderFlowIntel.absorptionCandidate.replace(/_/g, ' ')}</span>
          </div>
          <div className="flex justify-between py-1 border-b border-[#182235]">
            <span className="text-[#94A3B8]">L2 Depth Change / Withdrawal</span>
            <span className={orderFlowIntel.liquidityWithdrawalDetected ? 'text-[#EF4444]' : 'text-[#CBD5E1]'}>
              {orderFlowIntel.depthChangePct !== null ? fmtPct(orderFlowIntel.depthChangePct, 1, true) : '—'} ·{' '}
              {orderFlowIntel.liquidityWithdrawalDetected ? 'WITHDRAWAL' : 'NORMAL'}
            </span>
          </div>
          <div className="flex justify-between py-1 border-b border-[#182235]">
            <span className="text-[#94A3B8]">Large Trades (Buy / Sell)</span>
            <span className="text-[#CBD5E1]">
              {orderFlowIntel.largeTradesCount} ({fmtUsd(orderFlowIntel.largeTradesBuyUsd, true)} / {fmtUsd(orderFlowIntel.largeTradesSellUsd, true)})
            </span>
          </div>
          <div className="flex justify-between py-1">
            <span className="text-[#94A3B8]">Short-Term Deterioration</span>
            <span className={orderFlowIntel.shortTermDeterioration === 'SIGNIFICANT' ? 'text-[#EF4444]' : orderFlowIntel.shortTermDeterioration === 'MILD' ? 'text-[#EAB308]' : 'text-[#22C55E]'}>
              {orderFlowIntel.shortTermDeterioration}
            </span>
          </div>
          <div className="text-[10px] text-[#64748B] pt-1">{orderFlowIntel.disclaimer}</div>
        </div>

        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-4 space-y-2 text-xs font-mono tabular-nums">
          <div className="text-sm font-medium font-sans text-[#F1F5F9]">Liquidation & Squeeze Intelligence</div>
          <div className="flex justify-between py-1 border-b border-[#182235]">
            <span className="text-[#94A3B8]">Observed Prints (!forceOrder@arr)</span>
            <span className="text-[#CBD5E1]">
              {liquidationIntel.observedCount} · L {fmtUsd(liquidationIntel.observedLongLiqUsd, true)} / S {fmtUsd(liquidationIntel.observedShortLiqUsd, true)}
            </span>
          </div>
          <div className="flex justify-between py-1 border-b border-[#182235]">
            <span className="text-[#94A3B8]">Squeeze Candidates</span>
            <span className={liquidationIntel.longSqueezeCandidate || liquidationIntel.shortSqueezeCandidate ? 'text-[#F97316]' : 'text-[#94A3B8]'}>
              {liquidationIntel.longSqueezeCandidate ? 'LONG SQUEEZE' : liquidationIntel.shortSqueezeCandidate ? 'SHORT SQUEEZE' : 'NONE'}
            </span>
          </div>
          <div className="flex justify-between py-1 border-b border-[#182235]">
            <span className="text-[#94A3B8]">Cascade / Exhaustion</span>
            <span className="text-[#CBD5E1]">
              {liquidationIntel.cascadeDetected ? 'CASCADE' : 'CLEAR'} · {liquidationIntel.postLiquidationExhaustion.replace(/_/g, ' ')}
            </span>
          </div>
          <div className="pt-1">
            <div className="text-[10px] uppercase text-[#64748B] mb-1">Model-Estimated Reference Bands (Not Exchange Book)</div>
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              {liquidationIntel.estimatedZones.map((z, i) => (
                <div key={i} className="flex justify-between bg-[#0E1420] border border-[#182235] px-2 py-1 rounded">
                  <span className={z.side === 'LONG_LIQ_EST' ? 'text-[#EF4444]' : 'text-[#22C55E]'}>
                    {z.leverageTier} {z.side === 'LONG_LIQ_EST' ? 'L' : 'S'}
                  </span>
                  <span className="text-[#CBD5E1]">{fmtPrice(z.price)}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="text-[10px] text-[#64748B] pt-1">{liquidationIntel.disclaimer}</div>
        </div>
      </div>
    </div>
  );
}

export function NewsAndForwardMLView({
  news,
  mlReadiness,
  closedTradesCount,
  eventRiskPause,
  onToggleEventPause,
  onRefreshNews,
}: {
  news: NewsFeedSnapshot | null;
  mlReadiness: MLReadinessState | null;
  closedTradesCount: number;
  eventRiskPause: boolean;
  onToggleEventPause: () => void;
  onRefreshNews: () => void;
}) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-[#F1F5F9]">
            News & Event Intelligence + Live Forward Learning
          </h2>
          <p className="text-xs text-[#94A3B8]">
            Verified RSS announcements, configurable event-risk pause, and strict ML readiness gate (no backtester).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleEventPause}
            className={`px-3 py-1.5 text-xs font-mono font-semibold rounded border cursor-pointer ${
              eventRiskPause
                ? 'bg-[#1A1215] border-[#4C1D24] text-[#EF4444]'
                : 'bg-[#0F1F16] border-[#1D4C2D] text-[#22C55E]'
            }`}
          >
            Event Pause: {eventRiskPause ? 'ACTIVE' : 'OFF'}
          </button>
          <button
            type="button"
            onClick={onRefreshNews}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#161F31] hover:bg-[#1F2A3F] border border-[#2B3954] rounded text-[#F1F5F9] cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh Feeds
          </button>
        </div>
      </div>

      {/* Module 10 — ML Readiness Gate */}
      <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-4 space-y-2 text-xs font-mono">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-sans text-sm font-medium text-[#F1F5F9]">
            Module 10 — Live Forward Learning & ML Readiness Gate
          </span>
          <span className="text-[#EAB308] font-semibold">DISABLED (SAFETY GATE)</span>
        </div>
        <div className="text-[#CBD5E1] tabular-nums">
          Verified forward-labelled closed paper trades: {closedTradesCount} / {mlReadiness?.requiredTrades ?? 100}
          {' '}· Live trade-health observations: {mlReadiness?.forwardObservationsCount ?? 0}
        </div>
        <div className="text-[11px] text-[#94A3B8]">
          {closedTradesCount >= (mlReadiness?.requiredTrades ?? 100)
            ? `${closedTradesCount} verified closed trades collected. Walk-forward validation required before enabling optional secondary ML scoring.`
            : `Only ${closedTradesCount} / ${mlReadiness?.requiredTrades ?? 100} verified forward-labelled closed paper trades collected. ML secondary scoring remains disabled to prevent overfitting on tiny samples.`}
        </div>
        <div className="text-[11px] text-[#64748B]">
          {mlReadiness?.validationProtocol ?? 'Time-ordered walk-forward validation, zero future-data leakage, calibration monitoring, and comparison against deterministic baseline required.'}
        </div>
      </div>

      {/* Module 7 — News & Event Monitoring */}
      <div className="bg-[#111826] border border-[#1F2A3F] rounded-md overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-[#1F2A3F] text-xs">
          <span className="font-medium text-[#F1F5F9]">Live Verified News & Event Feed</span>
          <span className={`font-mono text-[11px] ${news?.eventRiskFlag ? 'text-[#F97316]' : 'text-[#94A3B8]'}`}>
            {news?.eventRiskNote ?? 'Checking live RSS sources...'}
          </span>
        </div>
        {!news || !news.available ? (
          <div className="p-6 text-xs font-mono text-[#EAB308] flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>
              DATA UNAVAILABLE — No live RSS news sources reachable from this server host. News is never fabricated.
            </span>
          </div>
        ) : (
          <div className="divide-y divide-[#182235]">
            {news.items.map((item) => (
              <div key={item.id} className="px-4 py-3 flex flex-wrap items-start justify-between gap-2 text-xs hover:bg-[#141D2E]">
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[10px]">
                    <span className="text-[#38BDF8]">{item.source}</span>
                    <span className="text-[#64748B]">·</span>
                    <span className={item.relevance === 'HIGH' ? 'text-[#F97316] font-semibold' : 'text-[#94A3B8]'}>
                      {item.relevance} · {item.category.replace(/_/g, ' ')}
                    </span>
                    <span className="text-[#64748B]">·</span>
                    <span className="text-[#CBD5E1]">{item.affectedAssets.join(', ')}</span>
                    <span className="text-[#64748B]">·</span>
                    <span className={item.verificationStatus === 'VERIFIED_FEED' ? 'text-[#22C55E]' : 'text-[#94A3B8]'}>
                      {item.verificationStatus.replace('_', ' ')}
                    </span>
                  </div>
                  <div className="text-[#F1F5F9] font-medium leading-snug">{item.title}</div>
                  <div className="text-[10px] font-mono text-[#64748B]">{fmtDateTime(item.publishedAt)}</div>
                </div>
                <a
                  href={item.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-mono text-[#38BDF8] hover:underline shrink-0"
                >
                  Source <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
