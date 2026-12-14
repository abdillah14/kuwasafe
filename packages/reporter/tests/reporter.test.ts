import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createMemoryFs, SecurityError, UsageError, type TestRunResult } from '@kuwasafe/core';
import {
  computeTrend,
  entryFromRun,
  evaluateThresholds,
  parseCoverageSummary,
} from '@kuwasafe/coverage';
import {
  escapeHtml,
  escapeXml,
  formatPercent,
  loadLastReport,
  renderHtml,
  renderJUnit,
  renderJson,
  renderTerminalReport,
  saveLastReport,
  signed,
  sparkline,
  writeReports,
  type KuwasafeReport,
} from '../src/index.js';

const root = path.resolve('/project');

function makeRun(overrides: Partial<TestRunResult> = {}): TestRunResult {
  const m = (covered: number, total: number) => ({ total, covered });
  const coverage = parseCoverageSummary(
    JSON.stringify({
      total: { lines: m(8, 10), statements: m(8, 10), functions: m(3, 4), branches: m(1, 2) },
      [path.join(root, 'src', 'a.ts')]: {
        lines: m(10, 10),
        statements: m(10, 10),
        functions: m(2, 2),
        branches: m(1, 1),
      },
      [path.join(root, 'src', '<b>.ts')]: {
        lines: m(2, 10),
        statements: m(2, 10),
        functions: m(1, 2),
        branches: m(0, 1),
      },
    }),
    root,
  );
  return {
    runner: 'vitest',
    runnerVersion: '5.1.2',
    startedAt: '2025-01-01T00:00:00.000Z',
    durationMs: 1234,
    success: false,
    exitCode: 1,
    stats: { files: 3, filesFailed: 2, tests: 5, passed: 2, failed: 1, skipped: 1, todo: 1 },
    files: [
      {
        path: 'src/a.test.ts',
        status: 'failed',
        durationMs: 300,
        tests: [
          {
            name: 'works',
            fullName: 'math works',
            status: 'passed',
            durationMs: 5,
            failureMessages: [],
          },
          {
            name: 'breaks',
            fullName: 'math breaks <script>',
            status: 'failed',
            durationMs: 250,
            failureMessages: ['AssertionError: expected 1 to be 2\n    at a.test.ts:3:1'],
          },
          {
            name: 'later',
            fullName: 'math later',
            status: 'todo',
            durationMs: 0,
            failureMessages: [],
          },
          {
            name: 'skip',
            fullName: 'math skip',
            status: 'skipped',
            durationMs: 0,
            failureMessages: [],
          },
        ],
      },
      {
        path: 'src/broken.test.ts',
        status: 'failed',
        durationMs: 0,
        tests: [],
        errorMessage: 'SyntaxError: bad & "quoted" \u0001 token',
      },
      {
        path: 'src/ok.test.ts',
        status: 'passed',
        durationMs: 10,
        tests: [
          { name: 'ok', fullName: 'ok', status: 'passed', durationMs: 1, failureMessages: [] },
        ],
      },
    ],
    framework: { primary: 'react', detected: ['react', 'node'], language: 'typescript' },
    coverage,
    kuwasafeVersion: '1.2.3',
    nodeVersion: 'v22.12.0',
    platform: 'win32-x64',
    command: 'vitest run',
    ...overrides,
  };
}

function makeReport(overrides: Partial<KuwasafeReport> = {}): KuwasafeReport {
  const run = makeRun();
  const history = [entryFromRun(makeRun({ coverage: undefined })), entryFromRun(run)];
  return {
    schemaVersion: 1,
    generatedAt: '2025-01-01T00:00:01.000Z',
    projectName: 'demo',
    run,
    thresholds: evaluateThresholds(run.coverage!, { lines: 90 }),
    ...overrides,
    history,
  };
}

describe('helpers', () => {
  it('formats numbers and charts', () => {
    expect(formatPercent(80)).toBe('80%');
    expect(formatPercent(66.667)).toBe('66.67%');
    expect(formatPercent(12.5)).toBe('12.5%');
    expect(signed(1.5)).toBe('+1.5');
    expect(signed(-2)).toBe('-2');
    expect(sparkline([])).toBe('');
    expect(sparkline([5, 5, 5])).toHaveLength(3);
    const chart = sparkline([0, 50, 100]);
    expect(chart[0]).toBe('▁');
    expect(chart[2]).toBe('█');
  });

  it('escapes HTML and XML', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;',
    );
    expect(escapeXml('a<b>&"\'\u0001\u0008c')).toBe('a&lt;b&gt;&amp;&quot;&apos;c');
  });
});

describe('renderTerminalReport', () => {
  it('summarises results, failures, coverage and thresholds', () => {
    const report = makeReport({
      trend: computeTrend([
        entryFromRun(
          makeRun({
            coverage: {
              ...makeRun().coverage!,
              totals: { ...makeRun().coverage!.totals, lines: { total: 10, covered: 5, pct: 50 } },
            },
          }),
        ),
        entryFromRun(makeRun()),
      ]),
    });
    const text = renderTerminalReport(report).replace(/\u001B\[[0-9;]*m/g, '');
    expect(text).toContain('kuwasafe v1.2.3');
    expect(text).toContain('vitest 5.1.2');
    expect(text).toContain('react (typescript)');
    expect(text).toMatch(/Tests\s+1 failed, 2 passed, 1 skipped, 1 todo \(5\)/);
    expect(text).toContain('Failures (2)');
    expect(text).toContain('math breaks <script>');
    expect(text).toContain('AssertionError: expected 1 to be 2');
    expect(text).toContain('src/broken.test.ts (failed to run)');
    expect(text).toContain('Slowest tests');
    expect(text).toContain('lines');
    expect(text).toContain('Least covered files');
    expect(text).toContain('src/<b>.ts');
    expect(text).toContain('Coverage thresholds not met');
    expect(text).toContain('lines 80% < 90% (global)');
    expect(text).toContain('Trend');
    expect(text).toContain('Test run failed');
  });

  it('limits failure output and handles the success case', () => {
    const text = renderTerminalReport(makeReport(), { maxFailures: 1, slowest: 0 }).replace(
      /\u001B\[[0-9;]*m/g,
      '',
    );
    expect(text).toContain('… and 1 more');
    expect(text).not.toContain('Slowest tests');
    const ok = makeRun({
      success: true,
      files: [],
      stats: { files: 0, filesFailed: 0, tests: 0, passed: 0, failed: 0, skipped: 0, todo: 0 },
      coverage: undefined,
      framework: undefined,
    });
    const passed = renderTerminalReport({ schemaVersion: 1, generatedAt: '', run: ok }).replace(
      /\u001B\[[0-9;]*m/g,
      '',
    );
    expect(passed).toContain('All tests passed');
    expect(passed).not.toContain('Coverage');
  });
});

describe('renderJUnit', () => {
  it('produces escaped, well-formed XML with failures, errors and skips', () => {
    const xml = renderJUnit(makeReport());
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(xml).toContain('<testsuites name="demo" tests="6" failures="2"');
    expect(xml).toContain(
      '<testsuite name="src/a.test.ts" tests="4" failures="1" errors="0" skipped="2"',
    );
    expect(xml).toContain('name="math breaks &lt;script&gt;"');
    expect(xml).toContain('<failure message="AssertionError: expected 1 to be 2">');
    expect(xml).toContain('<skipped message="todo"/>');
    expect(xml).toContain('<error message="SyntaxError: bad &amp; &quot;quoted&quot;  token">');
    expect(xml).not.toMatch(/\u0001/);
    // Every opened tag is closed.
    const opens = (xml.match(/<testcase\b/g) ?? []).length;
    const closes = (xml.match(/<\/testcase>|<testcase[^>]*\/>/g) ?? []).length;
    expect(closes).toBe(opens);
  });
});

describe('renderHtml', () => {
  it('renders a self-contained report and escapes all user-controlled text', () => {
    const html = renderHtml(makeReport());
    expect(html).toContain('<!doctype html>');
    expect(html).toContain('meta name="viewport"');
    expect(html).toContain('@media (max-width:640px)');
    expect(html).toContain('Content-Security-Policy');
    expect(html).toContain('The test run failed');
    expect(html).toContain('math breaks &lt;script&gt;');
    expect(html).not.toContain('math breaks <script>');
    expect(html).toContain('src/&lt;b&gt;.ts');
    expect(html).toContain('Coverage thresholds not met');
    expect(html).toContain('data-file="src/broken.test.ts"');
    expect(html).not.toMatch(/https?:\/\/(?!www\.w3\.org)/);
    // Failed files are listed first and expanded.
    expect(html.indexOf('data-file="src/a.test.ts"')).toBeLessThan(
      html.indexOf('data-file="src/ok.test.ts"'),
    );
  });

  it('includes the trend chart only with enough data', () => {
    const run = makeRun();
    const report = makeReport({
      trend: {
        delta: { lines: 2, statements: 2, functions: 0, branches: 0 },
        series: [70, 78],
        direction: 'up',
      },
    });
    expect(renderHtml(report)).toContain('aria-label="Line coverage trend"');
    expect(renderHtml({ ...report, trend: { ...report.trend!, series: [78] } })).not.toContain(
      'aria-label="Line coverage trend"',
    );
    expect(
      renderHtml({
        schemaVersion: 1,
        generatedAt: '',
        run: { ...run, coverage: undefined, success: true },
      }),
    ).toContain('All tests passed');
  });
});

describe('renderHtml: dashboard', () => {
  const passingRun = (overrides: Partial<TestRunResult> = {}): TestRunResult =>
    makeRun({
      success: true,
      exitCode: 0,
      coverage: undefined,
      stats: { files: 1, filesFailed: 0, tests: 2, passed: 2, failed: 0, skipped: 0, todo: 0 },
      files: [
        {
          path: 'src/ok.test.ts',
          status: 'passed',
          durationMs: 10,
          tests: [
            { name: 'a', fullName: 'a', status: 'passed', durationMs: 4, failureMessages: [] },
            { name: 'b', fullName: 'b', status: 'passed', durationMs: 6, failureMessages: [] },
          ],
        },
      ],
      ...overrides,
    });

  it('has an overview, failures, coverage, test explorer and history section with navigation', () => {
    const html = renderHtml(makeReport());
    for (const id of ['overview', 'failures', 'coverage', 'tests', 'history']) {
      expect(html).toContain(`<section id="${id}">`);
      expect(html).toContain(`href="#${id}"`);
    }
    expect(html).toContain('class="badge">2</span>'); // one failed test + one file that could not run
    expect(html).toContain('aria-label="Test results"');
    expect(html).toContain('aria-label="Test results per run"');
    expect(html).toContain('id="covtable"');
    expect(html).toContain('Slowest tests');
    expect(html).toContain('<section id="security">');
    expect(html).toContain('href="#security"');
  });

  it('merges the last security scan into the test dashboard', () => {
    const html = renderHtml({
      ...makeReport(),
      security: {
        startedAt: '2026-12-14T00:00:00.000Z',
        filesScanned: 4,
        counts: { critical: 0, high: 1, medium: 0, low: 0, info: 0 },
        findings: [
          {
            id: 'SEC-1',
            ruleId: 'sast.eval',
            title: 'eval',
            severity: 'high',
            kind: 'potential',
            file: 'src/a.ts',
            line: 3,
          },
        ],
        scanners: [{ id: 'sast', status: 'completed', findingCount: 1 }],
        htmlPath: '.kuwasafe/security/index.html',
      },
    });
    expect(html).toContain('sast.eval');
    expect(html).toContain('src/a.ts:3');
    expect(html).toContain('.kuwasafe/security/index.html');
  });

  it('shows each failed test with its message, and files that could not run', () => {
    const html = renderHtml(makeReport());
    expect(html).toContain('class="fail-card"');
    expect(html).toContain('AssertionError: expected 1 to be 2');
    expect(html).toContain('Test file could not run');
    expect(html).toContain('SyntaxError: bad &amp; &quot;quoted&quot;  token');
  });

  it('celebrates a clean run', () => {
    const run = passingRun();
    const html = renderHtml({ schemaVersion: 1, generatedAt: '', run });
    expect(html).toContain('No failing tests in this run');
    expect(html).toContain('All tests passed');
    expect(html).not.toContain('class="badge"');
    expect(html).toContain('No coverage data in this run');
  });

  it('explains how history appears when there is only one run', () => {
    const html = renderHtml({ schemaVersion: 1, generatedAt: '', run: passingRun() });
    expect(html).toContain('history builds up');
    expect(html).not.toContain('aria-label="Duration per run"');
  });

  it('charts execution history and flags new, fixed and recurring failures', () => {
    const base = passingRun();
    const failing = (name: string) =>
      ({
        ...entryFromRun(base),
        success: false,
        tests: { total: 2, passed: 1, failed: 1, skipped: 0 },
        failedTests: [name],
      }) satisfies ReturnType<typeof entryFromRun>;
    const history = [
      { ...entryFromRun(base), timestamp: '2025-01-01T00:00:00.000Z' },
      { ...failing('src/x.test.ts › old'), timestamp: '2025-01-02T00:00:00.000Z' },
      { ...failing('src/x.test.ts › flaky'), timestamp: '2025-01-03T00:00:00.000Z' },
      { ...failing('src/x.test.ts › flaky'), timestamp: '2025-01-04T00:00:00.000Z' },
      { ...entryFromRun(base), timestamp: base.startedAt },
    ];
    const html = renderHtml({ schemaVersion: 1, generatedAt: '', run: base, history });
    expect(html).toContain('5 recorded runs');
    expect(html).toContain('aria-label="Duration per run"');
    expect(html).toContain('Recurring failures');
    expect(html).toContain('failed in 2 runs');
    expect(html).toContain('Fixed since the previous run');
    expect(html).toContain('Since the previous run');
    // a table of recent runs, newest first
    const table = html.slice(html.indexOf('Recent runs'));
    expect(table.indexOf('2025-01-04 00:00')).toBeLessThan(table.indexOf('2025-01-02 00:00'));
  });

  it('appends the current run when the supplied history does not contain it yet', () => {
    const base = passingRun();
    const html = renderHtml({
      schemaVersion: 1,
      generatedAt: '',
      run: base,
      history: [{ ...entryFromRun(base), timestamp: '2024-12-31T00:00:00.000Z' }],
    });
    expect(html).toContain('2 recorded runs');
  });

  it('draws coverage over time only for runs that have coverage', () => {
    const run = makeRun();
    const withCoverage = (lines: number, timestamp: string) => ({
      ...entryFromRun(run),
      timestamp,
      coverage: { lines, statements: lines, functions: lines, branches: lines - 10 },
    });
    const history = [
      withCoverage(60, '2025-01-01T00:00:00.000Z'),
      withCoverage(70, '2025-01-02T00:00:00.000Z'),
      { ...entryFromRun(run), timestamp: run.startedAt },
    ];
    expect(renderHtml({ schemaVersion: 1, generatedAt: '', run, history })).toContain(
      'aria-label="Coverage over time"',
    );
    expect(
      renderHtml({ schemaVersion: 1, generatedAt: '', run: passingRun(), history: [] }),
    ).not.toContain('aria-label="Coverage over time"');
  });

  it('escapes every piece of user-controlled text and loads nothing external', () => {
    const evil = '<img src=x onerror=alert(1)>';
    const run = makeRun({
      files: [
        {
          path: `src/${evil}.test.ts`,
          status: 'failed',
          durationMs: 5,
          tests: [
            {
              name: evil,
              fullName: `suite ${evil}`,
              status: 'failed',
              durationMs: 5,
              failureMessages: [`\u001b[31mboom ${evil}\u001b[0m`],
            },
          ],
        },
      ],
    });
    const html = renderHtml({
      schemaVersion: 1,
      generatedAt: '',
      projectName: evil,
      run,
      history: [
        { ...entryFromRun(run), timestamp: '2025-01-01T00:00:00.000Z', failedTests: [evil] },
        { ...entryFromRun(run), failedTests: [evil, `x ${evil}`] },
      ],
    });
    expect(html).not.toContain(evil);
    expect(html).not.toMatch(/<img /);
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).not.toContain('\u001b');
    expect(html).not.toMatch(/https?:\/\/(?!www\.w3\.org)/);
    expect(html.match(/<script/g)).toHaveLength(1);
    expect(html).toContain("default-src 'none'");
  });

  it('never prints NaN or Infinity for degenerate numbers', () => {
    const run = makeRun({
      stats: { files: 0, filesFailed: 0, tests: 0, passed: 0, failed: 0, skipped: 0, todo: 0 },
      files: [],
      coverage: undefined,
      success: true,
    });
    const html = renderHtml({ schemaVersion: 1, generatedAt: '', run });
    expect(html).not.toMatch(/NaN|Infinity/);
    expect(html).toContain('class="donut-n"');
  });

  it('keeps older history entries (without failed test names) readable', () => {
    const run = passingRun();
    const { failedTests: _ignored, ...legacy } = entryFromRun(makeRun());
    const html = renderHtml({
      schemaVersion: 1,
      generatedAt: '',
      run,
      history: [{ ...legacy, timestamp: '2025-01-01T00:00:00.000Z' }, entryFromRun(run)],
    });
    expect(html).toContain('2 recorded runs');
    expect(html).not.toContain('Recurring failures');
  });
});

describe('flaky tests', () => {
  const strip = (text: string): string => text.replace(/\u001B\[[0-9;]*m/g, '');
  const flakyRun = (): TestRunResult =>
    makeRun({
      success: true,
      exitCode: 0,
      coverage: undefined,
      stats: {
        files: 1,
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
          path: 'src/net.test.ts',
          status: 'passed',
          durationMs: 10,
          tests: [
            { name: 'a', fullName: 'a', status: 'passed', durationMs: 4, failureMessages: [] },
            {
              name: 'b',
              fullName: 'net <b>',
              status: 'passed',
              durationMs: 6,
              failureMessages: ['Error: socket hang up'],
              flaky: { attempts: 2 },
            },
          ],
        },
      ],
    });

  it('lists flaky tests in the terminal report and says so in the final line', () => {
    const text = strip(
      renderTerminalReport({ schemaVersion: 1, generatedAt: '', run: flakyRun() }),
    );
    expect(text).toContain('Flaky tests (1 confirmed)');
    expect(text).toContain('net <b>');
    expect(text).toContain('passed when re-run');
    expect(text).toContain('All tests passed, but 1 was flaky');
  });

  it('prefers the analysed flaky report, listing confirmed and suspected tests', () => {
    const report: KuwasafeReport = {
      schemaVersion: 1,
      generatedAt: '',
      run: flakyRun(),
      flaky: {
        window: 30,
        runsAnalyzed: 12,
        tests: [
          {
            key: 'src/net.test.ts › net <b>',
            file: 'src/net.test.ts',
            name: 'net <b>',
            verdict: 'confirmed',
            observations: 3,
            failures: 1,
            flips: 2,
            lastFailure: '2025-01-01T00:05:00.000Z',
            evidence: 'failed, then passed when re-run without any change to the code',
          },
          {
            key: 'src/db.test.ts › db',
            file: 'src/db.test.ts',
            name: 'db',
            verdict: 'suspected',
            observations: 6,
            failures: 3,
            flips: 5,
            lastFailure: '2025-01-01T00:09:00.000Z',
            evidence: 'failed in 3 of the last 6 runs',
          },
        ],
      },
    };
    const text = strip(renderTerminalReport(report));
    expect(text).toContain('Flaky tests (1 confirmed, 1 suspected)');
    expect(text).toContain('suspected: failed in 3 of the last 6 runs');
    const limited = strip(renderTerminalReport(report, { maxFlaky: 1 }));
    expect(limited).toContain('… and 1 more');

    const html = renderHtml(report);
    expect(html).toContain('<section id="flaky">');
    expect(html).toContain('href="#flaky"');
    expect(html).toContain('class="badge warn">2</span>');
    expect(html).toContain('net &lt;b&gt;');
    expect(html).not.toContain('net <b>');
    expect(html).toContain('chip bad">confirmed');
    expect(html).toContain('chip warn">suspected');
    expect(html).toContain('chip warn" title="failed, then passed when re-run (attempt 2)">flaky');
  });

  it('says there are no flaky tests when there are none', () => {
    const html = renderHtml(makeReport());
    expect(html).toContain('<section id="flaky">');
    expect(html).toContain('No flaky tests found');
    expect(html).not.toContain('class="badge warn"');
    const text = strip(renderTerminalReport(makeReport()));
    expect(text).not.toContain('Flaky tests');
  });

  it('marks a flaky test as a flakyFailure in JUnit and keeps it a pass', () => {
    const xml = renderJUnit({ schemaVersion: 1, generatedAt: '', run: flakyRun() });
    expect(xml).toContain('failures="0"');
    expect(xml).toContain('<flakyFailure message="Error: socket hang up">');
    expect(xml).toContain('name="net &lt;b&gt;"');
    const opens = (xml.match(/<testcase\b/g) ?? []).length;
    const closes = (xml.match(/<\/testcase>|<testcase[^>]*\/>/g) ?? []).length;
    expect(closes).toBe(opens);
  });
});

describe('writeReports and last-run storage', () => {
  it('writes only the requested file formats inside the project', async () => {
    const fs = createMemoryFs({}, root);
    const results = await writeReports({
      rootDir: root,
      outputDirectory: 'kuwasafe-report',
      formats: ['terminal', 'html', 'json', 'junit', 'json'],
      report: makeReport(),
      fs,
    });
    expect(results.map((r) => r.relPath).sort()).toEqual([
      'kuwasafe-report/index.html',
      'kuwasafe-report/junit.xml',
      'kuwasafe-report/report.json',
    ]);
    expect(results.every((r) => r.status === 'created')).toBe(true);
    const again = await writeReports({
      rootDir: root,
      outputDirectory: 'kuwasafe-report',
      formats: ['json'],
      report: makeReport(),
      fs,
    });
    expect(again[0]?.status).toBe('overwritten');
    expect(
      JSON.parse(await fs.readFile(path.join(root, 'kuwasafe-report', 'report.json'))).run.runner,
    ).toBe('vitest');
  });

  it('supports dry runs and rejects directories outside the project', async () => {
    const fs = createMemoryFs({}, root);
    const dry = await writeReports({
      rootDir: root,
      outputDirectory: 'out',
      formats: ['json'],
      report: makeReport(),
      fs,
      dryRun: true,
    });
    expect(dry[0]?.status).toBe('would-create');
    expect(await fs.exists(path.join(root, 'out'))).toBe(false);
    await expect(
      writeReports({
        rootDir: root,
        outputDirectory: '../escape',
        formats: ['json'],
        report: makeReport(),
        fs,
      }),
    ).rejects.toBeInstanceOf(SecurityError);
  });

  it('round-trips the last report and validates it', async () => {
    const fs = createMemoryFs({}, root);
    await expect(loadLastReport(root, fs)).rejects.toBeInstanceOf(UsageError);
    await saveLastReport(root, makeReport(), fs);
    expect((await loadLastReport(root, fs)).projectName).toBe('demo');
    expect(renderJson(makeReport()).endsWith('\n')).toBe(true);

    const corrupt = createMemoryFs({ '.kuwasafe/last-run.json': '{oops' }, root);
    await expect(loadLastReport(root, corrupt)).rejects.toThrow(/corrupt/);
    const wrong = createMemoryFs(
      { '.kuwasafe/last-run.json': JSON.stringify({ schemaVersion: 99, run: {} }) },
      root,
    );
    await expect(loadLastReport(root, wrong)).rejects.toThrow(/incompatible/);
  });
});
