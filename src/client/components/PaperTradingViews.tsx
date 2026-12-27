import { useMemo, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import type {
  FullSymbolWorkspace,
  PaperTradeRecord,
  RiskConfig,
  SignalCandidate,
  SignalSide,
} from '../../shared/types';
import { calculatePaperPosition, computeForwardPerformance } from '../../paper/paperEngine';
import { fmtDateTime, fmtPct, fmtPrice, fmtUsd } from '../lib/format';

interface PaperTicketProps {
  workspace: FullSymbolWorkspace | null;
  draftSignal: SignalCandidate | null;
  risk: RiskConfig;
  trades: PaperTradeRecord[];
  staleLocked: boolean;
  signedIn: boolean;
  submitting: boolean;
  onExecutePaper: (params: {
    signalId: string;
    symbol: string;
    side: SignalSide;
    setupType: SignalCandidate['setupType'];
    timeframe: SignalCandidate['timeframe'];
    regime: string;
    entryPrice: number;
    slippageBps: number;
    entryFeeUsd: number;
    stopLoss: number;
    tp1: number;
    tp2: number;
    tp3: number;
    notionalUsd: number;
    leverage: number;
    quantity: number;
    exchangeEntryTimestamp: number;
    assumptionsNote: string;
  }) => Promise<void>;
  onSignIn: () => void;
}

export function PaperTradingTicketView({
  workspace,
  draftSignal,
  risk,
  trades,
  staleLocked,
  signedIn,
  submitting,
  onExecutePaper,
  onSignIn,
}: PaperTicketProps) {
  const sig = draftSignal ?? workspace?.signal ?? null;
  const livePrice = workspace?.price ?? 0;
  const [side, setSide] = useState<SignalSide>(sig?.side ?? 'LONG');
  const [stopLossInput, setStopLossInput] = useState<string>(sig ? String(sig.stopLoss) : '');
  const [tp1Input, setTp1Input] = useState<string>(sig ? String(sig.tp1) : '');
  const [tp2Input, setTp2Input] = useState<string>(sig ? String(sig.tp2) : '');
  const [tp3Input, setTp3Input] = useState<string>(sig ? String(sig.tp3) : '');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const formatPlaceholder = (v: number): string => {
    if (!v || !Number.isFinite(v)) return '';
    const abs = Math.abs(v);
    const digits = abs >= 1000 ? 2 : abs >= 10 ? 3 : abs >= 1 ? 4 : abs >= 0.01 ? 6 : 8;
    return String(Number(v.toFixed(digits)));
  };

  const effectiveSl = Number(stopLossInput) || sig?.stopLoss || (side === 'LONG' ? livePrice * 0.985 : livePrice * 1.015);
  const effectiveTp1 = Number(tp1Input) || sig?.tp1 || (side === 'LONG' ? livePrice * 1.015 : livePrice * 0.985);
  const effectiveTp2 = Number(tp2Input) || sig?.tp2 || (side === 'LONG' ? livePrice * 1.03 : livePrice * 0.97);
  const effectiveTp3 = Number(tp3Input) || sig?.tp3 || (side === 'LONG' ? livePrice * 1.045 : livePrice * 0.955);

  const openTrades = trades.filter((t) => t.status !== 'CLOSED');
  const closedTrades = trades.filter((t) => t.status === 'CLOSED');
  const realizedTotal = trades.reduce((s, t) => s + t.realizedPnlUsd, 0);
  const equityUsd = Math.max(100, risk.virtualStartingBalance + realizedTotal);

  const dayStart = new Date();
  dayStart.setUTCHours(0, 0, 0, 0);
  const dailyRealized = closedTrades
    .filter((t) => Date.parse(t.closedAt ?? t.updatedAt) >= dayStart.getTime())
    .reduce((s, t) => s + t.realizedPnlUsd, 0);
  const dailyLossPct = dailyRealized < 0 ? (Math.abs(dailyRealized) / risk.virtualStartingBalance) * 100 : 0;

  let consecutiveLosses = 0;
  let lastLossMs: number | null = null;
  for (const t of [...closedTrades].sort((a, b) => Date.parse(b.closedAt ?? b.updatedAt) - Date.parse(a.closedAt ?? a.updatedAt))) {
    if (t.realizedPnlUsd < 0) {
      consecutiveLosses += 1;
      if (lastLossMs === null) lastLossMs = Date.parse(t.closedAt ?? t.updatedAt);
    } else break;
  }

  const symbol = workspace?.symbol ?? 'BTCUSDT';
  const hasDup = openTrades.some((t) => t.symbol === symbol);

  const sizing = calculatePaperPosition({
    equityUsd,
    side,
    liveReferencePrice: livePrice,
    stopLoss: effectiveSl,
    risk,
    openTradesCount: openTrades.length,
    dailyRealizedLossPct: dailyLossPct,
    hasDuplicateSymbol: hasDup,
    consecutiveLosses,
    lastLossClosedAtMs: lastLossMs,
  });

  const handleSubmit = async () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    if (!workspace?.dataAvailable || !workspace.price) {
      setErrorMsg('DATA UNAVAILABLE: Cannot open a paper trade without a live quote.');
      return;
    }
    if (staleLocked) {
      setErrorMsg('STALE DATA LOCK: Trading paused until fresh Binance USD-M Futures data resumes.');
      return;
    }
    if (!sizing.allowed) {
      setErrorMsg(sizing.rejectReason ?? 'Risk gate rejected this paper trade.');
      return;
    }
    try {
      await onExecutePaper({
        signalId: sig?.id ?? `manual_${Date.now()}`,
        symbol,
        side,
        setupType: sig?.setupType ?? 'SR_REJECTION',
        timeframe: sig?.timeframe ?? '15m',
        regime: sig?.regime ?? 'NORMAL',
        entryPrice: sizing.simulatedEntryFill,
        slippageBps: risk.slippageBps,
        entryFeeUsd: sizing.entryFeeUsd,
        stopLoss: effectiveSl,
        tp1: effectiveTp1,
        tp2: effectiveTp2,
        tp3: effectiveTp3,
        notionalUsd: sizing.notionalUsd,
        leverage: sizing.effectiveLeverage,
        quantity: sizing.quantity,
        exchangeEntryTimestamp: workspace.exchangeEventTime ?? Date.now(),
        assumptionsNote: sizing.assumptionsNote,
      });
      setSuccessMsg(`Paper ${side} position opened for ${symbol} at ${fmtPrice(sizing.simulatedEntryFill)}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to persist paper trade.');
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold tracking-tight text-[#F1F5F9]">Paper Trading Ticket</h2>
        <p className="text-xs text-[#94A3B8]">
          Simulated execution only using live Binance USD-M Futures quotes. No real orders are ever placed.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-4 space-y-4 text-xs">
          <div className="flex items-center justify-between font-mono">
            <span className="text-[#F1F5F9] font-semibold">{symbol}</span>
            <span className="text-[#38BDF8] tabular-nums">
              Live Quote: {workspace?.price ? fmtPrice(workspace.price) : 'DATA UNAVAILABLE'}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setSide('LONG')}
              className={`py-2 rounded font-semibold cursor-pointer border ${
                side === 'LONG'
                  ? 'bg-[#22C55E]/20 border-[#22C55E] text-[#22C55E]'
                  : 'bg-[#0E1420] border-[#1F2A3F] text-[#94A3B8]'
              }`}
            >
              LONG
            </button>
            <button
              type="button"
              onClick={() => setSide('SHORT')}
              className={`py-2 rounded font-semibold cursor-pointer border ${
                side === 'SHORT'
                  ? 'bg-[#EF4444]/20 border-[#EF4444] text-[#EF4444]'
                  : 'bg-[#0E1420] border-[#1F2A3F] text-[#94A3B8]'
              }`}
            >
              SHORT
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3 font-mono">
            <label className="space-y-1">
              <span className="text-[10px] uppercase text-[#64748B]">Stop Loss</span>
              <input
                type="number"
                step="any"
                value={stopLossInput}
                onChange={(e) => setStopLossInput(e.target.value)}
                placeholder={formatPlaceholder(effectiveSl)}
                className="w-full px-2.5 py-1.5 bg-[#0E1420] border border-[#1F2A3F] rounded text-[#F1F5F9] focus:outline-none focus:border-[#38BDF8]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] uppercase text-[#64748B]">TP1</span>
              <input
                type="number"
                step="any"
                value={tp1Input}
                onChange={(e) => setTp1Input(e.target.value)}
                placeholder={formatPlaceholder(effectiveTp1)}
                className="w-full px-2.5 py-1.5 bg-[#0E1420] border border-[#1F2A3F] rounded text-[#F1F5F9] focus:outline-none focus:border-[#38BDF8]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] uppercase text-[#64748B]">TP2</span>
              <input
                type="number"
                step="any"
                value={tp2Input}
                onChange={(e) => setTp2Input(e.target.value)}
                placeholder={formatPlaceholder(effectiveTp2)}
                className="w-full px-2.5 py-1.5 bg-[#0E1420] border border-[#1F2A3F] rounded text-[#F1F5F9] focus:outline-none focus:border-[#38BDF8]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] uppercase text-[#64748B]">TP3</span>
              <input
                type="number"
                step="any"
                value={tp3Input}
                onChange={(e) => setTp3Input(e.target.value)}
                placeholder={formatPlaceholder(effectiveTp3)}
                className="w-full px-2.5 py-1.5 bg-[#0E1420] border border-[#1F2A3F] rounded text-[#F1F5F9] focus:outline-none focus:border-[#38BDF8]"
              />
            </label>
          </div>
          {!sig && (
            <div className="text-[10px] font-mono text-[#64748B]">
              No active signal loaded — placeholder levels show manual ±1.5% / 3% / 4.5% defaults only, not a generated signal.
            </div>
          )}

          {errorMsg && (
            <div className="px-3 py-2 text-[11px] font-mono text-[#EF4444] bg-[#1A1215] border border-[#4C1D24] rounded">
              {errorMsg}
            </div>
          )}
          {successMsg && (
            <div className="px-3 py-2 text-[11px] font-mono text-[#22C55E] bg-[#0F1F16] border border-[#1D4C2D] rounded">
              {successMsg}
            </div>
          )}

          {!signedIn ? (
            <button
              type="button"
              onClick={onSignIn}
              className="w-full py-2 text-xs font-semibold bg-[#38BDF8] text-[#0B0F17] rounded cursor-pointer"
            >
              Sign in with Google to Open Paper Trades
            </button>
          ) : (
            <button
              type="button"
              disabled={submitting || !sizing.allowed || staleLocked || !workspace?.dataAvailable}
              onClick={handleSubmit}
              className="w-full py-2 text-xs font-semibold bg-[#38BDF8] text-[#0B0F17] rounded cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {submitting ? 'Submitting...' : `Execute Simulated ${side} Trade`}
            </button>
          )}
        </div>

        {/* Sizing Preview */}
        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-4 space-y-2.5 text-xs font-mono tabular-nums">
          <div className="text-[#F1F5F9] font-medium font-sans">Position Sizing & Risk Preview</div>
          {!sizing.allowed && (
            <div className="flex items-start gap-2 px-3 py-2 text-[11px] text-[#EF4444] bg-[#1A1215] border border-[#4C1D24] rounded">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{sizing.rejectReason}</span>
            </div>
          )}
          <div className="flex justify-between py-1 border-b border-[#182235]">
            <span className="text-[#94A3B8]">Paper Equity</span>
            <span className="text-[#F1F5F9]">{fmtUsd(equityUsd)}</span>
          </div>
          <div className="flex justify-between py-1 border-b border-[#182235]">
            <span className="text-[#94A3B8]">Risk Amount ({risk.riskPerTradePct}%)</span>
            <span className="text-[#F1F5F9]">{fmtUsd(sizing.riskUsd)}</span>
          </div>
          <div className="flex justify-between py-1 border-b border-[#182235]">
            <span className="text-[#94A3B8]">Simulated Entry Fill</span>
            <span className="text-[#F1F5F9]">{fmtPrice(sizing.simulatedEntryFill)}</span>
          </div>
          <div className="flex justify-between py-1 border-b border-[#182235]">
            <span className="text-[#94A3B8]">Stop Distance</span>
            <span className="text-[#CBD5E1]">{sizing.stopDistancePct.toFixed(2)}%</span>
          </div>
          <div className="flex justify-between py-1 border-b border-[#182235]">
            <span className="text-[#94A3B8]">Quantity / Notional</span>
            <span className="text-[#CBD5E1]">
              {sizing.quantity.toFixed(4)} / {fmtUsd(sizing.notionalUsd)}
            </span>
          </div>
          <div className="flex justify-between py-1 border-b border-[#182235]">
            <span className="text-[#94A3B8]">Effective Leverage</span>
            <span className="text-[#CBD5E1]">{sizing.effectiveLeverage.toFixed(2)}x (cap {risk.maxLeverage}x)</span>
          </div>
          <div className="flex justify-between py-1 border-b border-[#182235]">
            <span className="text-[#94A3B8]">Est. Entry Fee ({risk.takerFeeBps} bps)</span>
            <span className="text-[#F97316]">{fmtUsd(sizing.entryFeeUsd)}</span>
          </div>
          <div className="text-[11px] text-[#64748B] pt-1">{sizing.assumptionsNote}</div>
        </div>
      </div>
    </div>
  );
}

interface OpenPositionsProps {
  trades: PaperTradeRecord[];
  livePrices: Record<string, number>;
  busyId: string | null;
  onExit: (trade: PaperTradeRecord, label: string, fraction: number, fullClose: boolean, tpFlag?: 'tp1Hit' | 'tp2Hit' | 'tp3Hit') => Promise<void>;
}

export function OpenPositionsView({ trades, livePrices, busyId, onExit }: OpenPositionsProps) {
  const open = trades.filter((t) => t.status !== 'CLOSED');

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold tracking-tight text-[#F1F5F9]">Open Paper Positions</h2>
        <p className="text-xs text-[#94A3B8]">
          Mark-to-market unrealized PnL computed from live Binance USD-M Futures prices. Open trades are excluded from win/loss statistics.
        </p>
      </div>

      <div className="bg-[#111826] border border-[#1F2A3F] rounded-md overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#1F2A3F] text-[10px] uppercase tracking-wider text-[#64748B] font-mono">
                <th className="py-2.5 px-3">Symbol</th>
                <th className="py-2.5 px-3">Side</th>
                <th className="py-2.5 px-3 text-right">Entry</th>
                <th className="py-2.5 px-3 text-right">Live</th>
                <th className="py-2.5 px-3 text-right">SL / TP1 / TP2 / TP3</th>
                <th className="py-2.5 px-3 text-right">Remaining</th>
                <th className="py-2.5 px-3 text-right">Realized</th>
                <th className="py-2.5 px-3 text-right">Unrealized</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#182235] font-mono tabular-nums">
              {open.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-[#64748B]">
                    No open paper positions.
                  </td>
                </tr>
              ) : (
                open.map((t) => {
                  const lp = livePrices[t.symbol];
                  const hasLive = lp !== undefined && Number.isFinite(lp) && lp > 0;
                  const dir = t.side === 'LONG' ? 1 : -1;
                  const remQty = t.quantity * t.remainingFraction;
                  const unrealized = hasLive ? (lp - t.entryPrice) * dir * remQty : null;
                  const busy = busyId === t.id;
                  return (
                    <tr key={t.id} className="hover:bg-[#141D2E]">
                      <td className="py-2.5 px-3 font-semibold text-[#F1F5F9]">
                        {t.symbol}
                        <div className="text-[10px] text-[#64748B] font-normal">{t.status}</div>
                      </td>
                      <td className={`py-2.5 px-3 ${t.side === 'LONG' ? 'text-[#22C55E]' : 'text-[#EF4444]'}`}>{t.side}</td>
                      <td className="py-2.5 px-3 text-right text-[#F1F5F9]">{fmtPrice(t.entryPrice)}</td>
                      <td className="py-2.5 px-3 text-right text-[#38BDF8]">{lp ? fmtPrice(lp) : 'DATA UNAVAILABLE'}</td>
                      <td className="py-2.5 px-3 text-right text-[11px] text-[#94A3B8]">
                        <span className="text-[#EF4444]">{fmtPrice(t.stopLoss)}</span> /{' '}
                        <span className={t.tp1Hit ? 'line-through text-[#64748B]' : 'text-[#22C55E]'}>{fmtPrice(t.tp1)}</span> /{' '}
                        <span className={t.tp2Hit ? 'line-through text-[#64748B]' : 'text-[#22C55E]'}>{fmtPrice(t.tp2)}</span> /{' '}
                        <span className={t.tp3Hit ? 'line-through text-[#64748B]' : 'text-[#22C55E]'}>{fmtPrice(t.tp3)}</span>
                      </td>
                      <td className="py-2.5 px-3 text-right text-[#CBD5E1]">{(t.remainingFraction * 100).toFixed(0)}%</td>
                      <td className={`py-2.5 px-3 text-right ${t.realizedPnlUsd >= 0 ? 'text-[#22C55E]' : 'text-[#EF4444]'}`}>
                        {fmtUsd(t.realizedPnlUsd)}
                      </td>
                      <td className={`py-2.5 px-3 text-right ${unrealized === null ? 'text-[#64748B]' : unrealized >= 0 ? 'text-[#22C55E]' : 'text-[#EF4444]'}`}>
                        {unrealized !== null ? fmtUsd(unrealized) : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-1.5">
                        {!t.tp1Hit && (
                          <button
                            type="button"
                            disabled={busy || !lp}
                            onClick={() => onExit(t, 'TP1 33%', 0.33, false, 'tp1Hit')}
                            className="px-2 py-1 text-[10px] bg-[#161F31] hover:bg-[#1F2A3F] border border-[#2B3954] rounded text-[#22C55E] cursor-pointer disabled:opacity-40"
                          >
                            TP1
                          </button>
                        )}
                        {!t.tp2Hit && (
                          <button
                            type="button"
                            disabled={busy || !lp}
                            onClick={() => onExit(t, 'TP2 33%', 0.33, false, 'tp2Hit')}
                            className="px-2 py-1 text-[10px] bg-[#161F31] hover:bg-[#1F2A3F] border border-[#2B3954] rounded text-[#22C55E] cursor-pointer disabled:opacity-40"
                          >
                            TP2
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busy || !lp}
                          onClick={() => onExit(t, 'MANUAL CLOSE', t.remainingFraction, true)}
                          className="px-2 py-1 text-[10px] bg-[#1A1215] hover:bg-[#2A181D] border border-[#4C1D24] rounded text-[#EF4444] cursor-pointer disabled:opacity-40"
                        >
                          Close
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function ClosedJournalView({ trades }: { trades: PaperTradeRecord[] }) {
  const closed = useMemo(
    () =>
      trades
        .filter((t) => t.status === 'CLOSED')
        .sort((a, b) => Date.parse(b.closedAt ?? b.updatedAt) - Date.parse(a.closedAt ?? a.updatedAt)),
    [trades],
  );

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold tracking-tight text-[#F1F5F9]">Closed Trade Journal</h2>
        <p className="text-xs text-[#94A3B8]">
          Immutable realized paper-trade ledger including simulated fees, slippage bps, exit reasons, and realized R-multiples.
        </p>
      </div>

      <div className="bg-[#111826] border border-[#1F2A3F] rounded-md overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#1F2A3F] text-[10px] uppercase tracking-wider text-[#64748B] font-mono">
                <th className="py-2.5 px-3">Closed</th>
                <th className="py-2.5 px-3">Symbol</th>
                <th className="py-2.5 px-3">Side</th>
                <th className="py-2.5 px-3">Setup / TF</th>
                <th className="py-2.5 px-3 text-right">Entry</th>
                <th className="py-2.5 px-3 text-right">Exit</th>
                <th className="py-2.5 px-3 text-right">Entry Fee</th>
                <th className="py-2.5 px-3 text-right">Realized PnL</th>
                <th className="py-2.5 px-3 text-right">R-Mult</th>
                <th className="py-2.5 px-3">Exit Reason</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#182235] font-mono tabular-nums">
              {closed.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-10 text-center text-[#64748B]">
                    No closed paper trades recorded yet.
                  </td>
                </tr>
              ) : (
                closed.map((t) => (
                  <tr key={t.id} className="hover:bg-[#141D2E]">
                    <td className="py-2 px-3 text-[#94A3B8] whitespace-nowrap">{fmtDateTime(t.closedAt ?? t.updatedAt)}</td>
                    <td className="py-2 px-3 font-semibold text-[#F1F5F9]">{t.symbol}</td>
                    <td className={`py-2 px-3 ${t.side === 'LONG' ? 'text-[#22C55E]' : 'text-[#EF4444]'}`}>{t.side}</td>
                    <td className="py-2 px-3 text-[#CBD5E1]">{t.setupType.replace(/_/g, ' ')} · {t.timeframe.toUpperCase()}</td>
                    <td className="py-2 px-3 text-right text-[#CBD5E1]">{fmtPrice(t.entryPrice)}</td>
                    <td className="py-2 px-3 text-right text-[#F1F5F9]">{fmtPrice(t.exitPrice)}</td>
                    <td className="py-2 px-3 text-right text-[#94A3B8]">{fmtUsd(t.entryFeeUsd)}</td>
                    <td className={`py-2 px-3 text-right font-semibold ${t.realizedPnlUsd >= 0 ? 'text-[#22C55E]' : 'text-[#EF4444]'}`}>
                      {fmtUsd(t.realizedPnlUsd)}
                    </td>
                    <td className={`py-2 px-3 text-right ${(t.realizedRMultiple ?? 0) >= 0 ? 'text-[#22C55E]' : 'text-[#EF4444]'}`}>
                      {t.realizedRMultiple !== undefined ? `${t.realizedRMultiple >= 0 ? '+' : ''}${t.realizedRMultiple.toFixed(2)}R` : '—'}
                    </td>
                    <td className="py-2 px-3 text-[#94A3B8] max-w-[200px] truncate">{t.exitReason ?? '—'}</td>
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

export function ForwardPerformanceView({
  trades,
  startingBalance,
}: {
  trades: PaperTradeRecord[];
  startingBalance: number;
}) {
  const stats = useMemo(
    () => computeForwardPerformance(trades, startingBalance),
    [trades, startingBalance],
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-[#F1F5F9]">Forward Performance</h2>
          <p className="text-xs text-[#94A3B8]">
            Realized forward paper-trading outcomes only. Historical backtesting is intentionally excluded.
          </p>
        </div>
        <div className="font-mono text-xs text-[#EAB308]">
          Sample Reliability: {stats.sampleReliability} · Open Excluded: {stats.openTradesExcluded}
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3 font-mono tabular-nums">
        {[
          { label: 'Evaluated Closed', val: String(stats.evaluatedClosedTrades), sub: `${stats.evaluationPeriodDays}d period` },
          { label: 'Win Rate', val: fmtPct(stats.winRatePct, 1) },
          { label: 'Long / Short WR', val: `${stats.longWinRatePct !== null ? `${stats.longWinRatePct.toFixed(0)}%` : '—'} / ${stats.shortWinRatePct !== null ? `${stats.shortWinRatePct.toFixed(0)}%` : '—'}` },
          { label: 'Avg R-Multiple', val: stats.avgRMultiple !== null ? `${stats.avgRMultiple >= 0 ? '+' : ''}${stats.avgRMultiple.toFixed(2)}R` : 'DATA UNAVAILABLE' },
          { label: 'Expectancy / Trade', val: stats.expectancyUsd !== null ? fmtUsd(stats.expectancyUsd) : 'DATA UNAVAILABLE' },
          { label: 'Profit Factor', val: stats.profitFactor !== null ? stats.profitFactor.toFixed(2) : '—' },
          { label: 'Max Drawdown', val: fmtUsd(stats.maxDrawdownUsd), sub: fmtPct(stats.maxDrawdownPct, 2) },
          { label: 'TP1 Hit Rate', val: fmtPct(stats.tp1HitRatePct, 1) },
          { label: 'TP2 Hit Rate', val: fmtPct(stats.tp2HitRatePct, 1) },
          { label: 'TP3 Hit Rate', val: fmtPct(stats.tp3HitRatePct, 1) },
          { label: 'Stop-Loss Rate', val: fmtPct(stats.stopLossRatePct, 1) },
          { label: 'Open Excluded', val: String(stats.openTradesExcluded) },
        ].map((k) => (
          <div key={k.label} className="bg-[#111826] border border-[#1F2A3F] rounded-md p-3">
            <div className="text-[10px] uppercase text-[#64748B]">{k.label}</div>
            <div className="text-sm font-semibold text-[#F1F5F9] mt-1">{k.val}</div>
            {k.sub && <div className="text-[10px] text-[#94A3B8] mt-0.5">{k.sub}</div>}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {[
          { title: 'By Symbol', rows: stats.bySymbol, mode: 'pnl' as const },
          { title: 'By Setup Type', rows: stats.bySetup, mode: 'r' as const },
          { title: 'By Timeframe', rows: stats.byTimeframe, mode: 'r' as const },
          { title: 'By Volatility Regime', rows: stats.byRegime, mode: 'r' as const },
        ].map((blk) => (
          <div key={blk.title} className="bg-[#111826] border border-[#1F2A3F] rounded-md p-4 text-xs font-mono">
            <div className="text-[#F1F5F9] font-medium font-sans mb-2">{blk.title}</div>
            {blk.rows.length === 0 ? (
              <div className="text-[#64748B]">No closed trades in this cohort yet.</div>
            ) : (
              <div className="divide-y divide-[#182235] tabular-nums">
                {blk.rows.map((r) => (
                  <div key={r.key} className="py-1.5 flex items-center justify-between gap-2">
                    <span className="text-[#CBD5E1]">{r.key}</span>
                    <span className="text-[#94A3B8]">{r.trades} tr · {r.winRatePct.toFixed(0)}% WR</span>
                    <span className="text-[#F1F5F9]">
                      {blk.mode === 'pnl' && 'netPnlUsd' in r
                        ? fmtUsd(r.netPnlUsd)
                        : 'avgR' in r
                          ? `${r.avgR >= 0 ? '+' : ''}${r.avgR.toFixed(2)}R`
                          : '—'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
