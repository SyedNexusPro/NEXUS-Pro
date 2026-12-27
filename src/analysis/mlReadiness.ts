import type { MLReadinessState } from '../shared/types';

export const ML_REQUIRED_FORWARD_TRADES = 100;

/**
 * Module 10 — Live Forward Learning Readiness Gate.
 * Keeps ML strictly disabled until sufficient verified, forward-labelled closed paper trades exist.
 * Never fabricates model accuracy or allows unvalidated ML trade authorization.
 */
export function evaluateMLReadiness(
  verifiedClosedTrades: number,
  forwardObservationsCount: number,
): MLReadinessState {
  const safeClosed = Math.max(0, Math.floor(verifiedClosedTrades));
  const safeObs = Math.max(0, Math.floor(forwardObservationsCount));

  return {
    enabled: false,
    status: 'DISABLED_INSUFFICIENT_DATA',
    verifiedClosedTrades: safeClosed,
    requiredTrades: ML_REQUIRED_FORWARD_TRADES,
    forwardObservationsCount: safeObs,
    validationProtocol:
      'Strict time-ordered walk-forward split (no future leakage), Brier calibration tracking, and comparison against deterministic confluence baseline required before activation.',
    reason:
      safeClosed < ML_REQUIRED_FORWARD_TRADES
        ? `ML secondary scorer is disabled: ${safeClosed}/${ML_REQUIRED_FORWARD_TRADES} verified forward-labelled closed paper trades collected. Historical backtesting is intentionally prohibited.`
        : 'Sufficient raw sample count reached, awaiting offline time-ordered calibration audit before enabling secondary scoring.',
    baselineComparison:
      'Baseline is the deterministic 10-factor confluence score + 10 mandatory validation gates. No ML uplift claimed.',
  };
}
