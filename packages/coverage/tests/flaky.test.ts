import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createMemoryFs, type TestRunResult } from '@kuwasafe/core';
import {
  MAX_FAILED_TESTS_PER_ENTRY,
  analyzeFlakiness,
  appendHistory,
  entryFromRun,
  readHistory,
  type HistoryEntry,
} from '../src/index.js';

const FILE = 'src/a.test.ts';
const KEY = `${FILE} › suite works`;

let clock = 0;
function entry(extra: Partial<HistoryEntry> = {}): HistoryEntry {
  clock += 1;
  return {
    timestamp: new Date(Date.UTC(2025, 0, 1, 0, clock)).toISOString(),
    runner: 'vitest',
    success: true,
    durationMs: 10,
    tests: { total: 1, passed: 1, failed: 0, skipped: 0 },
    ranFiles: [FILE],
    ...extra,
  };
}
const passing = (extra: Partial<HistoryEntry> = {}) => entry(extra);
const failing = (extra: Partial<HistoryEntry> = {}) =>
  entry({ success: false, failedTests: [KEY], ...extra });

describe('analyzeFlakiness', () => {
  it('reports nothing for an empty or all-green history', () => {
    expect(analyzeFlakiness([]).tests).toEqual([]);
    expect(analyzeFlakiness([passing(), passing(), passing()]).tests).toEqual([]);
  });

  it('confirms a test that failed and passed on a re-run', () => {
    const report = analyzeFlakiness([passing(), entry({ flakyTests: [KEY] })]);
    expect(report.tests).toHaveLength(1);
    expect(report.tests[0]).toMatchObject({ key: KEY, file: FILE, name: 'suite works' });
    expect(report.tests[0]?.verdict).toBe('confirmed');
    expect(report.tests[0]?.evidence).toMatch(/re-run/);
  });

  it('confirms a test that both passed and failed on the same code revision', () => {
    const report = analyzeFlakiness([
      passing({ revision: 'abc123def456' }),
      failing({ revision: 'abc123def456' }),
    ]);
    expect(report.tests[0]?.verdict).toBe('confirmed');
    expect(report.tests[0]?.evidence).toMatch(/same code \(abc123def456\)/);
  });

  it('does not call a regression that was then fixed flaky', () => {
    const report = analyzeFlakiness([
      passing({ revision: 'r1' }),
      failing({ revision: 'r2' }),
      failing({ revision: 'r3' }),
      passing({ revision: 'r4' }),
      passing({ revision: 'r5' }),
    ]);
    expect(report.tests).toEqual([]);
  });

  it('suspects a test that keeps flipping across changing code, but not one that flipped once', () => {
    const flipping = analyzeFlakiness([
      passing({ revision: '1' }),
      failing({ revision: '2' }),
      passing({ revision: '3' }),
      failing({ revision: '4' }),
      passing({ revision: '5' }),
    ]);
    expect(flipping.tests[0]?.verdict).toBe('suspected');
    expect(flipping.tests[0]).toMatchObject({ failures: 2, observations: 5, flips: 4 });

    // Not enough observations or flips.
    expect(analyzeFlakiness([passing(), failing(), passing()]).tests).toEqual([]);
    expect(analyzeFlakiness([passing(), passing(), failing(), failing()]).tests).toEqual([]);
  });

  it('never counts a run as a pass when the test file is not known to have run', () => {
    // No ranFiles: absence from failedTests proves nothing, so nothing is observed to pass.
    const noFiles = (extra: Partial<HistoryEntry> = {}) => {
      const e = entry(extra);
      delete e.ranFiles;
      return e;
    };
    const report = analyzeFlakiness([
      noFiles({ failedTests: [KEY] }),
      noFiles(),
      noFiles({ failedTests: [KEY] }),
      noFiles(),
      noFiles({ failedTests: [KEY] }),
    ]);
    expect(report.tests).toEqual([]);
  });

  it('does not infer a pass from a capped failure list', () => {
    const many = Array.from({ length: MAX_FAILED_TESTS_PER_ENTRY }, (_, i) => `x.test.ts › t${i}`);
    const capped = entry({ success: false, failedTests: many });
    const report = analyzeFlakiness([failing(), capped, failing(), capped, failing()]);
    // The key is absent from the capped lists, which says nothing about it.
    expect(report.tests.find((t) => t.key === KEY)).toBeUndefined();
  });

  it('lists confirmed tests first, honours the window and the limit', () => {
    const other = 'src/b.test.ts › other';
    const history = [
      entry({ flakyTests: [KEY] }),
      passing(),
      passing(),
      entry({ ranFiles: [FILE, 'src/b.test.ts'], failedTests: [other] }),
      entry({ ranFiles: [FILE, 'src/b.test.ts'] }),
      entry({ ranFiles: [FILE, 'src/b.test.ts'], failedTests: [other] }),
      entry({ ranFiles: [FILE, 'src/b.test.ts'] }),
      entry({ ranFiles: [FILE, 'src/b.test.ts'], failedTests: [other] }),
    ];
    const all = analyzeFlakiness(history);
    expect(all.tests.map((t) => [t.name, t.verdict])).toEqual([
      ['suite works', 'confirmed'],
      ['other', 'suspected'],
    ]);
    expect(all.runsAnalyzed).toBe(8);
    expect(analyzeFlakiness(history, { limit: 1 }).tests).toHaveLength(1);
    // A window of the last five runs no longer contains the re-run.
    const recent = analyzeFlakiness(history, { window: 5 });
    expect(recent.runsAnalyzed).toBe(5);
    expect(recent.tests.map((t) => t.name)).toEqual(['other']);
  });

  it('copes with legacy entries that have none of the new fields', () => {
    const legacy: HistoryEntry = {
      timestamp: '2024-01-01T00:00:00.000Z',
      runner: 'jest',
      success: false,
      durationMs: 1,
      tests: { total: 1, passed: 0, failed: 1, skipped: 0 },
      failedTests: [KEY],
    };
    expect(analyzeFlakiness([legacy, legacy, legacy]).tests).toEqual([]);
  });
});

describe('history entries and flakiness', () => {
  const run = (): TestRunResult => ({
    runner: 'vitest',
    startedAt: '2025-01-01T00:00:00.000Z',
    durationMs: 5,
    success: true,
    exitCode: 0,
    stats: {
      files: 2,
      filesFailed: 0,
      tests: 2,
      passed: 2,
      failed: 0,
      skipped: 0,
      todo: 0,
      flaky: 1,
    },
    files: [
      {
        path: FILE,
        status: 'passed',
        durationMs: 1,
        tests: [
          {
            name: 'works',
            fullName: 'suite works',
            status: 'passed',
            durationMs: 1,
            failureMessages: ['boom'],
            flaky: { attempts: 2 },
          },
        ],
      },
      {
        path: 'src/skipped.test.ts',
        status: 'skipped',
        durationMs: 0,
        tests: [
          { name: 'x', fullName: 'x', status: 'skipped', durationMs: 0, failureMessages: [] },
        ],
      },
    ],
    kuwasafeVersion: '0.0.0',
    nodeVersion: 'v22',
    platform: 'test',
  });

  it('records re-run flaky tests, ran files and the revision', async () => {
    const built = entryFromRun(run(), undefined, { revision: 'abc+123' });
    expect(built.flakyTests).toEqual([KEY]);
    expect(built.failedTests).toBeUndefined();
    expect(built.ranFiles).toEqual([FILE]);
    expect(built.revision).toBe('abc+123');

    const root = path.resolve('/project');
    const fs = createMemoryFs({}, root);
    await appendHistory(root, built, 10, fs);
    expect((await readHistory(root, fs))[0]).toEqual(built);
  });

  it('leaves out ranFiles when a name filter was used', () => {
    expect(entryFromRun(run(), undefined, { nameFiltered: true }).ranFiles).toBeUndefined();
  });

  it('rejects history files with malformed flaky fields', async () => {
    const root = path.resolve('/project');
    for (const bad of [{ flakyTests: [1] }, { ranFiles: 'x' }, { revision: 5 }]) {
      const fs = createMemoryFs(
        {
          '.kuwasafe/history.json': JSON.stringify({
            version: 1,
            entries: [{ ...entryFromRun(run()), ...bad }],
          }),
        },
        root,
      );
      expect(await readHistory(root, fs)).toEqual([]);
    }
  });
});
