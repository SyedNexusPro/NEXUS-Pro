import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { DEFAULT_TERMINAL_SETTINGS } from '../../shared/schemas';
import type {
  PaperTradeRecord,
  PersistedSignal,
  SignalCandidate,
  TerminalSettings,
} from '../../shared/types';
import { db, handleFirestoreError, OperationType } from './firebase';

function toIso(val: unknown): string {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string') return val;
  if (typeof val === 'number') return new Date(val).toISOString();
  return new Date().toISOString();
}

function genId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export async function loadOrCreateSettings(ownerId: string): Promise<TerminalSettings> {
  const ref = doc(db, 'settings', ownerId);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const d = snap.data();
      return {
        scanner: { ...DEFAULT_TERMINAL_SETTINGS.scanner, ...(d.scanner ?? {}) },
        weights: { ...DEFAULT_TERMINAL_SETTINGS.weights, ...(d.weights ?? {}) },
        risk: { ...DEFAULT_TERMINAL_SETTINGS.risk, ...(d.risk ?? {}) },
        enabledEntryStyles: Array.isArray(d.enabledEntryStyles) && d.enabledEntryStyles.length > 0
          ? d.enabledEntryStyles
          : DEFAULT_TERMINAL_SETTINGS.enabledEntryStyles,
        signalExpiryMinutes: Number(d.signalExpiryMinutes ?? DEFAULT_TERMINAL_SETTINGS.signalExpiryMinutes),
        staleLockMs: Number(d.staleLockMs ?? DEFAULT_TERMINAL_SETTINGS.staleLockMs),
      };
    }
    await setDoc(ref, {
      ownerId,
      scanner: DEFAULT_TERMINAL_SETTINGS.scanner,
      weights: DEFAULT_TERMINAL_SETTINGS.weights,
      risk: DEFAULT_TERMINAL_SETTINGS.risk,
      enabledEntryStyles: DEFAULT_TERMINAL_SETTINGS.enabledEntryStyles,
      signalExpiryMinutes: DEFAULT_TERMINAL_SETTINGS.signalExpiryMinutes,
      staleLockMs: DEFAULT_TERMINAL_SETTINGS.staleLockMs,
      updatedAt: serverTimestamp(),
    });
    return DEFAULT_TERMINAL_SETTINGS;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `settings/${ownerId}`);
  }
}

export async function saveSettings(ownerId: string, next: TerminalSettings): Promise<void> {
  try {
    await updateDoc(doc(db, 'settings', ownerId), {
      scanner: next.scanner,
      weights: next.weights,
      risk: next.risk,
      enabledEntryStyles: next.enabledEntryStyles.slice(0, 4),
      signalExpiryMinutes: next.signalExpiryMinutes,
      staleLockMs: next.staleLockMs,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `settings/${ownerId}`);
  }
}

export function subscribeSignals(
  ownerId: string,
  onData: (rows: PersistedSignal[]) => void,
  onError?: (message: string) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'signals'),
    where('ownerId', '==', ownerId),
    orderBy('updatedAt', 'desc'),
    limit(60),
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs.map((d) => {
          const x = d.data();
          return {
            id: d.id,
            ownerId: String(x.ownerId),
            dedupKey: String(x.dedupKey),
            symbol: String(x.symbol),
            side: x.side,
            status: x.status,
            setupType: x.setupType,
            timeframe: x.timeframe,
            entryPrice: Number(x.entryPrice),
            stopLoss: Number(x.stopLoss),
            tp1: Number(x.tp1),
            tp2: Number(x.tp2),
            tp3: Number(x.tp3),
            riskRewardTp2: Number(x.riskRewardTp2),
            confluenceScore: Number(x.confluenceScore),
            qualityTier: String(x.qualityTier),
            regime: String(x.regime),
            timeframeAlignment: String(x.timeframeAlignment),
            invalidationText: String(x.invalidationText),
            expiryAt: String(x.expiryAt),
            exchangeDataTimestamp: String(x.exchangeDataTimestamp),
            createdAt: toIso(x.createdAt),
            updatedAt: toIso(x.updatedAt),
          };
        }),
      );
    },
    (err) => {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('Firestore signals listener error:', msg);
      if (onError) onError(msg);
    },
  );
}

export function subscribePaperTrades(
  ownerId: string,
  onData: (rows: PaperTradeRecord[]) => void,
  onError?: (message: string) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'paperTrades'),
    where('ownerId', '==', ownerId),
    orderBy('updatedAt', 'desc'),
    limit(100),
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs.map((d) => {
          const x = d.data();
          return {
            id: d.id,
            ownerId: String(x.ownerId),
            signalId: String(x.signalId),
            symbol: String(x.symbol),
            side: x.side,
            setupType: x.setupType,
            timeframe: x.timeframe,
            regime: String(x.regime),
            status: x.status,
            entryPrice: Number(x.entryPrice),
            entryFillAssumingBps: Number(x.entryFillAssumingBps),
            entryFeeUsd: Number(x.entryFeeUsd),
            stopLoss: Number(x.stopLoss),
            tp1: Number(x.tp1),
            tp2: Number(x.tp2),
            tp3: Number(x.tp3),
            tp1Hit: Boolean(x.tp1Hit),
            tp2Hit: Boolean(x.tp2Hit),
            tp3Hit: Boolean(x.tp3Hit),
            notionalUsd: Number(x.notionalUsd),
            leverage: Number(x.leverage),
            quantity: Number(x.quantity),
            remainingFraction: Number(x.remainingFraction),
            fundingCostUsd: Number(x.fundingCostUsd),
            realizedPnlUsd: Number(x.realizedPnlUsd),
            exitPrice: x.exitPrice !== undefined ? Number(x.exitPrice) : undefined,
            exitReason: x.exitReason !== undefined ? String(x.exitReason) : undefined,
            realizedRMultiple: x.realizedRMultiple !== undefined ? Number(x.realizedRMultiple) : undefined,
            exchangeEntryTimestamp: String(x.exchangeEntryTimestamp),
            assumptionsNote: String(x.assumptionsNote),
            createdAt: toIso(x.createdAt),
            updatedAt: toIso(x.updatedAt),
            closedAt: x.closedAt !== undefined ? toIso(x.closedAt) : undefined,
          };
        }),
      );
    },
    (err) => {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('Firestore paperTrades listener error:', msg);
      if (onError) onError(msg);
    },
  );
}

export async function persistSignalWithEvidence(
  ownerId: string,
  sig: SignalCandidate,
): Promise<string> {
  const sigId = genId('sig');
  const evId = genId('evd');
  const batch = writeBatch(db);
  batch.set(doc(db, 'signals', sigId), {
    ownerId,
    dedupKey: sig.dedupKey.slice(0, 120),
    symbol: sig.symbol,
    side: sig.side,
    status: sig.status,
    setupType: sig.setupType,
    timeframe: sig.timeframe,
    entryPrice: sig.entryPrice,
    stopLoss: sig.stopLoss,
    tp1: sig.tp1,
    tp2: sig.tp2,
    tp3: sig.tp3,
    riskRewardTp2: sig.riskRewardTp2,
    confluenceScore: sig.confluenceScore,
    qualityTier: sig.qualityTier.slice(0, 40),
    regime: sig.regime.slice(0, 40),
    timeframeAlignment: sig.timeframeAlignment.slice(0, 120),
    invalidationText: sig.invalidationConditions.join('; ').slice(0, 400),
    expiryAt: new Date(sig.expiryAt).toISOString(),
    exchangeDataTimestamp: new Date(sig.exchangeDataTimestamp).toISOString(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, `signals/${sigId}/evidence`, evId), {
    ownerId,
    signalId: sigId,
    supportingEvidence: sig.supportingEvidence.slice(0, 15).map((s) => s.slice(0, 180)),
    failedOrMissingEvidence: sig.failedOrMissingEvidence.slice(0, 15).map((s) => s.slice(0, 180)),
    allMandatoryPassed: sig.allMandatoryPassed,
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
    return sigId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `signals/${sigId}`);
  }
}

export async function openPaperTradeRecord(params: {
  ownerId: string;
  signalId: string;
  symbol: string;
  side: PaperTradeRecord['side'];
  setupType: PaperTradeRecord['setupType'];
  timeframe: PaperTradeRecord['timeframe'];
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
}): Promise<string> {
  const tradeId = genId('trd');
  const evtId = genId('evt');
  const batch = writeBatch(db);
  const exIso = new Date(params.exchangeEntryTimestamp).toISOString();

  batch.set(doc(db, 'paperTrades', tradeId), {
    ownerId: params.ownerId,
    signalId: params.signalId.slice(0, 128),
    symbol: params.symbol,
    side: params.side,
    setupType: params.setupType,
    timeframe: params.timeframe,
    regime: params.regime.slice(0, 40),
    status: 'OPEN',
    entryPrice: params.entryPrice,
    entryFillAssumingBps: params.slippageBps,
    entryFeeUsd: Number(params.entryFeeUsd.toFixed(4)),
    stopLoss: params.stopLoss,
    tp1: params.tp1,
    tp2: params.tp2,
    tp3: params.tp3,
    tp1Hit: false,
    tp2Hit: false,
    tp3Hit: false,
    notionalUsd: Number(params.notionalUsd.toFixed(2)),
    leverage: Math.max(1, Math.min(50, Number(params.leverage.toFixed(2)))),
    quantity: params.quantity,
    remainingFraction: 1,
    fundingCostUsd: 0,
    realizedPnlUsd: Number((-params.entryFeeUsd).toFixed(4)),
    exchangeEntryTimestamp: exIso,
    assumptionsNote: params.assumptionsNote.slice(0, 300),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, `paperTrades/${tradeId}/events`, evtId), {
    ownerId: params.ownerId,
    tradeId,
    eventType: 'OPENED',
    message: `Paper ${params.side} filled at ${params.entryPrice.toFixed(4)} (${params.assumptionsNote})`.slice(0, 300),
    price: params.entryPrice,
    exchangeTimestamp: exIso,
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
    return tradeId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `paperTrades/${tradeId}`);
  }
}

export async function executePartialOrFullPaperExit(params: {
  ownerId: string;
  trade: PaperTradeRecord;
  label: string;
  fractionOfInitial: number; // e.g. 0.33, 0.5, or remainingFraction for full close
  livePrice: number;
  slippageBps: number;
  takerFeeBps: number;
  exchangeTimestamp: number;
  reason: string;
  fullClose: boolean;
  tpFlag?: 'tp1Hit' | 'tp2Hit' | 'tp3Hit';
}): Promise<void> {
  const { trade, label, livePrice, slippageBps, takerFeeBps, exchangeTimestamp, reason, fullClose, tpFlag } = params;
  const dir = trade.side === 'LONG' ? 1 : -1;
  const slip = slippageBps / 10_000;
  const fillPrice = trade.side === 'LONG' ? livePrice * (1 - slip) : livePrice * (1 + slip);
  const closeFrac = fullClose ? trade.remainingFraction : Math.min(trade.remainingFraction, params.fractionOfInitial);
  const qtyClosed = trade.quantity * closeFrac;
  const grossLegPnl = (fillPrice - trade.entryPrice) * dir * qtyClosed;
  const feeUsd = qtyClosed * fillPrice * (takerFeeBps / 10_000);
  const netLegPnl = grossLegPnl - feeUsd;
  const newRealized = trade.realizedPnlUsd + netLegPnl;
  const newRem = fullClose ? 0 : Math.max(0, Number((trade.remainingFraction - closeFrac).toFixed(4)));
  const riskPerUnit = Math.abs(trade.entryPrice - trade.stopLoss);
  const initialRiskUsd = riskPerUnit * trade.quantity;
  const realizedR = initialRiskUsd > 0 ? newRealized / initialRiskUsd : 0;
  const exIso = new Date(exchangeTimestamp).toISOString();

  const batch = writeBatch(db);
  const tradeRef = doc(db, 'paperTrades', trade.id);
  const exitId = genId('ext');
  const evtId = genId('evt');

  if (fullClose || newRem <= 0.0001) {
    batch.update(tradeRef, {
      status: 'CLOSED',
      remainingFraction: 0,
      tp1Hit: tpFlag === 'tp1Hit' ? true : trade.tp1Hit,
      tp2Hit: tpFlag === 'tp2Hit' ? true : trade.tp2Hit,
      tp3Hit: tpFlag === 'tp3Hit' ? true : trade.tp3Hit,
      realizedPnlUsd: Number(newRealized.toFixed(4)),
      exitPrice: fillPrice,
      exitReason: reason.slice(0, 300),
      realizedRMultiple: Number(realizedR.toFixed(3)),
      closedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.update(tradeRef, {
      status: 'PARTIALLY_CLOSED',
      remainingFraction: newRem,
      tp1Hit: tpFlag === 'tp1Hit' ? true : trade.tp1Hit,
      tp2Hit: tpFlag === 'tp2Hit' ? true : trade.tp2Hit,
      tp3Hit: tpFlag === 'tp3Hit' ? true : trade.tp3Hit,
      realizedPnlUsd: Number(newRealized.toFixed(4)),
      updatedAt: serverTimestamp(),
    });
  }

  batch.set(doc(db, `paperTrades/${trade.id}/partialExits`, exitId), {
    ownerId: trade.ownerId,
    tradeId: trade.id,
    label: label.slice(0, 40),
    fillPrice,
    fractionClosed: closeFrac,
    quantityClosed: qtyClosed,
    feeUsd: Number(feeUsd.toFixed(4)),
    slippageBps,
    realizedPnlUsd: Number(netLegPnl.toFixed(4)),
    exchangeTimestamp: exIso,
    createdAt: serverTimestamp(),
  });

  batch.set(doc(db, `paperTrades/${trade.id}/events`, evtId), {
    ownerId: trade.ownerId,
    tradeId: trade.id,
    eventType: fullClose ? 'CLOSED' : 'PARTIAL_EXIT',
    message: `${label}: ${reason} (fill ${fillPrice.toFixed(4)}, net ${netLegPnl >= 0 ? '+' : ''}$${netLegPnl.toFixed(2)})`.slice(0, 300),
    price: fillPrice,
    exchangeTimestamp: exIso,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `paperTrades/${trade.id}`);
  }
}

export async function updatePaperTradeStopLoss(
  trade: PaperTradeRecord,
  newStopLoss: number,
  price: number,
  exchangeTimestamp: number,
  reason: string,
): Promise<void> {
  if (trade.status === 'CLOSED' || newStopLoss <= 0) return;
  const exIso = new Date(exchangeTimestamp).toISOString();
  const batch = writeBatch(db);
  batch.update(doc(db, 'paperTrades', trade.id), {
    stopLoss: newStopLoss,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, `paperTrades/${trade.id}/events`, genId('evt')), {
    ownerId: trade.ownerId,
    tradeId: trade.id,
    eventType: 'STOP_UPDATED',
    message: `${reason}: stop moved to ${newStopLoss.toFixed(4)}`.slice(0, 300),
    price,
    exchangeTimestamp: exIso,
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `paperTrades/${trade.id}`);
  }
}

export async function logDataQualityEvent(
  ownerId: string,
  level: 'INFO' | 'WARN' | 'ERROR',
  category: string,
  message: string,
): Promise<void> {
  try {
    await setDoc(doc(db, 'dataQualityEvents', genId('dq')), {
      ownerId,
      level,
      category: category.slice(0, 48),
      message: message.slice(0, 300),
      createdAt: serverTimestamp(),
    });
  } catch {
    // Avoid cascading error loops while logging telemetry
  }
}
