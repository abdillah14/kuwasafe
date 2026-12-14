import type { TestRunResult } from '@kuwasafe/core';
import type { CoverageTrend, FlakyReport, HistoryEntry, ThresholdResult } from '@kuwasafe/coverage';

export const REPORT_SCHEMA_VERSION = 1;

/** Everything a reporter needs. This is also the shape of `report.json`. */
export interface KuwasafeReport {
  schemaVersion: typeof REPORT_SCHEMA_VERSION;
  /** ISO timestamp of when the report was produced. */
  generatedAt: string;
  projectName?: string;
  run: TestRunResult;
  thresholds?: ThresholdResult;
  trend?: CoverageTrend;
  history?: HistoryEntry[];
  /** Tests found to fail intermittently (re-runs and run history). Absent when there are none. */
  flaky?: FlakyReport;
  /** Latest security scan, when one exists, so the test dashboard can show both results. */
  security?: SecurityDashboard;
}

export interface SecurityDashboardFinding {
  id: string;
  ruleId: string;
  title: string;
  severity: string;
  kind: string;
  file?: string;
  line?: number;
}

export interface SecurityDashboard {
  startedAt: string;
  filesScanned: number;
  counts: Record<string, number>;
  findings: SecurityDashboardFinding[];
  scanners: Array<{ id: string; status: string; findingCount: number }>;
  htmlPath?: string;
}

const BLOCKS = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'];

/** A compact unicode chart of `values` (0..100 scale unless the data is flat). */
export function sparkline(values: readonly number[]): string {
  if (values.length === 0) return '';
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (max === min) return BLOCKS[3]!.repeat(values.length);
  return values
    .map(
      (value) =>
        BLOCKS[
          Math.min(
            BLOCKS.length - 1,
            Math.floor(((value - min) / (max - min)) * (BLOCKS.length - 1)),
          )
        ]!,
    )
    .join('');
}

export function formatPercent(value: number): string {
  return `${Number.isInteger(value) ? value : value.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')}%`;
}

export function signed(value: number): string {
  return `${value > 0 ? '+' : ''}${value}`;
}
