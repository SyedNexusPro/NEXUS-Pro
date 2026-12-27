import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Activity,
  BarChart3,
  BookOpen,
  CandlestickChart,
  Gauge,
  Globe2,
  Layers,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  Newspaper,
  Radar,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  Target,
  TrendingUp,
  Wallet,
  X,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { DEFAULT_EXIT_POLICY, DEFAULT_TERMINAL_SETTINGS } from './shared/schemas';
import type {
  DataHealthSnapshot,
  ExitPolicyConfig,
  FullSymbolWorkspace,
  MLReadinessState,
  NewsFeedSnapshot,
  PaperTradeRecord,
  PersistedSignal,
  ScannerRow,
  SectionId,
  SignalCandidate,
  TerminalSettings,
  TradeHealthSnapshot,
} from './shared/types';
import {
  auth,
  signInGoogle,
  signOutGoogle,
  testFirestoreConnection,
} from './client/lib/firebase';
import {
  executePartialOrFullPaperExit,
  loadOrCreateSettings,
  openPaperTradeRecord,
  persistSignalWithEvidence,
  saveSettings,
  subscribePaperTrades,
  subscribeSignals,
  updatePaperTradeStopLoss,
} from './client/lib/firestoreRepo';
import { OverviewView } from './client/components/OverviewView';
import { ScannerView } from './client/components/ScannerView';
import { SignalCenterView, SignalDetailView } from './client/components/SignalViews';
import {
  BTCETHContextView,
  ChartsView,
  DerivativesView,
  SMCView,
  SRZonesView,
} from './client/components/AnalysisViews';
import {
  ClosedJournalView,
  ForwardPerformanceView,
  OpenPositionsView,
  PaperTradingTicketView,
} from './client/components/PaperTradingViews';
import {
  DataHealthView,
  RiskManagementView,
  SettingsView,
} from './client/components/SystemViews';
import {
  NewsAndForwardMLView,
  TradeHealthDashboardView,
  WyckoffRegimeView,
} from './client/components/IntelligenceViews';

interface NavGroup {
  label: string;
  items: { id: SectionId; label: string; icon: LucideIcon }[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Markets',
    items: [
      { id: 'overview', label: 'Market Overview', icon: LayoutDashboard },
      { id: 'scanner', label: 'Live Market Scanner', icon: Radar },
      { id: 'signals', label: 'Signal Center', icon: Zap },
      { id: 'signal-detail', label: 'Detailed Analysis', icon: Target },
    ],
  },
  {
    label: 'Structure',
    items: [
      { id: 'charts', label: 'Multi-TF Charts', icon: CandlestickChart },
      { id: 'sr-zones', label: 'Support & Resistance', icon: Layers },
      { id: 'smc', label: 'Liquidity & SMC', icon: Activity },
      { id: 'wyckoff-regime', label: 'Wyckoff & Regime', icon: Sparkles },
      { id: 'derivatives', label: 'Funding & OI', icon: BarChart3 },
      { id: 'context', label: 'BTC / ETH Context', icon: Globe2 },
    ],
  },
  {
    label: 'Paper Trading',
    items: [
      { id: 'paper', label: 'Paper Trading', icon: Wallet },
      { id: 'positions', label: 'Open Positions', icon: TrendingUp },
      { id: 'trade-health', label: 'Trade Health', icon: Stethoscope },
      { id: 'journal', label: 'Closed Trade Journal', icon: BookOpen },
      { id: 'performance', label: 'Forward Performance', icon: Gauge },
    ],
  },
  {
    label: 'Intelligence & System',
    items: [
      { id: 'news-intel', label: 'News & Forward ML', icon: Newspaper },
      { id: 'risk', label: 'Risk Management', icon: ShieldCheck },
      { id: 'data-health', label: 'Data Health', icon: Activity },
      { id: 'settings', label: 'Settings', icon: Settings },
    ],
  },
];

const QUICK_SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT'];

export default function App() {
  const [section, setSection] = useState<SectionId>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activeSymbol, setActiveSymbol] = useState('BTCUSDT');

  const [user, setUser] = useState<User | null>(null);
  const [settings, setSettings] = useState<TerminalSettings>(DEFAULT_TERMINAL_SETTINGS);
  const [persistedSignals, setPersistedSignals] = useState<PersistedSignal[]>([]);
  const [paperTrades, setPaperTrades] = useState<PaperTradeRecord[]>([]);
  const [firestoreError, setFirestoreError] = useState<string | null>(null);

  const [scannerRows, setScannerRows] = useState<ScannerRow[]>([]);
  const [scannerMeta, setScannerMeta] = useState<{ totalUniverse: number; eligibleCount: number; updatedAt: number | null }>({
    totalUniverse: 0,
    eligibleCount: 0,
    updatedAt: null,
  });
  const [scannerLoading, setScannerLoading] = useState(false);
  const [scannerError, setScannerError] = useState<string | null>(null);

  const [workspace, setWorkspace] = useState<FullSymbolWorkspace | null>(null);
  const [health, setHealth] = useState<DataHealthSnapshot | null>(null);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [wsClientConnected, setWsClientConnected] = useState(false);

  const [draftSignal, setDraftSignal] = useState<SignalCandidate | null>(null);
  const [savingSignal, setSavingSignal] = useState(false);
  const [signalFeedback, setSignalFeedback] = useState<string | null>(null);
  const [submittingTrade, setSubmittingTrade] = useState(false);
  const [busyTradeId, setBusyTradeId] = useState<string | null>(null);

  const [exitPolicy, setExitPolicy] = useState<ExitPolicyConfig>(() => {
    try {
      const raw = window.localStorage.getItem('nexus_exit_policy');
      if (raw) return { ...DEFAULT_EXIT_POLICY, ...(JSON.parse(raw) as Partial<ExitPolicyConfig>), autoCloseRealPositions: false };
    } catch {
      // ignore storage errors
    }
    return DEFAULT_EXIT_POLICY;
  });
  const [swingLookbackBars, setSwingLookbackBars] = useState<number>(() => {
    try {
      const raw = Number(window.localStorage.getItem('nexus_swing_bars'));
      if (raw >= 2 && raw <= 8) return raw;
    } catch {
      // ignore
    }
    return 3;
  });
  const [healthSnapshots, setHealthSnapshots] = useState<TradeHealthSnapshot[]>([]);
  const [healthLoading, setHealthLoading] = useState(false);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [mlReadiness, setMlReadiness] = useState<MLReadinessState | null>(null);
  const [newsOverride, setNewsOverride] = useState<NewsFeedSnapshot | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const activeSymbolRef = useRef(activeSymbol);
  useEffect(() => {
    activeSymbolRef.current = activeSymbol;
  }, [activeSymbol]);

  // Firebase Auth + Firestore subscriptions
  useEffect(() => {
    void testFirestoreConnection();
    const unsubAuth = onAuthStateChanged(auth, async (u) => {
      setUser(u);
      setFirestoreError(null);
      if (!u) {
        setPersistedSignals([]);
        setPaperTrades([]);
        setSettings(DEFAULT_TERMINAL_SETTINGS);
        return;
      }
      try {
        const loaded = await loadOrCreateSettings(u.uid);
        setSettings(loaded);
        void fetch('/api/settings/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(loaded),
        });
      } catch (err) {
        setFirestoreError(err instanceof Error ? err.message : 'Unable to load settings.');
      }
    });
    return () => unsubAuth();
  }, []);

  useEffect(() => {
    if (!user) return;
    const unsubSigs = subscribeSignals(user.uid, setPersistedSignals, setFirestoreError);
    const unsubTrades = subscribePaperTrades(user.uid, setPaperTrades, setFirestoreError);
    return () => {
      unsubSigs();
      unsubTrades();
    };
  }, [user]);

  const activeDedupKeys = useMemo(
    () =>
      persistedSignals
        .filter((s) => ['WATCHING', 'CONFIRMED', 'ACTIVE', 'PARTIALLY_CLOSED'].includes(s.status))
        .map((s) => s.dedupKey)
        .slice(0, 20),
    [persistedSignals],
  );

  const fetchScanner = useCallback(async () => {
    setScannerLoading(true);
    setScannerError(null);
    try {
      const res = await fetch('/api/scanner');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as {
        rows: ScannerRow[];
        totalUniverse: number;
        eligibleCount: number;
        updatedAt: number;
      };
      setScannerRows(data.rows ?? []);
      setScannerMeta({
        totalUniverse: data.totalUniverse ?? 0,
        eligibleCount: data.eligibleCount ?? 0,
        updatedAt: data.updatedAt ?? Date.now(),
      });
    } catch (err) {
      setScannerError(err instanceof Error ? err.message : 'CONNECTION ERROR');
    } finally {
      setScannerLoading(false);
    }
  }, []);

  const fetchHealth = useCallback(async () => {
    try {
      const res = await fetch('/api/health');
      if (res.ok) setHealth((await res.json()) as DataHealthSnapshot);
    } catch {
      // handled cleanly by health display
    }
  }, []);

  const fetchWorkspace = useCallback(
    async (symbol: string) => {
      setWorkspaceLoading(true);
      try {
        const qs = new URLSearchParams({ symbol });
        if (activeDedupKeys.length > 0) qs.set('dedupKeys', activeDedupKeys.join(','));
        const res = await fetch(`/api/workspace?${qs.toString()}`);
        if (res.ok) {
          setWorkspace((await res.json()) as FullSymbolWorkspace);
        }
      } catch {
        // WS or retry will recover
      } finally {
        setWorkspaceLoading(false);
      }
    },
    [activeDedupKeys],
  );

  // Initial fetches + periodic scanner/health refresh
  useEffect(() => {
    void fetchScanner();
    void fetchHealth();
    const timer = setInterval(() => {
      void fetchScanner();
      void fetchHealth();
    }, 30_000);
    return () => clearInterval(timer);
  }, [fetchScanner, fetchHealth]);

  // Fetch workspace on symbol switch
  useEffect(() => {
    void fetchWorkspace(activeSymbol);
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'subscribe', symbol: activeSymbol }));
    }
  }, [activeSymbol, fetchWorkspace]);

  // Live terminal WebSocket stream
  useEffect(() => {
    let closedByUs = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${proto}://${window.location.host}/ws/terminal`);
      wsRef.current = ws;

      ws.onopen = () => {
        setWsClientConnected(true);
        ws.send(JSON.stringify({ type: 'subscribe', symbol: activeSymbolRef.current }));
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as {
            type?: string;
            data?: FullSymbolWorkspace;
            health?: DataHealthSnapshot;
          };
          if (msg.type === 'workspace' && msg.data) {
            setWorkspace(msg.data);
            if (msg.health) setHealth(msg.health);
          }
        } catch {
          // ignore malformed frame
        }
      };
      ws.onclose = () => {
        setWsClientConnected(false);
        if (!closedByUs) {
          reconnectTimer = setTimeout(connect, 4000);
        }
      };
    };

    connect();
    return () => {
      closedByUs = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, []);

  const livePrices = useMemo(() => {
    const map: Record<string, number> = {};
    for (const r of scannerRows) map[r.symbol] = r.price;
    if (workspace?.symbol && workspace.price) map[workspace.symbol] = workspace.price;
    return map;
  }, [scannerRows, workspace]);

  const handleSelectSymbol = (symbol: string) => {
    setActiveSymbol(symbol);
    setDraftSignal(null);
    setSignalFeedback(null);
    if (section === 'scanner') setSection('overview');
  };

  const handleSaveSignal = async (sig: SignalCandidate) => {
    if (!user) return;
    setSavingSignal(true);
    setSignalFeedback(null);
    try {
      const id = await persistSignalWithEvidence(user.uid, sig);
      setSignalFeedback(`Signal persisted to Firestore (${id}).`);
    } catch (err) {
      setSignalFeedback(err instanceof Error ? err.message : 'Failed to save signal.');
    } finally {
      setSavingSignal(false);
    }
  };

  const handleExecutePaper = async (params: Omit<Parameters<typeof openPaperTradeRecord>[0], 'ownerId'>) => {
    if (!user) return;
    setSubmittingTrade(true);
    try {
      await openPaperTradeRecord({ ...params, ownerId: user.uid });
      setSection('positions');
    } finally {
      setSubmittingTrade(false);
    }
  };

  const handleExitTrade = async (
    trade: PaperTradeRecord,
    label: string,
    fraction: number,
    fullClose: boolean,
    tpFlag?: 'tp1Hit' | 'tp2Hit' | 'tp3Hit',
  ) => {
    if (!user) return;
    const lp = livePrices[trade.symbol];
    if (!lp) {
      setFirestoreError(`DATA UNAVAILABLE: No live quote available for ${trade.symbol} to execute paper exit.`);
      return;
    }
    setBusyTradeId(trade.id);
    setFirestoreError(null);
    try {
      await executePartialOrFullPaperExit({
        ownerId: user.uid,
        trade,
        label,
        fractionOfInitial: fraction,
        livePrice: lp,
        slippageBps: settings.risk.slippageBps,
        takerFeeBps: settings.risk.takerFeeBps,
        exchangeTimestamp: workspace?.exchangeEventTime ?? Date.now(),
        reason: label,
        fullClose,
        tpFlag,
      });
    } catch (err) {
      setFirestoreError(err instanceof Error ? err.message : 'Failed to execute paper exit.');
    } finally {
      setBusyTradeId(null);
    }
  };

  const handleSaveSettings = async (next: TerminalSettings) => {
    const merged: TerminalSettings = { ...next, exitPolicy, swingLookbackBars };
    const res = await fetch('/api/settings/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(merged),
    });
    if (!res.ok) throw new Error('Server rejected settings payload.');
    setSettings(merged);
    if (user) {
      await saveSettings(user.uid, next);
    }
    void fetchScanner();
    void fetchWorkspace(activeSymbol);
  };

  const openTradesList = useMemo(
    () => paperTrades.filter((t) => t.status !== 'CLOSED'),
    [paperTrades],
  );
  const closedTradesCount = paperTrades.length - openTradesList.length;

  const evaluateOpenHealth = useCallback(async () => {
    if (openTradesList.length === 0) {
      setHealthSnapshots([]);
      return;
    }
    setHealthLoading(true);
    setHealthError(null);
    try {
      const res = await fetch('/api/trade-health', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          trades: openTradesList.map((t) => ({
            id: t.id,
            symbol: t.symbol,
            side: t.side,
            entryPrice: t.entryPrice,
            stopLoss: t.stopLoss,
            tp1: t.tp1,
            tp2: t.tp2,
            tp3: t.tp3,
            quantity: t.quantity,
            remainingFraction: t.remainingFraction,
            realizedPnlUsd: t.realizedPnlUsd,
            createdAt: t.createdAt,
            timeframe: t.timeframe,
            setupType: t.setupType,
          })),
          verifiedClosedTradesCount: closedTradesCount,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as {
        snapshots: TradeHealthSnapshot[];
        mlReadiness: MLReadinessState;
      };
      setHealthSnapshots(data.snapshots ?? []);
      if (data.mlReadiness) setMlReadiness(data.mlReadiness);
    } catch (err) {
      setHealthError(err instanceof Error ? err.message : 'CONNECTION ERROR');
    } finally {
      setHealthLoading(false);
    }
  }, [openTradesList, closedTradesCount]);

  useEffect(() => {
    if (openTradesList.length === 0) {
      setHealthSnapshots([]);
      return;
    }
    void evaluateOpenHealth();
    const timer = setInterval(() => void evaluateOpenHealth(), 25_000);
    return () => clearInterval(timer);
  }, [openTradesList.length, evaluateOpenHealth]);

  const handleUpdatePolicy = (next: ExitPolicyConfig) => {
    const safe: ExitPolicyConfig = { ...next, autoCloseRealPositions: false };
    setExitPolicy(safe);
    try {
      window.localStorage.setItem('nexus_exit_policy', JSON.stringify(safe));
    } catch {
      // ignore
    }
    void fetch('/api/settings/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...settings, exitPolicy: safe, swingLookbackBars }),
    });
  };

  const handleChangeSwingBars = (bars: number) => {
    setSwingLookbackBars(bars);
    try {
      window.localStorage.setItem('nexus_swing_bars', String(bars));
    } catch {
      // ignore
    }
    void fetch('/api/settings/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...settings, exitPolicy, swingLookbackBars: bars }),
    }).then(() => void fetchWorkspace(activeSymbol));
  };

  const handleMoveStop = async (
    trade: PaperTradeRecord,
    newSl: number,
    livePrice: number,
    reason: string,
  ) => {
    if (!user) {
      setHealthError('Sign in with Google to modify paper trade stop-loss levels.');
      return;
    }
    const invalidSide = trade.side === 'LONG' ? newSl >= livePrice : newSl <= livePrice;
    if (invalidSide) {
      setHealthError(`Cannot move ${trade.side} stop-loss to ${newSl} (on wrong side of live price ${livePrice}).`);
      return;
    }
    setHealthError(null);
    setBusyTradeId(trade.id);
    try {
      await updatePaperTradeStopLoss(
        trade,
        newSl,
        livePrice,
        workspace?.exchangeEventTime ?? Date.now(),
        reason,
      );
      void evaluateOpenHealth();
    } catch (err) {
      setHealthError(err instanceof Error ? err.message : 'Failed to update stop-loss.');
    } finally {
      setBusyTradeId(null);
    }
  };

  const handleRefreshNews = async () => {
    try {
      const res = await fetch(`/api/news?symbol=${encodeURIComponent(activeSymbol)}`);
      if (res.ok) setNewsOverride((await res.json()) as NewsFeedSnapshot);
    } catch {
      // handled cleanly in view
    }
  };

  const handleToggleEventPause = () => {
    const next: TerminalSettings = {
      ...settings,
      risk: { ...settings.risk, eventRiskPause: !settings.risk.eventRiskPause },
    };
    void handleSaveSettings(next);
  };

  const activeOpenTrade = openTradesList.find((t) => t.symbol === activeSymbol) ?? null;

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full">
      <div className="px-4 py-3.5 border-b border-[#1F2A3F]">
        <div className="text-sm font-semibold tracking-tight text-[#F1F5F9]">NEXUS Terminal</div>
        <div className="text-[10px] font-mono text-[#64748B] uppercase tracking-wider mt-0.5">
          USDT-M Futures · Paper Only
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto px-2 py-3 space-y-4">
        {NAV_GROUPS.map((group) => (
          <div key={group.label} className="space-y-0.5">
            <div className="px-2.5 pb-1 text-[10px] font-mono uppercase tracking-wider text-[#64748B]">
              {group.label}
            </div>
            {group.items.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setSection(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded text-xs font-medium cursor-pointer transition-colors ${
                    active
                      ? 'bg-[#162238] text-[#F1F5F9]'
                      : 'text-[#94A3B8] hover:bg-[#141D2E] hover:text-[#CBD5E1]'
                  }`}
                >
                  <Icon className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-[#38BDF8]' : 'text-[#64748B]'}`} />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="p-3 border-t border-[#1F2A3F] text-xs">
        {user ? (
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[#F1F5F9] truncate font-medium">{user.displayName ?? user.email}</div>
              <div className="text-[10px] font-mono text-[#22C55E]">Sync Active</div>
            </div>
            <button
              type="button"
              onClick={() => void signOutGoogle()}
              title="Sign out"
              className="p-1.5 text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#161F31] rounded cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => void signInGoogle()}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-1.5 bg-[#161F31] hover:bg-[#1F2A3F] border border-[#2B3954] rounded text-[#F1F5F9] font-medium cursor-pointer"
          >
            <LogIn className="w-3.5 h-3.5" />
            Sign in with Google
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#0B0F17] text-[#F1F5F9] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-[232px] shrink-0 bg-[#0E1420] border-r border-[#1F2A3F] sticky top-0 h-screen">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-[248px] bg-[#0E1420] border-r border-[#1F2A3F] h-full">
            <div className="flex justify-end p-2 border-b border-[#1F2A3F]">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1 text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {renderSidebarContent()}
          </div>
          <div className="flex-1 bg-black/60" onClick={() => setMobileMenuOpen(false)} />
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Compact Top Bar */}
        <header className="sticky top-0 z-30 h-12 px-4 bg-[#0E1420]/95 backdrop-blur border-b border-[#1F2A3F] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
            >
              <Menu className="w-4 h-4" />
            </button>
            <select
              value={activeSymbol}
              onChange={(e) => handleSelectSymbol(e.target.value)}
              className="px-2 py-1 text-xs font-mono font-semibold bg-[#111826] border border-[#1F2A3F] rounded text-[#F1F5F9] focus:outline-none focus:border-[#38BDF8]"
            >
              {[...new Set([...QUICK_SYMBOLS, activeSymbol, ...scannerRows.slice(0, 20).map((r) => r.symbol)])].map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
            <div className="hidden sm:flex items-center gap-2 text-[11px] font-mono text-[#94A3B8] truncate">
              <span>Binance USD-M Futures</span>
              <span className="text-[#64748B]">·</span>
              <span className={wsClientConnected && health?.wsStatus === 'CONNECTED' ? 'text-[#22C55E]' : 'text-[#EAB308]'}>
                WS {health?.wsStatus ?? (wsClientConnected ? 'CONNECTED' : 'CONNECTING')}
              </span>
              <span className="text-[#64748B]">·</span>
              <span className="tabular-nums">
                Age {health?.freshnessMs !== null && health?.freshnessMs !== undefined ? `${(health.freshnessMs / 1000).toFixed(1)}s` : '—'}
              </span>
              {health?.staleDataLocked && (
                <>
                  <span className="text-[#64748B]">·</span>
                  <span className="text-[#EF4444] font-semibold">STALE LOCK</span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                void fetchWorkspace(activeSymbol);
                void fetchScanner();
                void fetchHealth();
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium bg-[#161F31] hover:bg-[#1F2A3F] border border-[#2B3954] rounded text-[#F1F5F9] cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${workspaceLoading || scannerLoading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
          </div>
        </header>

        {firestoreError && (
          <div className="mx-4 mt-3 px-3 py-2 text-xs font-mono text-[#F97316] bg-[#1F1710] border border-[#593314] rounded">
            Sync warning: {firestoreError}
          </div>
        )}

        <main className="flex-1 p-4 md:p-5 max-w-[1600px] w-full mx-auto">
          {section === 'overview' && (
            <OverviewView
              workspace={workspace}
              scannerRows={scannerRows}
              health={health}
              trades={paperTrades}
              startingBalance={settings.risk.virtualStartingBalance}
              onNavigate={setSection}
              onSelectSymbol={handleSelectSymbol}
            />
          )}
          {section === 'scanner' && (
            <ScannerView
              rows={scannerRows}
              totalUniverse={scannerMeta.totalUniverse}
              eligibleCount={scannerMeta.eligibleCount}
              updatedAt={scannerMeta.updatedAt}
              loading={scannerLoading}
              error={scannerError}
              activeSymbol={activeSymbol}
              onSelectSymbol={handleSelectSymbol}
              onRefresh={() => void fetchScanner()}
            />
          )}
          {section === 'signals' && (
            <SignalCenterView
              liveSignal={workspace?.signal ?? null}
              symbol={activeSymbol}
              persistedSignals={persistedSignals}
              signedIn={Boolean(user)}
              onInspectDetail={() => setSection('signal-detail')}
              onSelectSymbol={handleSelectSymbol}
              onSignIn={() => void signInGoogle()}
            />
          )}
          {section === 'signal-detail' && (
            <SignalDetailView
              signal={workspace?.signal ?? null}
              symbol={activeSymbol}
              staleLocked={Boolean(health?.staleDataLocked || workspace?.staleLocked)}
              signedIn={Boolean(user)}
              saving={savingSignal}
              feedback={signalFeedback}
              onSaveSignal={(sig) => void handleSaveSignal(sig)}
              onSendToPaper={(sig) => {
                setDraftSignal(sig);
                setSection('paper');
              }}
              onSignIn={() => void signInGoogle()}
            />
          )}
          {section === 'charts' && (
            <ChartsView workspace={workspace} openTrade={activeOpenTrade} />
          )}
          {section === 'sr-zones' && <SRZonesView workspace={workspace} />}
          {section === 'smc' && <SMCView workspace={workspace} />}
          {section === 'wyckoff-regime' && (
            <WyckoffRegimeView
              workspace={workspace}
              swingLookbackBars={swingLookbackBars}
              onChangeSwingBars={handleChangeSwingBars}
            />
          )}
          {section === 'derivatives' && <DerivativesView workspace={workspace} />}
          {section === 'context' && <BTCETHContextView workspace={workspace} />}
          {section === 'paper' && (
            <PaperTradingTicketView
              key={`${activeSymbol}_${draftSignal?.id ?? workspace?.signal?.id ?? 'none'}`}
              workspace={workspace}
              draftSignal={draftSignal}
              risk={settings.risk}
              trades={paperTrades}
              staleLocked={Boolean(health?.staleDataLocked || workspace?.staleLocked)}
              signedIn={Boolean(user)}
              submitting={submittingTrade}
              onExecutePaper={handleExecutePaper}
              onSignIn={() => void signInGoogle()}
            />
          )}
          {section === 'positions' && (
            <OpenPositionsView
              trades={paperTrades}
              livePrices={livePrices}
              busyId={busyTradeId}
              onExit={handleExitTrade}
            />
          )}
          {section === 'trade-health' && (
            <TradeHealthDashboardView
              openTrades={openTradesList}
              snapshots={healthSnapshots}
              loading={healthLoading}
              error={healthError}
              exitPolicy={exitPolicy}
              busyTradeId={busyTradeId}
              onRefresh={() => void evaluateOpenHealth()}
              onUpdatePolicy={handleUpdatePolicy}
              onMoveStop={handleMoveStop}
              onPartialOrFullExit={(t, lbl, frac, full) => handleExitTrade(t, lbl, frac, full)}
            />
          )}
          {section === 'journal' && <ClosedJournalView trades={paperTrades} />}
          {section === 'performance' && (
            <ForwardPerformanceView
              trades={paperTrades}
              startingBalance={settings.risk.virtualStartingBalance}
            />
          )}
          {section === 'news-intel' && (
            <NewsAndForwardMLView
              news={newsOverride ?? workspace?.intelligence?.news ?? null}
              mlReadiness={mlReadiness ?? workspace?.intelligence?.mlReadiness ?? null}
              closedTradesCount={closedTradesCount}
              eventRiskPause={settings.risk.eventRiskPause}
              onToggleEventPause={handleToggleEventPause}
              onRefreshNews={() => void handleRefreshNews()}
            />
          )}
          {section === 'risk' && <RiskManagementView settings={settings} trades={paperTrades} />}
          {section === 'data-health' && (
            <DataHealthView health={health} onRefresh={() => void fetchHealth()} />
          )}
          {section === 'settings' && (
            <SettingsView
              settings={settings}
              signedIn={Boolean(user)}
              onSave={handleSaveSettings}
              onSignIn={() => void signInGoogle()}
            />
          )}
        </main>
      </div>
    </div>
  );
}
