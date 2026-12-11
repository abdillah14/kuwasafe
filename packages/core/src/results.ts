import type { RunnerId } from '@kuwasafe/config';

export type TestStatus = 'passed' | 'failed' | 'skipped' | 'todo';

export interface TestCaseResult {
  name: string;
  fullName: string;
  status: TestStatus;
  durationMs: number;
  /** Messages of the failed attempt(s). Kept for a flaky test, which ends up `passed`. */
  failureMessages: string[];
  /**
   * Set by `kuwasafe test --rerun-failed` when the test failed and then passed when it was run again
   * without any change to the code. `attempts` counts every run of the test, including the failed one.
   */
  flaky?: { attempts: number };
}

export interface TestFileResult {
  /** Project-relative POSIX path. */
  path: string;
  status: 'passed' | 'failed' | 'skipped';
  durationMs: number;
  tests: TestCaseResult[];
  /** Set when the file failed to load/compile (no individual tests ran). */
  errorMessage?: string;
}

export interface TestStats {
  files: number;
  filesFailed: number;
  tests: number;
  passed: number;
  failed: number;
  skipped: number;
  todo: number;
  /** Tests that failed and then passed on a re-run. They are also counted in `passed`. */
  flaky?: number;
}

export interface CoverageMetric {
  total: number;
  covered: number;
  /** Percentage 0..100 (100 when there is nothing to cover). */
  pct: number;
}

export interface CoverageTotals {
  lines: CoverageMetric;
  statements: CoverageMetric;
  functions: CoverageMetric;
  branches: CoverageMetric;
}

export interface FileCoverage {
  /** Project-relative POSIX path. */
  path: string;
  totals: CoverageTotals;
}

export interface CoverageSummary {
  totals: CoverageTotals;
  files: FileCoverage[];
}

export interface FrameworkInfo {
  primary?: string;
  detected: string[];
  language: 'typescript' | 'javascript';
}

export interface TestRunResult {
  runner: RunnerId;
  runnerVersion?: string;
  /** ISO timestamp. */
  startedAt: string;
  durationMs: number;
  success: boolean;
  exitCode: number;
  stats: TestStats;
  files: TestFileResult[];
  framework?: FrameworkInfo;
  coverage?: CoverageSummary;
  kuwasafeVersion: string;
  nodeVersion: string;
  platform: string;
  /** Human readable command line that was executed. */
  command?: string;
}
