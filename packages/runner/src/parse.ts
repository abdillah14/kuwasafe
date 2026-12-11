import path from 'node:path';
import {
  toPosix,
  type TestCaseResult,
  type TestFileResult,
  type TestStats,
  type TestStatus,
} from '@kuwasafe/core';

// eslint-disable-next-line no-control-regex
const ANSI = /\u001B\[[0-?]*[ -/]*[@-~]/g;

/** Removes terminal colour codes from runner output. */
export function stripAnsi(text: string): string {
  return text.replace(ANSI, '');
}

interface RawAssertion {
  title?: unknown;
  fullName?: unknown;
  status?: unknown;
  duration?: unknown;
  failureMessages?: unknown;
}

interface RawFile {
  name?: unknown;
  status?: unknown;
  message?: unknown;
  startTime?: unknown;
  endTime?: unknown;
  assertionResults?: unknown;
}

function mapStatus(value: unknown): TestStatus {
  switch (value) {
    case 'passed':
      return 'passed';
    case 'failed':
      return 'failed';
    case 'todo':
      return 'todo';
    default:
      return 'skipped';
  }
}

function toRelative(rootDir: string, name: string): string {
  if (path.isAbsolute(name) || /^[A-Za-z]:/.test(name)) {
    const relative = path.relative(rootDir, name);
    return toPosix(relative.startsWith('..') ? name : relative);
  }
  return toPosix(name);
}

/**
 * Parses the Jest-compatible JSON report produced by both Vitest (`--reporter=json`) and Jest
 * (`--json`) into kuwasafe's result model.
 */
export function parseJsonReport(content: string, rootDir: string): TestFileResult[] {
  let data: unknown;
  try {
    data = JSON.parse(content);
  } catch (error) {
    throw new Error(`The runner's JSON report is not valid JSON: ${(error as Error).message}`, {
      cause: error,
    });
  }
  const results = (data as { testResults?: unknown } | null)?.testResults;
  if (!Array.isArray(results))
    throw new Error('The runner\'s JSON report has no "testResults" array.');

  return (results as RawFile[]).map((file): TestFileResult => {
    const assertions = Array.isArray(file.assertionResults)
      ? (file.assertionResults as RawAssertion[])
      : [];
    const tests: TestCaseResult[] = assertions.map((assertion) => {
      const title =
        typeof assertion.title === 'string'
          ? assertion.title
          : String(assertion.fullName ?? 'unnamed test');
      return {
        name: title,
        fullName: typeof assertion.fullName === 'string' ? assertion.fullName : title,
        status: mapStatus(assertion.status),
        durationMs: typeof assertion.duration === 'number' ? Math.round(assertion.duration) : 0,
        failureMessages: Array.isArray(assertion.failureMessages)
          ? assertion.failureMessages.map((m) => stripAnsi(String(m)))
          : [],
      };
    });
    const start = typeof file.startTime === 'number' ? file.startTime : 0;
    const end = typeof file.endTime === 'number' ? file.endTime : start;
    const anyFailed = tests.some((t) => t.status === 'failed');
    const anyRan = tests.some((t) => t.status === 'passed');
    const failedToLoad = file.status === 'failed' && tests.length === 0;
    const result: TestFileResult = {
      path: toRelative(rootDir, String(file.name ?? 'unknown')),
      status: anyFailed || file.status === 'failed' ? 'failed' : anyRan ? 'passed' : 'skipped',
      durationMs: Math.max(0, Math.round(end - start)),
      tests,
    };
    if (
      failedToLoad ||
      (file.status === 'failed' && typeof file.message === 'string' && file.message.length > 0)
    ) {
      const message = typeof file.message === 'string' ? stripAnsi(file.message).trim() : '';
      if (message) result.errorMessage = message;
      else if (failedToLoad) result.errorMessage = 'The test file failed to load.';
    }
    return result;
  });
}

/** Aggregates per-file results into totals. */
export function computeStats(files: readonly TestFileResult[]): TestStats {
  const stats: TestStats = {
    files: files.length,
    filesFailed: 0,
    tests: 0,
    passed: 0,
    failed: 0,
    skipped: 0,
    todo: 0,
  };
  for (const file of files) {
    if (file.status === 'failed') stats.filesFailed += 1;
    for (const test of file.tests) {
      stats.tests += 1;
      stats[test.status] += 1;
      if (test.flaky) stats.flaky = (stats.flaky ?? 0) + 1;
    }
  }
  return stats;
}
