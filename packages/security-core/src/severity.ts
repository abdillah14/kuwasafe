import { SEVERITIES, type Confidence, type Finding, type Severity } from './types.js';

const RANK: Record<Severity, number> = { critical: 4, high: 3, medium: 2, low: 1, info: 0 };
const CONFIDENCE_RANK: Record<Confidence, number> = { high: 2, medium: 1, low: 0 };

/** Positive when `a` is more serious than `b`. */
export function compareSeverity(a: Severity, b: Severity): number {
  return RANK[a] - RANK[b];
}

export function severityRank(severity: Severity): number {
  return RANK[severity];
}

/** True when `severity` is at least as serious as `threshold`. */
export function meetsThreshold(severity: Severity, threshold: Severity): boolean {
  return RANK[severity] >= RANK[threshold];
}

/** Maps a CVSS base score to a severity using the CVSS v3/v4 qualitative rating scale. */
export function severityFromCvss(score: number): Severity {
  if (score >= 9) return 'critical';
  if (score >= 7) return 'high';
  if (score >= 4) return 'medium';
  if (score > 0) return 'low';
  return 'info';
}

/** Parses a user supplied severity name (case-insensitive); `none` and `informational` mean `info`. */
export function parseSeverity(value: string): Severity | undefined {
  const normalized = value.trim().toLowerCase();
  if (normalized === 'informational' || normalized === 'none') return 'info';
  return (SEVERITIES as readonly string[]).includes(normalized)
    ? (normalized as Severity)
    : undefined;
}

/** Most serious first, then most certain, then by location, so output is deterministic. */
export function compareFindings(a: Finding, b: Finding): number {
  return (
    RANK[b.severity] - RANK[a.severity] ||
    CONFIDENCE_RANK[b.confidence] - CONFIDENCE_RANK[a.confidence] ||
    (a.location?.file ?? '').localeCompare(b.location?.file ?? '') ||
    (a.location?.line ?? 0) - (b.location?.line ?? 0) ||
    a.ruleId.localeCompare(b.ruleId) ||
    a.id.localeCompare(b.id)
  );
}

export function countBySeverity(findings: readonly Finding[]): Record<Severity, number> {
  const counts: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  for (const finding of findings) counts[finding.severity] += 1;
  return counts;
}
