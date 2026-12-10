import path from 'node:path';
import {
  nodeFs,
  type CoverageSummary,
  type ProjectFileSystem,
  type TestRunResult,
} from '@kuwasafe/core';

export const HISTORY_FILE = '.kuwasafe/history.json';
const HISTORY_VERSION = 1;

export interface HistoryEntry {
  /** ISO timestamp of the run. */
  timestamp: string;
  runner: string;
  success: boolean;
  durationMs: number;
  tests: { total: number; passed: number; failed: number; skipped: number };
  /** Coverage percentages (0..100), present when coverage was collected. */
  coverage?: { lines: number; statements: number; functions: number; branches: number };
  /**
   * `file › full test name` of tests that failed in this run (capped). Lets the dashboard show new, fixed
   * and recurring failures. Absent in entries written by older versions.
   */
  failedTests?: string[];
}

/** Upper bound on remembered failing tests per run, so history.json stays small. */
export const MAX_FAILED_TESTS_PER_ENTRY = 25;

interface HistoryFile {
  version: number;
  entries: HistoryEntry[];
}

/** Builds a history entry from a finished run. */
export function entryFromRun(
  run: TestRunResult,
  coverage: CoverageSummary | undefined = run.coverage,
): HistoryEntry {
  const entry: HistoryEntry = {
    timestamp: run.startedAt,
    runner: run.runner,
    success: run.success,
    durationMs: run.durationMs,
    tests: {
      total: run.stats.tests,
      passed: run.stats.passed,
      failed: run.stats.failed,
      skipped: run.stats.skipped + run.stats.todo,
    },
  };
  const failedTests = run.files
    .flatMap((file) =>
      file.tests
        .filter((test) => test.status === 'failed')
        .map((test) => `${file.path} › ${test.fullName}`.slice(0, 300)),
    )
    .slice(0, MAX_FAILED_TESTS_PER_ENTRY);
  if (failedTests.length > 0) entry.failedTests = failedTests;
  if (coverage) {
    entry.coverage = {
      lines: coverage.totals.lines.pct,
      statements: coverage.totals.statements.pct,
      functions: coverage.totals.functions.pct,
      branches: coverage.totals.branches.pct,
    };
  }
  return entry;
}

function isEntry(value: unknown): value is HistoryEntry {
  if (typeof value !== 'object' || value === null) return false;
  const entry = value as Partial<HistoryEntry>;
  return (
    typeof entry.timestamp === 'string' &&
    typeof entry.success === 'boolean' &&
    typeof entry.tests === 'object' &&
    entry.tests !== null &&
    (entry.failedTests === undefined ||
      (Array.isArray(entry.failedTests) && entry.failedTests.every((t) => typeof t === 'string')))
  );
}

/** Reads the history. A missing or corrupt file yields an empty history (it is only a convenience). */
export async function readHistory(
  rootDir: string,
  fs: ProjectFileSystem = nodeFs,
): Promise<HistoryEntry[]> {
  const raw = await fs.readFileIfExists(path.join(rootDir, HISTORY_FILE));
  if (raw === undefined) return [];
  try {
    const parsed = JSON.parse(raw) as Partial<HistoryFile>;
    return Array.isArray(parsed.entries) ? parsed.entries.filter(isEntry) : [];
  } catch {
    return [];
  }
}

/** Appends an entry and trims the history to `limit` entries. Returns the new history. */
export async function appendHistory(
  rootDir: string,
  entry: HistoryEntry,
  limit: number,
  fs: ProjectFileSystem = nodeFs,
): Promise<HistoryEntry[]> {
  const entries = [...(await readHistory(rootDir, fs)), entry].slice(-Math.max(1, limit));
  const file = path.join(rootDir, HISTORY_FILE);
  await fs.mkdir(path.dirname(file));
  const body: HistoryFile = { version: HISTORY_VERSION, entries };
  await fs.writeFile(file, `${JSON.stringify(body, null, 2)}\n`);
  return entries;
}

export interface CoverageTrend {
  /** Change versus the previous run in percentage points (positive = improved). */
  delta: { lines: number; statements: number; functions: number; branches: number };
  /** `lines` percentage of the most recent runs, oldest first. */
  series: number[];
  direction: 'up' | 'down' | 'flat';
}

/** Compares the latest run with the previous one that has coverage. Undefined without two data points. */
export function computeTrend(
  history: readonly HistoryEntry[],
  window = 20,
): CoverageTrend | undefined {
  const withCoverage = history.filter(
    (entry): entry is HistoryEntry & { coverage: NonNullable<HistoryEntry['coverage']> } =>
      Boolean(entry.coverage),
  );
  if (withCoverage.length < 2) return undefined;
  const latest = withCoverage[withCoverage.length - 1]!.coverage;
  const previous = withCoverage[withCoverage.length - 2]!.coverage;
  const diff = (a: number, b: number): number => Math.round((a - b) * 100) / 100;
  const delta = {
    lines: diff(latest.lines, previous.lines),
    statements: diff(latest.statements, previous.statements),
    functions: diff(latest.functions, previous.functions),
    branches: diff(latest.branches, previous.branches),
  };
  const direction = delta.lines > 0 ? 'up' : delta.lines < 0 ? 'down' : 'flat';
  return {
    delta,
    series: withCoverage.slice(-window).map((entry) => entry.coverage.lines),
    direction,
  };
}
