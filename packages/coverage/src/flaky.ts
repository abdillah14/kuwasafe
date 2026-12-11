import { MAX_FAILED_TESTS_PER_ENTRY, type HistoryEntry } from './history.js';

/**
 * How sure kuwasafe is that a test is flaky.
 *
 * - `confirmed`: the test both failed and passed on exactly the same code (it failed and then passed when
 *   re-run, or the history holds a pass and a fail for the same code revision).
 * - `suspected`: the test keeps flipping between passing and failing across runs, but the code changed in
 *   between, so a real regression and fix cannot be ruled out.
 */
export type FlakyVerdict = 'confirmed' | 'suspected';

export interface FlakyTest {
  /** `file › full test name`, the same key the history uses. */
  key: string;
  file: string;
  name: string;
  verdict: FlakyVerdict;
  /** Runs in the analysed window in which the outcome of this test is known. */
  observations: number;
  /** Observed runs in which it failed (including failed-then-passed runs). */
  failures: number;
  /** Changes between passing and failing from one observed run to the next. */
  flips: number;
  /** Timestamp of the latest failure. */
  lastFailure: string;
  /** One sentence explaining why it is flagged. */
  evidence: string;
}

export interface FlakyReport {
  /** Number of most recent runs that were considered. */
  window: number;
  /** How many runs were actually available in that window. */
  runsAnalyzed: number;
  tests: FlakyTest[];
}

export interface FlakyOptions {
  /** Most recent runs to look at. Default 30. */
  window?: number;
  /** Observations needed before a test can be called suspected. Default 4. */
  minObservations?: number;
  /** Maximum number of tests returned. Default 50. */
  limit?: number;
}

type Outcome = 'pass' | 'fail' | 'rerun';

const SEPARATOR = ' › ';

function splitKey(key: string): { file: string; name: string } {
  const index = key.indexOf(SEPARATOR);
  return index === -1
    ? { file: '', name: key }
    : { file: key.slice(0, index), name: key.slice(index + SEPARATOR.length) };
}

/** What the run `entry` tells us about `key`, or undefined when it does not say. */
function outcomeIn(entry: HistoryEntry, key: string, file: string): Outcome | undefined {
  if (entry.flakyTests?.includes(key)) return 'rerun';
  if (entry.failedTests?.includes(key)) return 'fail';
  // A capped list may be missing failures, so absence proves nothing.
  if ((entry.failedTests?.length ?? 0) >= MAX_FAILED_TESTS_PER_ENTRY) return undefined;
  return file !== '' && entry.ranFiles?.includes(file) ? 'pass' : undefined;
}

function shortRevision(revision: string): string {
  return revision.length > 12 ? revision.slice(0, 12) : revision;
}

/**
 * Finds tests that fail intermittently, from the run history. It never executes anything and it only
 * reports what the recorded runs support:
 *
 * - a test that failed and passed on a re-run in the same run is flaky (`confirmed`);
 * - a test that both passed and failed on the same code revision is flaky (`confirmed`);
 * - a test that alternates between pass and fail at least three times across at least four runs, with
 *   at least two failures, is `suspected` (the code may have changed between runs).
 *
 * A test that failed in a row and then was fixed is not reported: that is a regression, not flakiness.
 */
export function analyzeFlakiness(
  history: readonly HistoryEntry[],
  options: FlakyOptions = {},
): FlakyReport {
  const window = Math.max(1, options.window ?? 30);
  const minObservations = Math.max(2, options.minObservations ?? 4);
  const limit = Math.max(1, options.limit ?? 50);
  const entries = history.slice(-window);

  const candidates = new Set<string>();
  for (const entry of entries) {
    for (const key of entry.failedTests ?? []) candidates.add(key);
    for (const key of entry.flakyTests ?? []) candidates.add(key);
  }

  const found: FlakyTest[] = [];
  for (const key of candidates) {
    const { file, name } = splitKey(key);
    const timeline: Array<{ entry: HistoryEntry; outcome: Outcome }> = [];
    for (const entry of entries) {
      const outcome = outcomeIn(entry, key, file);
      if (outcome) timeline.push({ entry, outcome });
    }
    const failures = timeline.filter((t) => t.outcome !== 'pass');
    if (failures.length === 0) continue;

    // 1. Same run: failed, then passed on a re-run.
    const rerun = [...timeline].reverse().find((t) => t.outcome === 'rerun');
    // 2. Same code, both outcomes.
    const byRevision = new Map<string, { pass: number; fail: number }>();
    for (const { entry, outcome } of timeline) {
      if (!entry.revision) continue;
      const counts = byRevision.get(entry.revision) ?? { pass: 0, fail: 0 };
      if (outcome === 'pass') counts.pass += 1;
      else counts.fail += 1;
      byRevision.set(entry.revision, counts);
    }
    const sameCode = [...byRevision].find(([, counts]) => counts.pass > 0 && counts.fail > 0);

    // 3. Flip counting: a re-run counts as a fail followed by a pass.
    const sequence: Array<'pass' | 'fail'> = [];
    for (const { outcome } of timeline) {
      if (outcome === 'rerun') sequence.push('fail', 'pass');
      else sequence.push(outcome);
    }
    let flips = 0;
    for (let i = 1; i < sequence.length; i += 1) if (sequence[i] !== sequence[i - 1]) flips += 1;

    let verdict: FlakyVerdict | undefined;
    let evidence = '';
    if (rerun) {
      verdict = 'confirmed';
      evidence = 'failed, then passed when re-run without any change to the code';
    } else if (sameCode) {
      verdict = 'confirmed';
      const [revision, counts] = sameCode;
      evidence = `passed ${counts.pass}× and failed ${counts.fail}× on the same code (${shortRevision(revision)})`;
    } else if (timeline.length >= minObservations && failures.length >= 2 && flips >= 3) {
      verdict = 'suspected';
      evidence = `failed in ${failures.length} of the last ${timeline.length} runs, alternating with passes (the code changed in between, so a regression cannot be ruled out)`;
    }
    if (!verdict) continue;

    const last = failures[failures.length - 1]!;
    found.push({
      key,
      file,
      name,
      verdict,
      observations: timeline.length,
      failures: failures.length,
      flips,
      lastFailure: last.entry.timestamp,
      evidence,
    });
  }

  found.sort(
    (a, b) =>
      Number(b.verdict === 'confirmed') - Number(a.verdict === 'confirmed') ||
      b.failures / b.observations - a.failures / a.observations ||
      b.lastFailure.localeCompare(a.lastFailure) ||
      a.key.localeCompare(b.key),
  );
  return { window, runsAnalyzed: entries.length, tests: found.slice(0, limit) };
}
