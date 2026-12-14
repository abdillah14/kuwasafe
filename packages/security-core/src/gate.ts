import { meetsThreshold } from './severity.js';
import type { Finding, ScanResult, Severity } from './types.js';

/** Exit codes of `kuwasafe security`. They extend the codes used by the rest of the CLI. */
export const SecurityExit = {
  Clean: 0,
  /** Unexpected error. */
  Error: 1,
  Usage: 2,
  /** Findings at or above the `failOn` severity. */
  GateFailed: 5,
  /** A scanner failed, so the result cannot be trusted as complete. */
  Incomplete: 6,
  Cancelled: 130,
} as const;

export interface GateResult {
  passed: boolean;
  threshold: Severity;
  /** Findings that tripped the gate. */
  failing: Finding[];
}

/**
 * The quality gate. Informational findings and `manual-review` findings never fail it, and a finding
 * counts only when it is an actual issue: suppressed and baselined findings are excluded by the pipeline.
 */
export function evaluateGate(findings: readonly Finding[], threshold: Severity): GateResult {
  const failing = findings.filter(
    (finding) => finding.kind !== 'informational' && meetsThreshold(finding.severity, threshold),
  );
  return { passed: failing.length === 0, threshold, failing };
}

/** Exit code for a finished scan. A failed scanner outranks a clean gate: silence is not safety. */
export function exitCodeFor(result: ScanResult, gate: GateResult): number {
  if (result.cancelled) return SecurityExit.Cancelled;
  if (!gate.passed) return SecurityExit.GateFailed;
  if (result.scanners.some((scanner) => scanner.status === 'failed'))
    return SecurityExit.Incomplete;
  return SecurityExit.Clean;
}
