import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseConfig } from '@kuwasafe/config';
import { DependencyError, createMemoryFs, type TestRunResult } from '@kuwasafe/core';
import {
  appendHistory,
  assertCoverageProviderInstalled,
  computeTrend,
  coverageArgs,
  defaultCoverageInclude,
  describeFailure,
  effectiveReporters,
  entryFromRun,
  evaluateThresholds,
  parseCoverageSummary,
  parseLcov,
  readCoverage,
  readHistory,
  resolveCoverageProvider,
  type HistoryEntry,
} from '../src/index.js';

const root = path.resolve('/project');

function summaryJson(): string {
  const m = (covered: number, total: number) => ({
    total,
    covered,
    skipped: 0,
    pct: total ? (covered / total) * 100 : 100,
  });
  const file = (covered: number, total: number) => ({
    lines: m(covered, total),
    statements: m(covered, total),
    functions: m(covered, total),
    branches: m(0, 0),
  });
  return JSON.stringify({
    total: { lines: m(8, 10), statements: m(8, 10), functions: m(3, 4), branches: m(1, 2) },
    [path.join(root, 'src', 'a.ts')]: file(10, 10),
    [path.join(root, 'src', 'b.ts')]: file(0, 10),
  });
}

describe('parseCoverageSummary', () => {
  it('converts absolute file keys to project-relative POSIX paths', () => {
    const summary = parseCoverageSummary(summaryJson(), root);
    expect(summary.files.map((f) => f.path)).toEqual(['src/a.ts', 'src/b.ts']);
    expect(summary.totals.lines).toEqual({ total: 10, covered: 8, pct: 80 });
    expect(summary.totals.branches.pct).toBe(50);
    expect(summary.files[0]?.totals.branches.pct).toBe(100);
  });

  it('rejects invalid input with a clear message', () => {
    expect(() => parseCoverageSummary('nope', root)).toThrow(/not valid JSON/);
    expect(() => parseCoverageSummary('{}', root)).toThrow(/no "total"/);
  });
});

describe('parseLcov', () => {
  it('aggregates per-file records', () => {
    const lcov = [
      'SF:' + path.join(root, 'src', 'a.ts'),
      'FNF:2',
      'FNH:1',
      'BRF:4',
      'BRH:2',
      'LF:10',
      'LH:9',
      'end_of_record',
      'SF:src/b.ts',
      'FNF:0',
      'FNH:0',
      'LF:5',
      'LH:0',
      'end_of_record',
    ].join('\n');
    const summary = parseLcov(lcov, root);
    expect(summary.files.map((f) => f.path)).toEqual(['src/a.ts', 'src/b.ts']);
    expect(summary.totals.lines).toMatchObject({ total: 15, covered: 9, pct: 60 });
    expect(summary.totals.functions.pct).toBe(50);
    expect(summary.files[1]?.totals.functions.pct).toBe(100);
  });
});

describe('readCoverage', () => {
  it('prefers coverage-summary.json, then lcov.info, then undefined', async () => {
    const fs = createMemoryFs({ 'coverage/coverage-summary.json': summaryJson() }, root);
    expect((await readCoverage(root, 'coverage', fs))?.files).toHaveLength(2);
    const lcovOnly = createMemoryFs(
      { 'coverage/lcov.info': 'SF:src/a.ts\nLF:1\nLH:1\nend_of_record' },
      root,
    );
    expect((await readCoverage(root, 'coverage', lcovOnly))?.files).toHaveLength(1);
    expect(await readCoverage(root, 'coverage', createMemoryFs({}, root))).toBeUndefined();
  });
});

describe('evaluateThresholds', () => {
  const summary = parseCoverageSummary(summaryJson(), root);

  it('passes when nothing is configured', () => {
    expect(evaluateThresholds(summary, {})).toEqual({ passed: true, checked: false, failures: [] });
  });

  it('checks global totals', () => {
    const ok = evaluateThresholds(summary, { lines: 80, functions: 75 });
    expect(ok.passed).toBe(true);
    const bad = evaluateThresholds(summary, { lines: 90, branches: 40 });
    expect(bad.failures).toEqual([{ scope: 'global', metric: 'lines', actual: 80, required: 90 }]);
    expect(describeFailure(bad.failures[0]!)).toBe('lines 80% < 90% (global)');
  });

  it('checks every file when perFile is set and ignores empty metrics', () => {
    const result = evaluateThresholds(summary, { lines: 50, branches: 100 }, { perFile: true });
    expect(result.failures).toEqual([
      { scope: 'src/b.ts', metric: 'lines', actual: 0, required: 50 },
    ]);
  });
});

describe('coverage options', () => {
  const config = parseConfig({
    coverage: { directory: 'cov', reporters: ['text', 'lcov'], include: [] },
  });

  it('resolves the provider from config, installed packages and runner', () => {
    expect(resolveCoverageProvider('vitest', 'istanbul', []).packageName).toBe(
      '@vitest/coverage-istanbul',
    );
    expect(resolveCoverageProvider('vitest', 'auto', ['istanbul']).provider).toBe('istanbul');
    expect(resolveCoverageProvider('vitest', 'auto', []).provider).toBe('v8');
    const jest = resolveCoverageProvider('jest', 'auto', []);
    expect(jest.provider).toBe('istanbul');
    expect(jest.packageName).toBeUndefined();
  });

  it('explains how to install a missing provider', () => {
    const choice = resolveCoverageProvider('vitest', 'v8', []);
    expect(() => assertCoverageProviderInstalled(choice, [])).toThrow(DependencyError);
    expect(() => assertCoverageProviderInstalled(choice, ['v8'])).not.toThrow();
    expect(() =>
      assertCoverageProviderInstalled(resolveCoverageProvider('jest', 'auto', []), []),
    ).not.toThrow();
  });

  it('chooses default include globs', () => {
    expect(defaultCoverageInclude(['src', 'package.json'])[0]).toMatch(/^src\//);
    expect(defaultCoverageInclude(['package.json'])[0]).toMatch(/^\*\*\//);
  });

  it('always requests json-summary', () => {
    expect(effectiveReporters(config)).toEqual(['text', 'lcov', 'json-summary']);
    expect(effectiveReporters(config, ['html'])).toEqual(['html', 'json-summary']);
  });

  it('builds Vitest flags', () => {
    const args = coverageArgs({ runner: 'vitest', config, provider: 'v8', include: ['src/**'] });
    expect(args).toEqual(
      expect.arrayContaining([
        '--coverage.enabled=true',
        '--coverage.provider=v8',
        '--coverage.reportsDirectory=cov',
        '--coverage.reporter=lcov',
        '--coverage.reporter=json-summary',
        '--coverage.include=src/**',
        '--coverage.exclude=**/node_modules/**',
      ]),
    );
  });

  it('builds Jest flags', () => {
    const args = coverageArgs({
      runner: 'jest',
      config,
      provider: 'istanbul',
      include: ['src/**'],
    });
    expect(args).toEqual(
      expect.arrayContaining([
        '--coverage',
        '--coverageProvider=babel',
        '--coverageDirectory=cov',
        '--coverageReporters=json-summary',
        '--collectCoverageFrom=src/**',
        '--collectCoverageFrom=!**/node_modules/**',
      ]),
    );
  });
});

describe('history', () => {
  const run = (lines: number, ok = true): TestRunResult => ({
    runner: 'vitest',
    startedAt: new Date(Date.UTC(2025, 0, 1, 0, 0, lines)).toISOString(),
    durationMs: 100,
    success: ok,
    exitCode: ok ? 0 : 1,
    stats: { files: 1, filesFailed: 0, tests: 3, passed: 2, failed: 1, skipped: 0, todo: 1 },
    files: [],
    kuwasafeVersion: '0.0.0',
    nodeVersion: 'v22',
    platform: 'test',
    coverage: parseCoverageSummary(
      JSON.stringify({
        total: {
          lines: { total: 100, covered: lines },
          statements: { total: 100, covered: lines },
          functions: { total: 100, covered: lines },
          branches: { total: 100, covered: lines },
        },
      }),
      root,
    ),
  });

  it('builds entries, appends, trims and survives corrupt files', async () => {
    const fs = createMemoryFs({}, root);
    for (let i = 1; i <= 5; i += 1) await appendHistory(root, entryFromRun(run(i * 10)), 3, fs);
    const history = await readHistory(root, fs);
    expect(history).toHaveLength(3);
    expect(history[2]?.coverage?.lines).toBe(50);
    expect(history[0]?.tests).toEqual({ total: 3, passed: 2, failed: 1, skipped: 1 });

    const corrupt = createMemoryFs({ '.kuwasafe/history.json': '{not json' }, root);
    expect(await readHistory(root, corrupt)).toEqual([]);
    const wrongShape = createMemoryFs(
      { '.kuwasafe/history.json': JSON.stringify({ entries: [{ nope: true }] }) },
      root,
    );
    expect(await readHistory(root, wrongShape)).toEqual([]);
  });

  it('remembers which tests failed (capped) and validates them when reading', async () => {
    const failing: TestRunResult = {
      ...run(50, false),
      files: [
        {
          path: 'src/a.test.ts',
          status: 'failed',
          durationMs: 1,
          tests: Array.from({ length: 40 }, (_, i) => ({
            name: `t${i}`,
            fullName: `suite t${i}`,
            status: i % 2 === 0 ? ('failed' as const) : ('passed' as const),
            durationMs: 1,
            failureMessages: [],
          })),
        },
      ],
    };
    const entry = entryFromRun(failing);
    expect(entry.failedTests).toHaveLength(20);
    expect(entry.ranFiles).toEqual(['src/a.test.ts']);
    expect(entry.failedTests?.[0]).toBe('src/a.test.ts › suite t0');
    expect(entryFromRun(run(50)).failedTests).toBeUndefined();

    const fs = createMemoryFs({}, root);
    await appendHistory(root, entry, 10, fs);
    expect((await readHistory(root, fs))[0]?.failedTests).toEqual(entry.failedTests);

    const bad = createMemoryFs(
      {
        '.kuwasafe/history.json': JSON.stringify({
          entries: [{ ...entry, failedTests: [1, 2] }],
        }),
      },
      root,
    );
    expect(await readHistory(root, bad)).toEqual([]);
  });

  it('computes the trend between the last two runs with coverage', () => {
    const entries: HistoryEntry[] = [10, 40, 55].map((n) => entryFromRun(run(n)));
    const trend = computeTrend(entries);
    expect(trend?.direction).toBe('up');
    expect(trend?.delta.lines).toBe(15);
    expect(trend?.series).toEqual([10, 40, 55]);
    expect(computeTrend(entries.slice(0, 1))).toBeUndefined();
    expect(computeTrend([entryFromRun(run(50)), entryFromRun(run(40))])?.direction).toBe('down');
    expect(computeTrend([entryFromRun(run(50)), entryFromRun(run(50))])?.direction).toBe('flat');
  });
});
