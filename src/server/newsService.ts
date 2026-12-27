import type { NewsFeedSnapshot, NewsItem } from '../shared/types';

// Strictly allowlisted public HTTPS RSS news feeds (never fabricated, never unverified social media)
const ALLOWED_FEEDS: { name: string; url: string; verification: NewsItem['verificationStatus'] }[] = [
  { name: 'CoinDesk', url: 'https://www.coindesk.com/arc/outboundfeeds/rss/', verification: 'VERIFIED_FEED' },
  { name: 'Cointelegraph', url: 'https://cointelegraph.com/rss', verification: 'VERIFIED_FEED' },
  { name: 'Decrypt', url: 'https://decrypt.co/feed', verification: 'EXTERNAL_REPORT' },
];

const ASSET_KEYWORDS: { symbol: string; terms: string[] }[] = [
  { symbol: 'BTC', terms: ['bitcoin', ' btc ', 'btc/', 'btc-'] },
  { symbol: 'ETH', terms: ['ethereum', 'ether ', ' eth ', 'eth/'] },
  { symbol: 'SOL', terms: ['solana', ' sol '] },
  { symbol: 'BNB', terms: ['binance coin', ' bnb ', 'bnb chain'] },
  { symbol: 'XRP', terms: ['ripple', ' xrp '] },
  { symbol: 'DOGE', terms: ['dogecoin', 'doge '] },
  { symbol: 'ADA', terms: ['cardano', ' ada '] },
  { symbol: 'AVAX', terms: ['avalanche', 'avax'] },
  { symbol: 'LINK', terms: ['chainlink', ' link '] },
  { symbol: 'ARB', terms: ['arbitrum'] },
  { symbol: 'OP', terms: ['optimism'] },
  { symbol: 'SUI', terms: [' sui '] },
];

function stripCdataAndTags(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function safeHttpsUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function classifyCategory(title: string): { category: NewsItem['category']; relevance: NewsItem['relevance'] } {
  const t = title.toLowerCase();
  if (/hack|exploit|breach|drain|attack|stolen|vulnerability/.test(t)) {
    return { category: 'SECURITY_INCIDENT', relevance: 'HIGH' };
  }
  if (/outage|halt|downtime|paused withdrawals|network down/.test(t)) {
    return { category: 'NETWORK_OUTAGE', relevance: 'HIGH' };
  }
  if (/delist|listing|lists |binance announces|exchange announcement/.test(t)) {
    return { category: 'LISTING_DELISTING', relevance: 'HIGH' };
  }
  if (/token unlock|vesting/.test(t)) {
    return { category: 'TOKEN_UNLOCK', relevance: 'MEDIUM' };
  }
  if (/sec |cftc|fomc|fed |cpi|interest rate|inflation|etf|lawsuit|regulat|ban /.test(t)) {
    return { category: /fomc|fed |cpi|sec |etf/.test(t) ? 'MACRO' : 'REGULATORY', relevance: 'HIGH' };
  }
  if (/upgrade|mainnet|fork|protocol|airdrop|governance/.test(t)) {
    return { category: 'PROTOCOL', relevance: 'MEDIUM' };
  }
  if (/binance|coinbase|bybit|okx|kraken/.test(t)) {
    return { category: 'EXCHANGE_ANNOUNCEMENT', relevance: 'MEDIUM' };
  }
  return { category: 'MARKET_NEWS', relevance: 'LOW' };
}

function detectAssets(title: string): string[] {
  const padded = ` ${title.toLowerCase()} `;
  const found: string[] = [];
  for (const entry of ASSET_KEYWORDS) {
    if (entry.terms.some((term) => padded.includes(term))) {
      found.push(entry.symbol);
    }
  }
  return found.length > 0 ? found : ['MARKET'];
}

function parseRssItems(
  xml: string,
  source: string,
  verification: NewsItem['verificationStatus'],
): NewsItem[] {
  const items: NewsItem[] = [];
  const matches = xml.match(/<item\b[\s\S]*?<\/item>/gi) ?? [];
  for (const block of matches.slice(0, 12)) {
    const titleMatch = block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
    const linkMatch = block.match(/<link\b[^>]*>([\s\S]*?)<\/link>/i);
    const pubMatch = block.match(/<pubDate\b[^>]*>([\s\S]*?)<\/pubDate>/i);
    if (!titleMatch || !linkMatch) continue;
    const title = stripCdataAndTags(titleMatch[1]).slice(0, 220);
    const url = safeHttpsUrl(stripCdataAndTags(linkMatch[1]));
    if (!title || !url) continue;
    const pubRaw = pubMatch ? stripCdataAndTags(pubMatch[1]) : '';
    const pubMs = pubRaw ? Date.parse(pubRaw) : NaN;
    const publishedAt = Number.isFinite(pubMs) ? new Date(pubMs).toISOString() : new Date().toISOString();
    const { category, relevance } = classifyCategory(title);
    const affectedAssets = detectAssets(title);

    items.push({
      id: `${source.toLowerCase()}-${Math.abs(hashStr(url))}`,
      title,
      source,
      url,
      publishedAt,
      eventTimestamp: null,
      affectedAssets,
      category,
      relevance,
      verificationStatus: verification,
    });
  }
  return items;
}

function hashStr(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  }
  return h;
}

export class NewsIntelligenceService {
  private cache: { data: NewsFeedSnapshot; ts: number } | null = null;
  private readonly ttlMs = 3 * 60 * 1000;

  async fetchSnapshot(symbol?: string): Promise<NewsFeedSnapshot> {
    if (!this.cache || Date.now() - this.cache.ts > this.ttlMs) {
      const sourcesChecked: string[] = [];
      const unavailableSources: string[] = [];
      const allItems: NewsItem[] = [];

      await Promise.allSettled(
        ALLOWED_FEEDS.map(async (feed) => {
          sourcesChecked.push(feed.name);
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 5000);
          try {
            const res = await fetch(feed.url, {
              signal: controller.signal,
              headers: { 'User-Agent': 'NEXUS-Futures-Terminal/2.0' },
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const text = await res.text();
            const parsed = parseRssItems(text, feed.name, feed.verification);
            if (parsed.length === 0) throw new Error('Empty feed');
            allItems.push(...parsed);
          } catch {
            unavailableSources.push(feed.name);
          } finally {
            clearTimeout(timer);
          }
        }),
      );

      // Deduplicate by URL and sort newest first
      const seen = new Set<string>();
      const deduped = allItems
        .filter((it) => {
          if (seen.has(it.url)) return false;
          seen.add(it.url);
          return true;
        })
        .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
        .slice(0, 30);

      const recentCutoff = Date.now() - 6 * 3600 * 1000;
      const highRiskRecent = deduped.filter(
        (it) =>
          Date.parse(it.publishedAt) >= recentCutoff &&
          it.relevance === 'HIGH' &&
          (it.category === 'SECURITY_INCIDENT' ||
            it.category === 'NETWORK_OUTAGE' ||
            it.category === 'MACRO' ||
            it.category === 'REGULATORY'),
      );

      const snap: NewsFeedSnapshot = {
        available: deduped.length > 0,
        items: deduped,
        sourcesChecked,
        unavailableSources,
        fetchedAt: Date.now(),
        eventRiskFlag: highRiskRecent.length > 0,
        eventRiskNote:
          deduped.length === 0
            ? 'DATA UNAVAILABLE — No live RSS news sources could be reached from this host.'
            : highRiskRecent.length > 0
              ? `${highRiskRecent.length} high-relevance macro/regulatory/security item(s) published in the last 6h.`
              : 'No high-impact macro/security/outage alert detected in recent verified feeds.',
      };
      this.cache = { data: snap, ts: Date.now() };
    }

    const base = this.cache.data;
    if (!symbol) return base;
    const baseAsset = symbol.toUpperCase().replace(/USDT$|BUSD$|USDC$/, '');
    const relevant = base.items.filter(
      (it) => it.affectedAssets.includes(baseAsset) || it.relevance === 'HIGH' || it.affectedAssets.includes('MARKET'),
    );
    return {
      ...base,
      items: relevant.length > 0 ? relevant : base.items,
    };
  }
}
