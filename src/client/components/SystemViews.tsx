import { useEffect, useState } from 'react';
import { RefreshCw, Save } from 'lucide-react';
import { DEFAULT_TERMINAL_SETTINGS, terminalSettingsSchema } from '../../shared/schemas';
import type {
  DataHealthSnapshot,
  EntryStyle,
  PaperTradeRecord,
  TerminalSettings,
} from '../../shared/types';
import { fmtPct, fmtTime, fmtUsd } from '../lib/format';

export function RiskManagementView({
  settings,
  trades,
}: {
  settings: TerminalSettings;
  trades: PaperTradeRecord[];
}) {
  const { risk } = settings;
  const open = trades.filter((t) => t.status !== 'CLOSED');
  const closed = trades.filter((t) => t.status === 'CLOSED');
  const dayStart = new Date();
  dayStart.setUTCHours(0, 0, 0, 0);
  const dailyRealized = closed
    .filter((t) => Date.parse(t.closedAt ?? t.updatedAt) >= dayStart.getTime())
    .reduce((s, t) => s + t.realizedPnlUsd, 0);
  const dailyLossPct = dailyRealized < 0 ? (Math.abs(dailyRealized) / risk.virtualStartingBalance) * 100 : 0;

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold tracking-tight text-[#F1F5F9]">Risk Management</h2>
        <p className="text-xs text-[#94A3B8]">
          Active account protection guardrails enforced before any paper position can open.
        </p>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 font-mono tabular-nums">
        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-3">
          <div className="text-[10px] uppercase text-[#64748B]">Concurrent Trades</div>
          <div className={`text-lg font-semibold mt-1 ${open.length >= risk.maxConcurrentTrades ? 'text-[#EF4444]' : 'text-[#22C55E]'}`}>
            {open.length} / {risk.maxConcurrentTrades}
          </div>
        </div>
        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-3">
          <div className="text-[10px] uppercase text-[#64748B]">Daily Realized Loss</div>
          <div className={`text-lg font-semibold mt-1 ${dailyLossPct >= risk.maxDailyLossPct ? 'text-[#EF4444]' : 'text-[#F1F5F9]'}`}>
            {fmtPct(dailyLossPct, 2)} / {fmtPct(risk.maxDailyLossPct, 1)}
          </div>
        </div>
        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-3">
          <div className="text-[10px] uppercase text-[#64748B]">Event Risk Pause</div>
          <div className={`text-lg font-semibold mt-1 ${risk.eventRiskPause ? 'text-[#EF4444]' : 'text-[#22C55E]'}`}>
            {risk.eventRiskPause ? 'PAUSED' : 'CLEAR'}
          </div>
        </div>
        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-3">
          <div className="text-[10px] uppercase text-[#64748B]">Max Leverage Cap</div>
          <div className="text-lg font-semibold mt-1 text-[#F1F5F9]">{risk.maxLeverage}x</div>
        </div>
      </div>

      <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-4 grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-2 text-xs font-mono tabular-nums">
        {[
          ['Virtual Starting Balance', fmtUsd(risk.virtualStartingBalance)],
          ['Risk Per Trade', fmtPct(risk.riskPerTradePct, 2)],
          ['Min Risk:Reward', `1:${risk.minRiskReward.toFixed(2)}`],
          ['Taker Fee Assumption', `${risk.takerFeeBps} bps`],
          ['Slippage Assumption', `${risk.slippageBps} bps`],
          ['Max Entry Spread', `${risk.maxSpreadBpsForEntry} bps`],
          ['Max Abs Funding', `${risk.maxFundingAbsPct}%`],
          ['Cooldown Trigger', `${risk.cooldownLossesThreshold} losses → ${risk.cooldownMinutes}m`],
          ['Block Extreme Volatility', risk.blockExtremeVolatility ? 'ENABLED' : 'DISABLED'],
          ['Block Choppy Market', risk.blockChoppyMarket ? 'ENABLED' : 'DISABLED'],
        ].map(([k, v]) => (
          <div key={k} className="flex justify-between py-1.5 border-b border-[#182235]">
            <span className="text-[#94A3B8]">{k}</span>
            <span className="text-[#F1F5F9]">{v}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function DataHealthView({
  health,
  onRefresh,
}: {
  health: DataHealthSnapshot | null;
  onRefresh: () => void;
}) {
  if (!health) {
    return (
      <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-6 text-xs font-mono text-[#EF4444]">
        CONNECTION ERROR — Unable to retrieve server-side data health snapshot.
      </div>
    );
  }

  const stateColor = (s: string) =>
    s === 'CONNECTED' ? 'text-[#22C55E]' : s === 'CONNECTING' || s === 'RECONNECTING' ? 'text-[#EAB308]' : 'text-[#EF4444]';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-[#F1F5F9]">Data Health & Connection Status</h2>
          <p className="text-xs text-[#94A3B8] font-mono">
            Exchange: {health.exchange} · Server-side ingestion only
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#161F31] hover:bg-[#1F2A3F] border border-[#2B3954] rounded text-[#F1F5F9] cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Check Health
        </button>
      </div>

      {health.staleDataLocked && (
        <div className="px-3 py-2 text-xs font-mono text-[#EF4444] bg-[#1A1215] border border-[#4C1D24] rounded">
          STALE-DATA LOCK ACTIVE: {health.staleLockReason ?? 'Market data exceeded freshness threshold.'}
        </div>
      )}
      {health.driftWarning && (
        <div className="px-3 py-2 text-xs font-mono text-[#F97316] bg-[#1F1710] border border-[#593314] rounded">
          DRIFT WARNING: {health.driftWarning}
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 font-mono tabular-nums text-xs">
        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-3">
          <div className="text-[10px] uppercase text-[#64748B]">REST Status</div>
          <div className={`text-sm font-semibold mt-1 ${stateColor(health.restStatus)}`}>{health.restStatus}</div>
          <div className="text-[10px] text-[#94A3B8]">Last: {fmtTime(health.lastRestSuccessAt)}</div>
        </div>
        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-3">
          <div className="text-[10px] uppercase text-[#64748B]">Market WS</div>
          <div className={`text-sm font-semibold mt-1 ${stateColor(health.wsStatus)}`}>{health.wsStatus}</div>
          <div className="text-[10px] text-[#94A3B8]">Last: {fmtTime(health.lastWsMessageAt)}</div>
        </div>
        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-3">
          <div className="text-[10px] uppercase text-[#64748B]">Liquidation WS</div>
          <div className={`text-sm font-semibold mt-1 ${stateColor(health.liquidationWsStatus)}`}>{health.liquidationWsStatus}</div>
          <div className="text-[10px] text-[#94A3B8]">Reconnects: {health.reconnectAttempts}</div>
        </div>
        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-3">
          <div className="text-[10px] uppercase text-[#64748B]">Freshness / Weight</div>
          <div className="text-sm font-semibold mt-1 text-[#F1F5F9]">
            {health.freshnessMs !== null ? `${(health.freshnessMs / 1000).toFixed(1)}s` : '—'}
          </div>
          <div className="text-[10px] text-[#94A3B8]">
            1m Weight: {health.rateLimitUsedWeight1m ?? '—'} · Skew: {health.clockSkewMs !== null ? `${health.clockSkewMs}ms` : '—'}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-4 text-xs font-mono">
          <div className="text-[#F1F5F9] font-medium font-sans mb-2">Recent Ingestion Events</div>
          <div className="divide-y divide-[#182235] max-h-64 overflow-y-auto">
            {health.recentEvents.length === 0 ? (
              <div className="text-[#64748B] py-4">No events logged yet.</div>
            ) : (
              health.recentEvents.slice(0, 25).map((e) => (
                <div key={e.id} className="py-1.5 flex items-start justify-between gap-2 text-[11px]">
                  <span className={e.level === 'ERROR' ? 'text-[#EF4444]' : e.level === 'WARN' ? 'text-[#EAB308]' : 'text-[#38BDF8]'}>
                    {e.category}
                  </span>
                  <span className="text-[#CBD5E1] flex-1">{e.message}</span>
                  <span className="text-[#64748B] shrink-0">{fmtTime(e.timestamp)}</span>
                </div>
              ))
            )}
          </div>
        </div>
        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-4 text-xs font-mono">
          <div className="text-[#F1F5F9] font-medium font-sans mb-2">Server Errors</div>
          <div className="divide-y divide-[#182235] max-h-64 overflow-y-auto">
            {health.serverErrors.length === 0 ? (
              <div className="text-[#22C55E] py-4">No server errors reported.</div>
            ) : (
              health.serverErrors.slice(0, 20).map((e) => (
                <div key={e.id} className="py-1.5 space-y-0.5 text-[11px]">
                  <div className="flex justify-between">
                    <span className="text-[#EF4444]">{e.endpoint}</span>
                    <span className="text-[#64748B]">{fmtTime(e.timestamp)}</span>
                  </div>
                  <div className="text-[#CBD5E1]">{e.message}</div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

const ENTRY_STYLES: EntryStyle[] = [
  'BREAKOUT_RETEST',
  'LIQUIDITY_SWEEP_REVERSAL',
  'TREND_CONTINUATION',
  'SR_REJECTION',
];

export function SettingsView({
  settings,
  signedIn,
  onSave,
  onSignIn,
}: {
  settings: TerminalSettings;
  signedIn: boolean;
  onSave: (next: TerminalSettings) => Promise<void>;
  onSignIn: () => void;
}) {
  const [draft, setDraft] = useState<TerminalSettings>(settings);
  const [status, setStatus] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  const weightTotal = Object.values(draft.weights).reduce((s, v) => s + Number(v || 0), 0);

  const handleSave = async () => {
    setStatus(null);
    setErrMsg(null);
    const parsed = terminalSettingsSchema.safeParse(draft);
    if (!parsed.success) {
      setErrMsg(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join(' | '));
      return;
    }
    setSaving(true);
    try {
      await onSave(parsed.data);
      setStatus('Settings validated, synced to server engine, and persisted.');
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const toggleStyle = (style: EntryStyle) => {
    const exists = draft.enabledEntryStyles.includes(style);
    if (exists && draft.enabledEntryStyles.length === 1) return;
    setDraft({
      ...draft,
      enabledEntryStyles: exists
        ? draft.enabledEntryStyles.filter((s) => s !== style)
        : [...draft.enabledEntryStyles, style],
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-[#F1F5F9]">Settings</h2>
          <p className="text-xs text-[#94A3B8]">
            Configure scanner filters, confluence weights, risk limits, and stale-data lock thresholds.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setDraft(DEFAULT_TERMINAL_SETTINGS)}
            className="px-3 py-1.5 text-xs bg-[#161F31] hover:bg-[#1F2A3F] border border-[#2B3954] rounded text-[#CBD5E1] cursor-pointer"
          >
            Reset Defaults
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#38BDF8] text-[#0B0F17] rounded cursor-pointer disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </div>

      {!signedIn && (
        <div className="flex items-center justify-between px-3 py-2 text-xs font-mono text-[#EAB308] bg-[#1F1B10] border border-[#594A14] rounded">
          <span>Not signed in — settings apply to the active server session only until you sign in.</span>
          <button type="button" onClick={onSignIn} className="text-[#38BDF8] hover:underline cursor-pointer">
            Sign in
          </button>
        </div>
      )}
      {errMsg && (
        <div className="px-3 py-2 text-xs font-mono text-[#EF4444] bg-[#1A1215] border border-[#4C1D24] rounded">
          {errMsg}
        </div>
      )}
      {status && (
        <div className="px-3 py-2 text-xs font-mono text-[#22C55E] bg-[#0F1F16] border border-[#1D4C2D] rounded">
          {status}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs font-mono">
        {/* Scanner Filters */}
        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-4 space-y-3">
          <div className="text-sm font-medium text-[#F1F5F9] font-sans">Scanner Filters</div>
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-[10px] text-[#64748B] uppercase">Min 24h Vol (USD)</span>
              <input
                type="number"
                value={draft.scanner.minVolume24hUsd}
                onChange={(e) => setDraft({ ...draft, scanner: { ...draft.scanner, minVolume24hUsd: Number(e.target.value) } })}
                className="w-full px-2 py-1.5 bg-[#0E1420] border border-[#1F2A3F] rounded text-[#F1F5F9]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-[#64748B] uppercase">Min Depth (USD)</span>
              <input
                type="number"
                value={draft.scanner.minLiquidityDepthUsd}
                onChange={(e) => setDraft({ ...draft, scanner: { ...draft.scanner, minLiquidityDepthUsd: Number(e.target.value) } })}
                className="w-full px-2 py-1.5 bg-[#0E1420] border border-[#1F2A3F] rounded text-[#F1F5F9]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-[#64748B] uppercase">Max Spread (bps)</span>
              <input
                type="number"
                step="0.5"
                value={draft.scanner.maxSpreadBps}
                onChange={(e) => setDraft({ ...draft, scanner: { ...draft.scanner, maxSpreadBps: Number(e.target.value) } })}
                className="w-full px-2 py-1.5 bg-[#0E1420] border border-[#1F2A3F] rounded text-[#F1F5F9]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-[#64748B] uppercase">Min Volatility (%)</span>
              <input
                type="number"
                step="0.1"
                value={draft.scanner.minVolatilityPct}
                onChange={(e) => setDraft({ ...draft, scanner: { ...draft.scanner, minVolatilityPct: Number(e.target.value) } })}
                className="w-full px-2 py-1.5 bg-[#0E1420] border border-[#1F2A3F] rounded text-[#F1F5F9]"
              />
            </label>
          </div>
          <label className="flex items-center gap-2 text-[#CBD5E1] cursor-pointer">
            <input
              type="checkbox"
              checked={draft.scanner.onlyPerpetualTrading}
              onChange={(e) => setDraft({ ...draft, scanner: { ...draft.scanner, onlyPerpetualTrading: e.target.checked } })}
              className="accent-[#38BDF8]"
            />
            Only TRADING Perpetual Contracts
          </label>
        </div>

        {/* Risk Configuration */}
        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-4 space-y-3">
          <div className="text-sm font-medium text-[#F1F5F9] font-sans">Risk & Execution Assumptions</div>
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-[10px] text-[#64748B] uppercase">Start Balance ($)</span>
              <input
                type="number"
                value={draft.risk.virtualStartingBalance}
                onChange={(e) => setDraft({ ...draft, risk: { ...draft.risk, virtualStartingBalance: Number(e.target.value) } })}
                className="w-full px-2 py-1.5 bg-[#0E1420] border border-[#1F2A3F] rounded text-[#F1F5F9]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-[#64748B] uppercase">Risk / Trade (%)</span>
              <input
                type="number"
                step="0.1"
                value={draft.risk.riskPerTradePct}
                onChange={(e) => setDraft({ ...draft, risk: { ...draft.risk, riskPerTradePct: Number(e.target.value) } })}
                className="w-full px-2 py-1.5 bg-[#0E1420] border border-[#1F2A3F] rounded text-[#F1F5F9]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-[#64748B] uppercase">Max Leverage</span>
              <input
                type="number"
                value={draft.risk.maxLeverage}
                onChange={(e) => setDraft({ ...draft, risk: { ...draft.risk, maxLeverage: Number(e.target.value) } })}
                className="w-full px-2 py-1.5 bg-[#0E1420] border border-[#1F2A3F] rounded text-[#F1F5F9]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-[#64748B] uppercase">Min R:R</span>
              <input
                type="number"
                step="0.1"
                value={draft.risk.minRiskReward}
                onChange={(e) => setDraft({ ...draft, risk: { ...draft.risk, minRiskReward: Number(e.target.value) } })}
                className="w-full px-2 py-1.5 bg-[#0E1420] border border-[#1F2A3F] rounded text-[#F1F5F9]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-[#64748B] uppercase">Max Daily Loss (%)</span>
              <input
                type="number"
                step="0.5"
                value={draft.risk.maxDailyLossPct}
                onChange={(e) => setDraft({ ...draft, risk: { ...draft.risk, maxDailyLossPct: Number(e.target.value) } })}
                className="w-full px-2 py-1.5 bg-[#0E1420] border border-[#1F2A3F] rounded text-[#F1F5F9]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-[#64748B] uppercase">Max Concurrent</span>
              <input
                type="number"
                value={draft.risk.maxConcurrentTrades}
                onChange={(e) => setDraft({ ...draft, risk: { ...draft.risk, maxConcurrentTrades: Number(e.target.value) } })}
                className="w-full px-2 py-1.5 bg-[#0E1420] border border-[#1F2A3F] rounded text-[#F1F5F9]"
              />
            </label>
          </div>
          <div className="flex flex-wrap gap-4 pt-1">
            <label className="flex items-center gap-1.5 text-[#CBD5E1] cursor-pointer">
              <input
                type="checkbox"
                checked={draft.risk.eventRiskPause}
                onChange={(e) => setDraft({ ...draft, risk: { ...draft.risk, eventRiskPause: e.target.checked } })}
                className="accent-[#EF4444]"
              />
              Event Risk Pause
            </label>
            <label className="flex items-center gap-1.5 text-[#CBD5E1] cursor-pointer">
              <input
                type="checkbox"
                checked={draft.risk.blockExtremeVolatility}
                onChange={(e) => setDraft({ ...draft, risk: { ...draft.risk, blockExtremeVolatility: e.target.checked } })}
                className="accent-[#38BDF8]"
              />
              Block Extreme Vol
            </label>
            <label className="flex items-center gap-1.5 text-[#CBD5E1] cursor-pointer">
              <input
                type="checkbox"
                checked={draft.risk.blockChoppyMarket}
                onChange={(e) => setDraft({ ...draft, risk: { ...draft.risk, blockChoppyMarket: e.target.checked } })}
                className="accent-[#38BDF8]"
              />
              Block Choppy Market
            </label>
          </div>
        </div>

        {/* Confluence Weights */}
        <div className="bg-[#111826] border border-[#1F2A3F] rounded-md p-4 space-y-3 lg:col-span-2">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-[#F1F5F9] font-sans">10-Factor Confluence Weights</span>
            <span className={`text-xs tabular-nums ${weightTotal === 100 ? 'text-[#22C55E]' : 'text-[#EAB308]'}`}>
              Sum: {weightTotal}% (normalized during scoring)
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            {(Object.keys(draft.weights) as (keyof TerminalSettings['weights'])[]).map((key) => (
              <label key={key} className="space-y-1">
                <span className="text-[10px] text-[#64748B] uppercase">{key}</span>
                <input
                  type="number"
                  min={0}
                  max={50}
                  value={draft.weights[key]}
                  onChange={(e) => setDraft({ ...draft, weights: { ...draft.weights, [key]: Number(e.target.value) } })}
                  className="w-full px-2 py-1.5 bg-[#0E1420] border border-[#1F2A3F] rounded text-[#F1F5F9]"
                />
              </label>
            ))}
          </div>

          <div className="pt-3 border-t border-[#1F2A3F] flex flex-wrap items-center gap-4">
            <span className="text-[10px] text-[#64748B] uppercase">Enabled Entry Styles:</span>
            {ENTRY_STYLES.map((style) => (
              <label key={style} className="inline-flex items-center gap-1.5 text-[#CBD5E1] cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.enabledEntryStyles.includes(style)}
                  onChange={() => toggleStyle(style)}
                  className="accent-[#38BDF8]"
                />
                {style.replace(/_/g, ' ')}
              </label>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
