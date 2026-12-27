import { useMemo, useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import type { ScannerRow } from '../../shared/types';
import { fmtPct, fmtPrice, fmtUsd } from '../lib/format';

interface ScannerViewProps {
  rows: ScannerRow[];
  totalUniverse: number;
  eligibleCount: number;
  updatedAt: number | null;
  loading: boolean;
  error: string | null;
  activeSymbol: string;
  onSelectSymbol: (symbol: string) => void;
  onRefresh: () => void;
}

export function ScannerView({
  rows,
  totalUniverse,
  eligibleCount,
  updatedAt,
  loading,
  error,
  activeSymbol,
  onSelectSymbol,
  onRefresh,
}: ScannerViewProps) {
  const [queryText, setQueryText] = useState('');
  const [showFiltered, setShowFiltered] = useState(true);
  const [sortBy, setSortBy] = useState<'volume' | 'change' | 'quality' | 'spread'>('volume');

  const filtered = useMemo(() => {
    const q = queryText.trim().toUpperCase();
    const list = rows.filter((r) => {
      if (!showFiltered && r.signalStatus === 'FILTERED') return false;
      if (q && !r.symbol.includes(q)) return false;
      return true;
    });
    return [...list].sort((a, b) => {
      if (sortBy === 'change') return Math.abs(b.changePct24h) - Math.abs(a.changePct24h);
      if (sortBy === 'quality') return (b.setupQuality ?? -1) - (a.setupQuality ?? -1);
      if (sortBy === 'spread') return (a.spreadBps ?? 9999) - (b.spreadBps ?? 9999);
      return b.quoteVolume24h - a.quoteVolume24h;
    });
  }, [rows, queryText, showFiltered, sortBy]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-[#F1F5F9]">Live Market Scanner</h2>
          <p className="text-xs text-[#94A3B8] font-mono tabular-nums">
            Universe {totalUniverse} · Eligible {eligibleCount} · Updated{' '}
            {updatedAt ? new Date(updatedAt).toLocaleTimeString('en-US', { hour12: false }) : 'DATA UNAVAILABLE'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder="Filter symbol..."
              className="pl-8 pr-3 py-1.5 text-xs bg-[#111826] border border-[#1F2A3F] rounded text-[#F1F5F9] placeholder-[#64748B] font-mono focus:outline-none focus:border-[#38BDF8] w-36"
            />
          </div>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            className="px-2.5 py-1.5 text-xs bg-[#111826] border border-[#1F2A3F] rounded text-[#F1F5F9] font-mono focus:outline-none focus:border-[#38BDF8]"
          >
            <option value="volume">Sort: 24h Volume</option>
            <option value="change">Sort: |24h Change|</option>
            <option value="quality">Sort: Setup Quality</option>
            <option value="spread">Sort: Lowest Spread</option>
          </select>
          <label className="inline-flex items-center gap-1.5 text-xs text-[#94A3B8] px-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showFiltered}
              onChange={(e) => setShowFiltered(e.target.checked)}
              className="accent-[#38BDF8]"
            />
            Show filtered
          </label>
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#161F31] hover:bg-[#1F2A3F] border border-[#2B3954] rounded text-[#F1F5F9] cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Scan
          </button>
        </div>
      </div>

      {error && (
        <div className="px-3 py-2 text-xs font-mono text-[#EF4444] bg-[#1A1215] border border-[#4C1D24] rounded">
          CONNECTION ERROR: {error}
        </div>
      )}

      <div className="bg-[#111826] border border-[#1F2A3F] rounded-md overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#1F2A3F] text-[10px] uppercase tracking-wider text-[#64748B] font-mono">
                <th className="py-2.5 px-3">Symbol</th>
                <th className="py-2.5 px-3 text-right">Last Price</th>
                <th className="py-2.5 px-3 text-right">24h %</th>
                <th className="py-2.5 px-3 text-right">24h Vol</th>
                <th className="py-2.5 px-3 text-right">Spread</th>
                <th className="py-2.5 px-3 text-right">Depth</th>
                <th className="py-2.5 px-3 text-right">Funding</th>
                <th className="py-2.5 px-3 text-right">RVOL</th>
                <th className="py-2.5 px-3">Trend</th>
                <th className="py-2.5 px-3">Volatility</th>
                <th className="py-2.5 px-3 text-right">Quality</th>
                <th className="py-2.5 px-3">Status / Filter</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#182235] font-mono tabular-nums">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={12} className="py-10 text-center text-[#64748B]">
                    {loading ? 'Scanning live Binance USD-M Futures markets...' : 'DATA UNAVAILABLE — No matching perpetual contracts.'}
                  </td>
                </tr>
              ) : (
                filtered.map((row) => {
                  const selected = row.symbol === activeSymbol;
                  const trendColor =
                    row.trendDirection === 'BULLISH'
                      ? 'text-[#22C55E]'
                      : row.trendDirection === 'BEARISH'
                        ? 'text-[#EF4444]'
                        : 'text-[#94A3B8]';
                  const statusColor =
                    row.signalStatus === 'CONFIRMED'
                      ? 'text-[#22C55E]'
                      : row.signalStatus === 'WATCHING'
                        ? 'text-[#EAB308]'
                        : row.signalStatus === 'FILTERED'
                          ? 'text-[#64748B]'
                          : 'text-[#94A3B8]';
                  return (
                    <tr
                      key={row.symbol}
                      onClick={() => onSelectSymbol(row.symbol)}
                      className={`cursor-pointer transition-colors ${
                        selected ? 'bg-[#162238]' : 'hover:bg-[#141D2E]'
                      }`}
                    >
                      <td className="py-2 px-3 font-semibold text-[#F1F5F9] whitespace-nowrap">
                        {row.symbol}
                        {row.proposedSide && (
                          <span
                            className={`ml-1.5 text-[10px] ${
                              row.proposedSide === 'LONG' ? 'text-[#22C55E]' : 'text-[#EF4444]'
                            }`}
                          >
                            {row.proposedSide}
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-right text-[#F1F5F9]">{fmtPrice(row.price)}</td>
                      <td
                        className={`py-2 px-3 text-right ${
                          row.changePct24h > 0
                            ? 'text-[#22C55E]'
                            : row.changePct24h < 0
                              ? 'text-[#EF4444]'
                              : 'text-[#94A3B8]'
                        }`}
                      >
                        {fmtPct(row.changePct24h, 2, true)}
                      </td>
                      <td className="py-2 px-3 text-right text-[#CBD5E1]">{fmtUsd(row.quoteVolume24h, true)}</td>
                      <td className="py-2 px-3 text-right text-[#94A3B8]">
                        {row.spreadBps !== null ? `${row.spreadBps.toFixed(1)} bps` : '—'}
                      </td>
                      <td className="py-2 px-3 text-right text-[#94A3B8]">
                        {row.depthUsd !== null ? fmtUsd(row.depthUsd, true) : '—'}
                      </td>
                      <td
                        className={`py-2 px-3 text-right ${
                          row.fundingRate === null
                            ? 'text-[#64748B]'
                            : Math.abs(row.fundingRate * 100) >= 0.08
                              ? 'text-[#F97316]'
                              : 'text-[#94A3B8]'
                        }`}
                      >
                        {row.fundingRate !== null ? fmtPct(row.fundingRate * 100, 4, true) : '—'}
                      </td>
                      <td className="py-2 px-3 text-right text-[#94A3B8]">
                        {row.relativeVolume !== null ? `${row.relativeVolume.toFixed(2)}x` : '—'}
                      </td>
                      <td className={`py-2 px-3 text-[11px] ${trendColor}`}>{row.trendDirection}</td>
                      <td className="py-2 px-3 text-[11px] text-[#94A3B8] whitespace-nowrap">
                        {row.volatilityRegime.replace('_', ' ')}
                      </td>
                      <td className="py-2 px-3 text-right text-[#F1F5F9]">
                        {row.setupQuality !== null ? `${row.setupQuality}/100` : '—'}
                      </td>
                      <td className={`py-2 px-3 text-[11px] ${statusColor} max-w-[220px] truncate`}>
                        {row.signalStatus === 'FILTERED'
                          ? `FILTERED: ${row.filterReason ?? 'rule'}`
                          : row.signalStatus.replace('_', ' ')}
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
