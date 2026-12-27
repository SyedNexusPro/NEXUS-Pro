import { useState } from 'react';
import { CheckCircle2, XCircle, BookmarkPlus, Play, ShieldAlert } from 'lucide-react';
import type {
  PersistedSignal,
  SignalCandidate,
} from '../../shared/types';
import { fmtDateTime, fmtPrice } from '../lib/format';

interface SignalCenterProps {
  liveSignal: SignalCandidate | null;
  symbol: string;
  persistedSignals: PersistedSignal[];
  signedIn: boolean;
  onInspectDetail: () => void;
  onSelectSymbol: (symbol: string) => void;
  onSignIn: () => void;
}

export function SignalCenterView({
  liveSignal,
  symbol,
  persistedSignals,
  signedIn,
  onInspectDetail,
  onSelectSymbol,
  onSignIn,
}: SignalCenterProps) {
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  const filtered = persistedSignals.filter((s) =>
    statusFilter === 'ALL' ? true : s.status === statusFilter,
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-[#F1F5F9]">Signal Center</h2>
          <p className="text-xs text-[#94A3B8]">
            10 mandatory validation gates cannot be overridden by a high confluence score.
          </p>
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-2.5 py-1.5 text-xs bg-[#111826] border border-[#1F2A3F] rounded text-[#F1F5F9] font-mono focus:outline-none focus:border-[#38BDF8]"
        >
          <option value="ALL">Status: All</option>
          <option value="CONFIRMED">Confirmed</option>
          <option value="WATCHING">Watching</option>
          <option value="ACTIVE">Active</option>
          <option value="INVALIDATED">Invalidated</option>
          <option value="EXPIRED">Expired</option>
        </select>
      </div>

      {/* Live Candidate for Active Symbol */}
      <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#1F2A3F]">
          <div className="flex items-center gap-2 font-mono text-xs">
            <span className="text-[#64748B] uppercase">Live Candidate</span>
            <span className="text-[#64748B]">·</span>
            <span className="text-[#F1F5F9] font-semibold">{symbol}</span>
          </div>
          <button
            type="button"
            onClick={onInspectDetail}
            className="text-xs font-medium text-[#38BDF8] hover:underline cursor-pointer"
          >
            Open Detailed Analysis →
          </button>
        </div>

        {!liveSignal ? (
          <div className="py-6 text-xs font-mono text-[#64748B]">
            NO QUALIFYING SETUP — Market data for {symbol} did not emit a live candidate in the current evaluation.
          </div>
        ) : (
          <div className="pt-3 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-4 text-xs font-mono tabular-nums">
            <div>
              <div className="text-[10px] text-[#64748B] uppercase">Direction</div>
              <div className={`text-sm font-semibold ${liveSignal.side === 'LONG' ? 'text-[#22C55E]' : 'text-[#EF4444]'}`}>
                {liveSignal.side}
              </div>
              <div className="text-[11px] text-[#94A3B8]">{liveSignal.setupType.replace(/_/g, ' ')}</div>
            </div>
            <div>
              <div className="text-[10px] text-[#64748B] uppercase">Status</div>
              <div className={`text-sm font-semibold ${liveSignal.allMandatoryPassed ? 'text-[#22C55E]' : 'text-[#EAB308]'}`}>
                {liveSignal.status}
              </div>
              <div className="text-[11px] text-[#94A3B8]">{liveSignal.qualityTier.replace(/_/g, ' ')}</div>
            </div>
            <div>
              <div className="text-[10px] text-[#64748B] uppercase">Confluence</div>
              <div className="text-sm font-semibold text-[#F1F5F9]">{liveSignal.confluenceScore}/100</div>
              <div className="text-[11px] text-[#94A3B8]">
                Gates {liveSignal.mandatoryGates.filter((g) => g.passed).length}/{liveSignal.mandatoryGates.length}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-[#64748B] uppercase">Entry</div>
              <div className="text-sm text-[#F1F5F9]">{fmtPrice(liveSignal.entryPrice)}</div>
              <div className="text-[11px] text-[#64748B]">{liveSignal.timeframe.toUpperCase()}</div>
            </div>
            <div>
              <div className="text-[10px] text-[#64748B] uppercase">Stop Loss</div>
              <div className="text-sm text-[#EF4444]">{fmtPrice(liveSignal.stopLoss)}</div>
            </div>
            <div>
              <div className="text-[10px] text-[#64748B] uppercase">TP2 / R:R</div>
              <div className="text-sm text-[#22C55E]">{fmtPrice(liveSignal.tp2)}</div>
              <div className="text-[11px] text-[#94A3B8]">1:{liveSignal.riskRewardTp2.toFixed(2)}</div>
            </div>
            <div>
              <div className="text-[10px] text-[#64748B] uppercase">Expiry</div>
              <div className="text-[11px] text-[#CBD5E1]">{fmtDateTime(liveSignal.expiryAt)}</div>
            </div>
          </div>
        )}
      </div>

      {/* Persisted Signal History */}
      <div className="bg-[#111826] border border-[#1F2A3F] rounded-md overflow-hidden">
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-[#1F2A3F]">
          <span className="text-xs font-medium text-[#F1F5F9]">Persisted Signal Log</span>
          {!signedIn && (
            <button
              type="button"
              onClick={onSignIn}
              className="text-xs text-[#38BDF8] hover:underline cursor-pointer"
            >
              Sign in to save & view history
            </button>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#1F2A3F] text-[10px] uppercase tracking-wider text-[#64748B] font-mono">
                <th className="py-2 px-3">Time</th>
                <th className="py-2 px-3">Symbol</th>
                <th className="py-2 px-3">Side</th>
                <th className="py-2 px-3">Setup</th>
                <th className="py-2 px-3">Status</th>
                <th className="py-2 px-3 text-right">Score</th>
                <th className="py-2 px-3 text-right">Entry</th>
                <th className="py-2 px-3 text-right">SL</th>
                <th className="py-2 px-3 text-right">TP2</th>
                <th className="py-2 px-3 text-right">R:R</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#182235] font-mono tabular-nums">
              {!signedIn ? (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-[#64748B]">
                    Sign in with Google to persist validated signals and audit evidence.
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-[#64748B]">
                    No saved signals yet. Evaluate a live setup and click Save Signal.
                  </td>
                </tr>
              ) : (
                filtered.map((s) => (
                  <tr
                    key={s.id}
                    onClick={() => onSelectSymbol(s.symbol)}
                    className="hover:bg-[#141D2E] cursor-pointer"
                  >
                    <td className="py-2 px-3 text-[#94A3B8] whitespace-nowrap">{fmtDateTime(s.createdAt)}</td>
                    <td className="py-2 px-3 text-[#F1F5F9] font-semibold">{s.symbol}</td>
                    <td className={`py-2 px-3 ${s.side === 'LONG' ? 'text-[#22C55E]' : 'text-[#EF4444]'}`}>{s.side}</td>
                    <td className="py-2 px-3 text-[#CBD5E1]">{s.setupType.replace(/_/g, ' ')}</td>
                    <td className="py-2 px-3 text-[#EAB308]">{s.status}</td>
                    <td className="py-2 px-3 text-right text-[#F1F5F9]">{s.confluenceScore}/100</td>
                    <td className="py-2 px-3 text-right text-[#F1F5F9]">{fmtPrice(s.entryPrice)}</td>
                    <td className="py-2 px-3 text-right text-[#EF4444]">{fmtPrice(s.stopLoss)}</td>
                    <td className="py-2 px-3 text-right text-[#22C55E]">{fmtPrice(s.tp2)}</td>
                    <td className="py-2 px-3 text-right text-[#94A3B8]">1:{s.riskRewardTp2.toFixed(2)}</td>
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

interface SignalDetailProps {
  signal: SignalCandidate | null;
  symbol: string;
  staleLocked: boolean;
  signedIn: boolean;
  saving: boolean;
  feedback: string | null;
  onSaveSignal: (sig: SignalCandidate) => void;
  onSendToPaper: (sig: SignalCandidate) => void;
  onSignIn: () => void;
}

export function SignalDetailView({
  signal,
  symbol,
  staleLocked,
  signedIn,
  saving,
  feedback,
  onSaveSignal,
  onSendToPaper,
  onSignIn,
}: SignalDetailProps) {
  if (!signal) {
    return (
      <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-6 text-xs font-mono text-[#64748B]">
        DATA UNAVAILABLE — No active signal evaluation available for {symbol}. Select an eligible contract from the Live Market Scanner.
      </div>
    );
  }

  const passedCount = signal.mandatoryGates.filter((g) => g.passed).length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 font-mono text-xs text-[#94A3B8]">
            <span>{signal.symbol}</span>
            <span>·</span>
            <span className={signal.side === 'LONG' ? 'text-[#22C55E] font-semibold' : 'text-[#EF4444] font-semibold'}>
              {signal.side}
            </span>
            <span>·</span>
            <span>{signal.setupType.replace(/_/g, ' ')}</span>
            <span>·</span>
            <span>{signal.timeframe.toUpperCase()}</span>
          </div>
          <h2 className="text-xl font-semibold tracking-tight text-[#F1F5F9] mt-1">
            Detailed Signal Analysis
          </h2>
          <p className="text-xs text-[#94A3B8] mt-0.5 font-mono">
            {signal.timeframeAlignment} · Regime {signal.regime.replace(/_/g, ' ')} · Dedup {signal.dedupKey}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!signedIn ? (
            <button
              type="button"
              onClick={onSignIn}
              className="px-3 py-1.5 text-xs font-medium bg-[#38BDF8] text-[#0B0F17] rounded cursor-pointer hover:opacity-90"
            >
              Sign in to Save / Paper Trade
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={saving}
                onClick={() => onSaveSignal(signal)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#161F31] hover:bg-[#1F2A3F] border border-[#2B3954] text-[#F1F5F9] rounded cursor-pointer disabled:opacity-50"
              >
                <BookmarkPlus className="w-3.5 h-3.5" />
                Save Signal
              </button>
              <button
                type="button"
                disabled={!signal.allMandatoryPassed || staleLocked}
                onClick={() => onSendToPaper(signal)}
                title={!signal.allMandatoryPassed ? 'Mandatory gates not satisfied' : staleLocked ? 'Data is stale' : 'Open Paper Trade Ticket'}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#22C55E] text-[#0B0F17] rounded cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Play className="w-3.5 h-3.5" />
                Paper Trade Setup
              </button>
            </>
          )}
        </div>
      </div>

      {feedback && (
        <div className="px-3 py-2 text-xs font-mono text-[#38BDF8] bg-[#0F1B2B] border border-[#1E3A5F] rounded">
          {feedback}
        </div>
      )}

      {/* Plan Metrics */}
      <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-4 grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-4 text-xs font-mono tabular-nums">
        <div>
          <div className="text-[10px] text-[#64748B] uppercase">Confluence Score</div>
          <div className="text-lg font-semibold text-[#F1F5F9]">{signal.confluenceScore}/100</div>
          <div className="text-[10px] text-[#94A3B8]">{signal.qualityTier.replace(/_/g, ' ')}</div>
        </div>
        <div>
          <div className="text-[10px] text-[#64748B] uppercase">Mandatory Gates</div>
          <div className={`text-lg font-semibold ${signal.allMandatoryPassed ? 'text-[#22C55E]' : 'text-[#EF4444]'}`}>
            {passedCount}/{signal.mandatoryGates.length}
          </div>
          <div className="text-[10px] text-[#94A3B8]">{signal.allMandatoryPassed ? 'ALL PASSED' : 'BLOCKED'}</div>
        </div>
        <div>
          <div className="text-[10px] text-[#64748B] uppercase">Entry Zone</div>
          <div className="text-sm text-[#F1F5F9]">{fmtPrice(signal.entryPrice)}</div>
          <div className="text-[10px] text-[#64748B]">{fmtPrice(signal.entryZoneLow)} – {fmtPrice(signal.entryZoneHigh)}</div>
        </div>
        <div>
          <div className="text-[10px] text-[#64748B] uppercase">Stop Loss</div>
          <div className="text-sm text-[#EF4444]">{fmtPrice(signal.stopLoss)}</div>
        </div>
        <div>
          <div className="text-[10px] text-[#64748B] uppercase">TP1 (R:R)</div>
          <div className="text-sm text-[#22C55E]">{fmtPrice(signal.tp1)}</div>
          <div className="text-[10px] text-[#94A3B8]">1:{signal.riskRewardTp1.toFixed(2)}</div>
        </div>
        <div>
          <div className="text-[10px] text-[#64748B] uppercase">TP2 (R:R)</div>
          <div className="text-sm text-[#22C55E]">{fmtPrice(signal.tp2)}</div>
          <div className="text-[10px] text-[#94A3B8]">1:{signal.riskRewardTp2.toFixed(2)}</div>
        </div>
        <div>
          <div className="text-[10px] text-[#64748B] uppercase">TP3 (R:R)</div>
          <div className="text-sm text-[#22C55E]">{fmtPrice(signal.tp3)}</div>
          <div className="text-[10px] text-[#94A3B8]">1:{signal.riskRewardTp3.toFixed(2)}</div>
        </div>
      </div>

      {/* Explicit disclaimer */}
      <div className="flex items-start gap-2 px-3 py-2 text-[11px] text-[#94A3B8] bg-[#111826] border border-[#1F2A3F] rounded">
        <ShieldAlert className="w-4 h-4 text-[#EAB308] shrink-0 mt-0.5" />
        <span>{signal.disclaimer}</span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Mandatory Validation Gates */}
        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#1F2A3F] text-xs font-medium text-[#F1F5F9]">
            10 Mandatory Validation Gates (Non-Overridable)
          </div>
          <div className="divide-y divide-[#182235]">
            {signal.mandatoryGates.map((g) => (
              <div key={g.id} className="px-4 py-2.5 flex items-start gap-2.5 text-xs">
                {g.passed ? (
                  <CheckCircle2 className="w-4 h-4 text-[#22C55E] shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="w-4 h-4 text-[#EF4444] shrink-0 mt-0.5" />
                )}
                <div className="min-w-0">
                  <div className="flex items-center gap-2 font-mono">
                    <span className="text-[#F1F5F9] font-medium">{g.label}</span>
                    <span className={`text-[10px] ${g.passed ? 'text-[#22C55E]' : 'text-[#EF4444]'}`}>
                      {g.passed ? 'PASS' : 'FAIL'}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#94A3B8] mt-0.5">{g.reason}</div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* 10-Factor Weighted Confluence Breakdown */}
        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#1F2A3F] text-xs font-medium text-[#F1F5F9]">
            Weighted Confluence Breakdown (0–100)
          </div>
          <div className="divide-y divide-[#182235]">
            {signal.factors.map((f) => (
              <div key={f.key} className="px-4 py-2.5 text-xs space-y-1">
                <div className="flex items-center justify-between gap-2 font-mono tabular-nums">
                  <span className="text-[#F1F5F9]">
                    {f.label}{' '}
                    <span className="text-[#64748B]">({f.weight}%)</span>
                  </span>
                  <span className={f.available ? 'text-[#CBD5E1]' : 'text-[#EAB308]'}>
                    {f.available ? `${f.weightedPoints.toFixed(1)} pts · ${f.rawScore}/100` : 'DATA UNAVAILABLE'}
                  </span>
                </div>
                <div className="h-1 bg-[#182235] rounded overflow-hidden">
                  <div
                    className={`h-full ${f.rawScore >= 65 ? 'bg-[#22C55E]' : f.rawScore >= 40 ? 'bg-[#38BDF8]' : 'bg-[#F97316]'}`}
                    style={{ width: `${Math.min(100, Math.max(0, f.rawScore))}%` }}
                  />
                </div>
                <div className="text-[11px] text-[#94A3B8]">{f.detail}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Supporting vs Failed / Missing & Invalidation */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-4 space-y-2">
          <div className="text-xs font-medium text-[#22C55E]">Supporting Evidence</div>
          <ul className="space-y-1.5 text-xs text-[#CBD5E1]">
            {signal.supportingEvidence.length === 0 ? (
              <li className="text-[#64748B]">None recorded.</li>
            ) : (
              signal.supportingEvidence.map((item, i) => (
                <li key={i} className="font-mono text-[11px]">• {item}</li>
              ))
            )}
          </ul>
        </div>
        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-4 space-y-2">
          <div className="text-xs font-medium text-[#F97316]">Failed or Missing Evidence</div>
          <ul className="space-y-1.5 text-xs text-[#CBD5E1]">
            {signal.failedOrMissingEvidence.length === 0 ? (
              <li className="text-[#64748B]">None.</li>
            ) : (
              signal.failedOrMissingEvidence.map((item, i) => (
                <li key={i} className="font-mono text-[11px]">• {item}</li>
              ))
            )}
          </ul>
        </div>
        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-4 space-y-2">
          <div className="text-xs font-medium text-[#EF4444]">Invalidation & Expiry</div>
          <ul className="space-y-1.5 text-xs text-[#CBD5E1]">
            {signal.invalidationConditions.map((item, i) => (
              <li key={i} className="font-mono text-[11px]">• {item}</li>
            ))}
          </ul>
          <div className="pt-2 border-t border-[#1F2A3F] text-[11px] font-mono text-[#94A3B8]">
            {signal.expiryCondition}
          </div>
        </div>
      </div>
    </div>
  );
}
