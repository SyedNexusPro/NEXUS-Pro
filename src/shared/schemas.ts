import { z } from 'zod';
import type { TerminalSettings } from './types';

export const futuresSymbolSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{4,20}$/, 'Invalid futures symbol format');

export const futuresTimeframeSchema = z.enum(['4h', '1h', '15m', '5m']);

export const entryStyleSchema = z.enum([
  'BREAKOUT_RETEST',
  'LIQUIDITY_SWEEP_REVERSAL',
  'TREND_CONTINUATION',
  'SR_REJECTION',
]);

export const scannerFiltersSchema = z.object({
  minVolume24hUsd: z.number().min(0).max(10_000_000_000),
  minLiquidityDepthUsd: z.number().min(0).max(500_000_000),
  maxSpreadBps: z.number().min(0.5).max(200),
  minVolatilityPct: z.number().min(0).max(50),
  excludedSymbols: z.array(z.string().trim().toUpperCase().max(20)).max(30),
  onlyPerpetualTrading: z.boolean(),
});

export const confluenceWeightsSchema = z.object({
  htfStructure: z.number().min(0).max(50),
  supportResistance: z.number().min(0).max(50),
  liquiditySweep: z.number().min(0).max(50),
  breakoutFakeout: z.number().min(0).max(50),
  smcConfluence: z.number().min(0).max(50),
  fundingOi: z.number().min(0).max(50),
  volumeTakerFlow: z.number().min(0).max(50),
  entryConfirmation: z.number().min(0).max(50),
  btcEthAlignment: z.number().min(0).max(50),
  orderBookImbalance: z.number().min(0).max(50),
});

export const riskConfigSchema = z.object({
  virtualStartingBalance: z.number().min(100).max(10_000_000),
  riskPerTradePct: z.number().min(0.1).max(10),
  maxLeverage: z.number().min(1).max(50),
  takerFeeBps: z.number().min(0).max(50),
  slippageBps: z.number().min(0).max(50),
  minRiskReward: z.number().min(1).max(10),
  maxDailyLossPct: z.number().min(0.5).max(50),
  maxConcurrentTrades: z.number().int().min(1).max(20),
  cooldownLossesThreshold: z.number().int().min(1).max(10),
  cooldownMinutes: z.number().int().min(5).max(1440),
  eventRiskPause: z.boolean(),
  maxSpreadBpsForEntry: z.number().min(0.5).max(100),
  blockExtremeVolatility: z.boolean(),
  blockChoppyMarket: z.boolean(),
  maxFundingAbsPct: z.number().min(0.01).max(2),
});

export const exitPolicyActionSchema = z.enum([
  'HOLD',
  'TIGHTEN_STOP',
  'MOVE_BREAKEVEN',
  'PARTIAL_EXIT',
  'FULL_PAPER_EXIT',
]);

export const exitPolicySchema = z.object({
  onWatch: exitPolicyActionSchema,
  onCaution: exitPolicyActionSchema,
  onExitAlert: exitPolicyActionSchema,
  autoCloseRealPositions: z.literal(false),
  minFactorsForCaution: z.number().int().min(2).max(5),
  minConfirmationsForExitAlert: z.number().int().min(2).max(6),
});

export const DEFAULT_EXIT_POLICY = {
  onWatch: 'HOLD' as const,
  onCaution: 'TIGHTEN_STOP' as const,
  onExitAlert: 'FULL_PAPER_EXIT' as const,
  autoCloseRealPositions: false as const,
  minFactorsForCaution: 2,
  minConfirmationsForExitAlert: 3,
};

export const terminalSettingsSchema = z.object({
  scanner: scannerFiltersSchema,
  weights: confluenceWeightsSchema,
  risk: riskConfigSchema,
  enabledEntryStyles: z.array(entryStyleSchema).min(1).max(4),
  signalExpiryMinutes: z.number().int().min(5).max(1440),
  staleLockMs: z.number().int().min(5000).max(180000),
  exitPolicy: exitPolicySchema.optional(),
  swingLookbackBars: z.number().int().min(2).max(8).optional(),
});

export const openTradeInputSchema = z.object({
  id: z.string().min(1).max(128),
  symbol: futuresSymbolSchema,
  side: z.enum(['LONG', 'SHORT']),
  entryPrice: z.number().positive(),
  stopLoss: z.number().positive(),
  tp1: z.number().positive(),
  tp2: z.number().positive(),
  tp3: z.number().positive(),
  quantity: z.number().positive(),
  remainingFraction: z.number().min(0).max(1),
  realizedPnlUsd: z.number(),
  createdAt: z.string(),
  timeframe: futuresTimeframeSchema,
  setupType: entryStyleSchema,
});

export const tradeHealthRequestSchema = z.object({
  trades: z.array(openTradeInputSchema).max(20),
  verifiedClosedTradesCount: z.number().int().min(0).max(100_000).optional(),
});

export const DEFAULT_TERMINAL_SETTINGS: TerminalSettings = {
  scanner: {
    minVolume24hUsd: 25_000_000,
    minLiquidityDepthUsd: 50_000,
    maxSpreadBps: 12,
    minVolatilityPct: 0.4,
    excludedSymbols: [],
    onlyPerpetualTrading: true,
  },
  weights: {
    htfStructure: 15,
    supportResistance: 10,
    liquiditySweep: 15,
    breakoutFakeout: 10,
    smcConfluence: 10,
    fundingOi: 10,
    volumeTakerFlow: 10,
    entryConfirmation: 10,
    btcEthAlignment: 5,
    orderBookImbalance: 5,
  },
  risk: {
    virtualStartingBalance: 10000,
    riskPerTradePct: 1.0,
    maxLeverage: 10,
    takerFeeBps: 5,
    slippageBps: 2,
    minRiskReward: 1.5,
    maxDailyLossPct: 4.0,
    maxConcurrentTrades: 3,
    cooldownLossesThreshold: 3,
    cooldownMinutes: 60,
    eventRiskPause: false,
    maxSpreadBpsForEntry: 8,
    blockExtremeVolatility: true,
    blockChoppyMarket: true,
    maxFundingAbsPct: 0.12,
  },
  enabledEntryStyles: [
    'BREAKOUT_RETEST',
    'LIQUIDITY_SWEEP_REVERSAL',
    'TREND_CONTINUATION',
    'SR_REJECTION',
  ],
  signalExpiryMinutes: 120,
  staleLockMs: 30000,
  exitPolicy: DEFAULT_EXIT_POLICY,
  swingLookbackBars: 3,
};
