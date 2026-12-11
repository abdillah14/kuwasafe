import type { TestCaseResult, TestFileResult, TestRunResult } from '@kuwasafe/core';
import { computeStats } from '@kuwasafe/runner';

export interface RerunProgress {
  attempt: number;
  attempts: number;
  /** Test files about to be run again. */
  files: string[];
  /** Failing tests that are still unresolved. */
  pending: number;
}

export interface RerunOutcome {
  /** `file › test name` of tests that failed first and passed on a re-run. */
  flaky: string[];
  /** `file › test name` of tests that failed on every attempt. */
  stillFailing: string[];
  /** Set when a re-run could not be executed (the failures that remain are reported as they were). */
  error?: string;
}

const keyOf = (file: TestFileResult, test: TestCaseResult): string =>
  `${file.path} › ${test.fullName}`;

/**
 * Re-runs the test files that had failures, up to `attempts` times, and marks every test that then
 * passes as flaky. A failure is only forgiven when the very same test passes on a later attempt: tests
 * that keep failing stay failed, and files that failed to load are never re-run. The run's statistics and
 * success flag are updated in place; the failure messages of the first attempt are kept on the test.
 *
 * `rerun` executes the given test files again (without coverage) and returns the fresh results.
 */
export async function rerunFailures(
  run: TestRunResult,
  attempts: number,
  rerun: (files: string[]) => Promise<TestRunResult>,
  onProgress?: (progress: RerunProgress) => void,
): Promise<RerunOutcome> {
  const outcome: RerunOutcome = { flaky: [], stillFailing: [] };
  if (attempts <= 0) return outcome;

  const pending = new Map<string, TestCaseResult>();
  for (const file of run.files)
    for (const test of file.tests)
      if (test.status === 'failed') pending.set(keyOf(file, test), test);

  for (let attempt = 1; attempt <= attempts && pending.size > 0; attempt += 1) {
    const files = [
      ...new Set([...pending.keys()].map((key) => key.slice(0, key.indexOf(' › ')))),
    ].sort();
    onProgress?.({ attempt, attempts, files, pending: pending.size });
    let again: TestRunResult;
    try {
      again = await rerun(files);
    } catch (error) {
      outcome.error = (error as Error).message;
      break;
    }
    const passedNow = new Set<string>();
    for (const file of again.files)
      for (const test of file.tests) if (test.status === 'passed') passedNow.add(keyOf(file, test));
    for (const [key, test] of [...pending]) {
      if (!passedNow.has(key)) continue;
      test.status = 'passed';
      test.flaky = { attempts: attempt + 1 };
      pending.delete(key);
      outcome.flaky.push(key);
    }
  }
  outcome.stillFailing = [...pending.keys()];

  if (outcome.flaky.length > 0) {
    for (const file of run.files) {
      const failed = file.tests.some((test) => test.status === 'failed');
      if (file.status === 'failed' && !failed && !file.errorMessage) file.status = 'passed';
    }
    run.stats = computeStats(run.files);
    run.success = run.stats.failed === 0 && run.stats.filesFailed === 0;
  }
  return outcome;
}
