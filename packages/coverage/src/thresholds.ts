import type { KuwasafeConfig } from '@kuwasafe/config';
import type { CoverageSummary, CoverageTotals } from '@kuwasafe/core';

export type CoverageMetricName = 'lines' | 'statements' | 'functions' | 'branches';
export const METRIC_NAMES: readonly CoverageMetricName[] = [
  'lines',
  'statements',
  'functions',
  'branches',
];

export type Thresholds = KuwasafeConfig['coverage']['thresholds'];

export interface ThresholdFailure {
  /** `global` or the project-relative path of the file that missed the threshold. */
  scope: string;
  metric: CoverageMetricName;
  actual: number;
  required: number;
}

export interface ThresholdResult {
  passed: boolean;
  /** True when at least one threshold is configured. */
  checked: boolean;
  failures: ThresholdFailure[];
}

function check(scope: string, totals: CoverageTotals, thresholds: Thresholds): ThresholdFailure[] {
  const failures: ThresholdFailure[] = [];
  for (const name of METRIC_NAMES) {
    const required = thresholds[name];
    if (required === undefined) continue;
    const entry = totals[name];
    // Nothing to cover (for example a file without branches) can never fail a threshold.
    if (entry.total === 0) continue;
    if (entry.pct + 1e-9 < required)
      failures.push({ scope, metric: name, actual: entry.pct, required });
  }
  return failures;
}

/** Evaluates coverage thresholds globally and, when `perFile` is set, for every file. */
export function evaluateThresholds(
  summary: CoverageSummary,
  thresholds: Thresholds,
  options: { perFile?: boolean } = {},
): ThresholdResult {
  const configured = METRIC_NAMES.some((name) => thresholds[name] !== undefined);
  if (!configured) return { passed: true, checked: false, failures: [] };
  const failures = options.perFile
    ? summary.files.flatMap((file) => check(file.path, file.totals, thresholds))
    : check('global', summary.totals, thresholds);
  return { passed: failures.length === 0, checked: true, failures };
}

/** One-line description of a failure, e.g. `lines 71.4% < 80% (global)`. */
export function describeFailure(failure: ThresholdFailure): string {
  return `${failure.metric} ${failure.actual}% < ${failure.required}% (${failure.scope})`;
}
