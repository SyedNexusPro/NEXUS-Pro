import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocket, WebSocketServer } from 'ws';
import { createServer as createViteServer } from 'vite';
import {
  DEFAULT_TERMINAL_SETTINGS,
  futuresSymbolSchema,
  terminalSettingsSchema,
  tradeHealthRequestSchema,
} from './src/shared/schemas';
import type { TerminalSettings } from './src/shared/types';
import { BinanceFuturesIngestion } from './src/server/binanceIngestion';
import { TerminalOrchestrator } from './src/server/scannerService';
import { evaluateMLReadiness } from './src/analysis/mlReadiness';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const portFlagIdx = process.argv.indexOf('--port');
const cliPort = portFlagIdx >= 0 ? Number(process.argv[portFlagIdx + 1]) : NaN;
const nginxPort = Number(process.env.NGINX_PORT);
const envPort = Number(process.env.PORT);
const PORT =
  Number.isFinite(cliPort) && cliPort > 0
    ? cliPort
    : Number.isFinite(envPort) && envPort > 0 && envPort !== nginxPort
      ? envPort
      : Number(process.env.DEFAULT_APP_PORT) || 3000;

const app = express();
app.use(express.json({ limit: '128kb' }));

const ingestion = new BinanceFuturesIngestion();
const orchestrator = new TerminalOrchestrator(ingestion);
ingestion.start();

// Default in-memory settings for unauthenticated live scanning; client passes customized settings via POST/WS
let activeServerSettings: TerminalSettings = DEFAULT_TERMINAL_SETTINGS;

app.get('/api/health', async (_req, res) => {
  try {
    const scan = await orchestrator.runScanner(activeServerSettings.scanner).catch(() => null);
    res.json(
      ingestion.getDataHealth(
        activeServerSettings.staleLockMs,
        scan?.eligibleCount ?? 0,
      ),
    );
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'CONNECTION ERROR',
    });
  }
});

app.get('/api/scanner', async (_req, res) => {
  try {
    const data = await orchestrator.runScanner(activeServerSettings.scanner);
    res.json(data);
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'DATA UNAVAILABLE: Binance USD-M Futures scanner unreachable.',
    });
  }
});

app.get('/api/workspace', async (req, res) => {
  const parsed = futuresSymbolSchema.safeParse(req.query.symbol ?? 'BTCUSDT');
  const symbol = parsed.success ? parsed.data : 'BTCUSDT';
  const activeDedupRaw = typeof req.query.dedupKeys === 'string' ? req.query.dedupKeys : '';
  const dedupKeys = activeDedupRaw
    ? activeDedupRaw.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 20)
    : [];

  try {
    const workspace = await orchestrator.buildSymbolWorkspace(symbol, activeServerSettings, dedupKeys);
    res.json(workspace);
  } catch (err) {
    res.status(502).json({
      dataAvailable: false,
      error: err instanceof Error ? err.message : `CONNECTION ERROR: unable to load ${symbol} from Binance USD-M Futures.`,
    });
  }
});

app.get('/api/news', async (req, res) => {
  const rawSym = typeof req.query.symbol === 'string' ? req.query.symbol.trim().toUpperCase() : undefined;
  const sym = rawSym && /^[A-Z0-9]{4,20}$/.test(rawSym) ? rawSym : undefined;
  try {
    const news = await orchestrator.getNewsSnapshot(sym);
    res.json(news);
  } catch (err) {
    res.status(502).json({
      available: false,
      items: [],
      sourcesChecked: [],
      unavailableSources: ['RSS Feeds'],
      fetchedAt: Date.now(),
      eventRiskFlag: false,
      eventRiskNote: err instanceof Error ? err.message : 'DATA UNAVAILABLE',
    });
  }
});

app.post('/api/trade-health', async (req, res) => {
  const parsed = tradeHealthRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid trade-health payload', details: parsed.error.issues });
    return;
  }
  try {
    const snapshots = await orchestrator.evaluateOpenTradesHealth(parsed.data.trades, activeServerSettings);
    const totalObs = snapshots.reduce((s, x) => s + x.timeline.length, 0);
    const mlReadiness = evaluateMLReadiness(parsed.data.verifiedClosedTradesCount ?? 0, totalObs);
    res.json({ snapshots, mlReadiness, evaluatedAt: Date.now() });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to evaluate live trade health.',
    });
  }
});

app.post('/api/settings/sync', (req, res) => {
  const parsed = terminalSettingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid settings payload', details: parsed.error.issues });
    return;
  }
  activeServerSettings = parsed.data;
  res.json({ ok: true });
});

async function bootstrap() {
  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws/terminal' });

  const clients = new Map<WebSocket, { symbol: string }>();

  wss.on('connection', (ws) => {
    clients.set(ws, { symbol: 'BTCUSDT' });

    ws.on('message', async (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as { type?: string; symbol?: string };
        if (msg.type === 'subscribe') {
          const parsed = futuresSymbolSchema.safeParse(msg.symbol ?? 'BTCUSDT');
          const symbol = parsed.success ? parsed.data : 'BTCUSDT';
          clients.set(ws, { symbol });
          ingestion.subscribeActiveSymbol(symbol);

          const [workspace, health] = await Promise.all([
            orchestrator.buildSymbolWorkspace(symbol, activeServerSettings),
            Promise.resolve(
              ingestion.getDataHealth(activeServerSettings.staleLockMs, orchestrator.getLastEligibleCount()),
            ),
          ]);
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'workspace', data: workspace, health }));
          }
        }
      } catch (err) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(
            JSON.stringify({
              type: 'error',
              error: err instanceof Error ? err.message : 'CONNECTION ERROR',
            }),
          );
        }
      }
    });

    ws.on('close', () => {
      clients.delete(ws);
    });
  });

  // Broadcast live workspace updates every 10s grouped by active symbol
  setInterval(async () => {
    if (clients.size === 0) return;
    const bySymbol = new Map<string, WebSocket[]>();
    for (const [ws, state] of clients.entries()) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      const arr = bySymbol.get(state.symbol) ?? [];
      arr.push(ws);
      bySymbol.set(state.symbol, arr);
    }

    for (const [symbol, sockets] of bySymbol.entries()) {
      try {
        const workspace = await orchestrator.buildSymbolWorkspace(symbol, activeServerSettings);
        const health = ingestion.getDataHealth(
          activeServerSettings.staleLockMs,
          orchestrator.getLastEligibleCount(),
        );
        const msg = JSON.stringify({ type: 'workspace', data: workspace, health });
        for (const ws of sockets) {
          if (ws.readyState === WebSocket.OPEN) ws.send(msg);
        }
      } catch (err) {
        const msg = JSON.stringify({
          type: 'error',
          error: err instanceof Error ? err.message : 'DATA UNAVAILABLE',
        });
        for (const ws of sockets) {
          if (ws.readyState === WebSocket.OPEN) ws.send(msg);
        }
      }
    }
  }, 10_000);

  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`NEXUS Futures Terminal server running on http://localhost:${PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error('Fatal server error:', err);
  process.exit(1);
});
