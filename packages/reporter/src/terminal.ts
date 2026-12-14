import {
  colors as c,
  formatDuration,
  formatTable,
  type CoverageMetric,
  type CoverageSummary,
  type TestFileResult,
} from '@kuwasafe/core';
import {
  describeFailure,
  METRIC_NAMES,
  type FlakyReport,
  type FlakyTest,
} from '@kuwasafe/coverage';
import { formatPercent, signed, sparkline, type KuwasafeReport } from './types.js';

export interface TerminalOptions {
  /** Maximum number of failing tests to detail. Default 10. */
  maxFailures?: number;
  /** Lines of each failure message to print. Default 8. */
  messageLines?: number;
  /** Number of slowest tests to list. Default 3 (0 disables). */
  slowest?: number;
  /** Number of least-covered files to list. Default 5. */
  coverageFiles?: number;
  /** Maximum number of flaky tests to list. Default 10. */
  maxFlaky?: number;
}

function colorForPct(pct: number): (text: string) => string {
  if (pct >= 80) return c.green;
  if (pct >= 50) return c.yellow;
  return c.red;
}

function coverageCell(metric: CoverageMetric): string {
  return colorForPct(metric.pct)(formatPercent(metric.pct));
}

function indent(text: string, spaces: number): string {
  const pad = ' '.repeat(spaces);
  return text
    .split('\n')
    .map((line) => (line.length > 0 ? pad + line : line))
    .join('\n');
}

function countLine(parts: Array<[number, string, (text: string) => string]>): string {
  const shown = parts
    .filter(([count]) => count > 0)
    .map(([count, label, color]) => color(`${count} ${label}`));
  return shown.length > 0 ? shown.join(c.dim(', ')) : c.dim('none');
}

/** Human-readable summary for the terminal. Colours follow picocolors' NO_COLOR/TTY detection. */
export function renderTerminalReport(
  report: KuwasafeReport,
  options: TerminalOptions = {},
): string {
  const { run } = report;
  const maxFailures = options.maxFailures ?? 10;
  const messageLines = options.messageLines ?? 8;
  const lines: string[] = [];

  const title = [
    `${c.bold('kuwasafe')} ${c.dim(`v${run.kuwasafeVersion}`)}`,
    `${run.runner}${run.runnerVersion ? ` ${run.runnerVersion}` : ''}`,
  ];
  if (run.framework) {
    const detected = run.framework.primary
      ? run.framework.primary
      : run.framework.detected.join(', ') || 'unknown';
    title.push(`${detected} (${run.framework.language})`);
  }
  title.push(`node ${run.nodeVersion.replace(/^v/, '')}`);
  lines.push(title.join(c.dim(' · ')), '');

  const { stats } = run;
  const failedFiles = run.files.filter((f) => f.status === 'failed').length;
  const skippedFiles = run.files.filter((f) => f.status === 'skipped').length;
  const passedFiles = stats.files - failedFiles - skippedFiles;
  lines.push(
    `${c.bold(' Files')}  ${countLine([
      [failedFiles, 'failed', c.red],
      [passedFiles, 'passed', c.green],
      [skippedFiles, 'skipped', c.yellow],
    ])} ${c.dim(`(${stats.files})`)}`,
    `${c.bold(' Tests')}  ${countLine([
      [stats.failed, 'failed', c.red],
      [stats.passed, 'passed', c.green],
      [stats.skipped, 'skipped', c.yellow],
      [stats.todo, 'todo', c.cyan],
    ])} ${c.dim(`(${stats.tests})`)}`,
    `${c.bold(' Time')}   ${formatDuration(run.durationMs)}`,
  );

  const failing = run.files.flatMap((file) => failuresOf(file));
  if (failing.length > 0) {
    lines.push('', c.red(c.bold(`Failures (${failing.length})`)));
    for (const failure of failing.slice(0, maxFailures)) {
      lines.push(`${c.red('✖')} ${c.bold(failure.title)}`, c.dim(`  ${failure.file}`));
      if (failure.message)
        lines.push(indent(failure.message.split('\n').slice(0, messageLines).join('\n'), 4));
    }
    if (failing.length > maxFailures)
      lines.push(
        c.dim(`  … and ${failing.length - maxFailures} more (see the JSON or HTML report)`),
      );
  }

  const flaky = report.flaky ?? flakyFromRun(run.files);
  if (flaky.tests.length > 0) lines.push('', ...renderFlakyLines(flaky, options.maxFlaky ?? 10));

  const slowestCount = options.slowest ?? 3;
  if (slowestCount > 0) {
    const slow = run.files
      .flatMap((file) =>
        file.tests
          .filter((t) => t.status === 'passed' || t.status === 'failed')
          .map((t) => ({ file: file.path, name: t.fullName, ms: t.durationMs })),
      )
      .filter((t) => t.ms >= 100)
      .sort((a, b) => b.ms - a.ms)
      .slice(0, slowestCount);
    if (slow.length > 0) {
      lines.push('', c.bold('Slowest tests'));
      for (const test of slow)
        lines.push(
          `  ${formatDuration(test.ms).padStart(7)}  ${test.name} ${c.dim(`(${test.file})`)}`,
        );
    }
  }

  if (run.coverage)
    lines.push(
      '',
      ...renderCoverageLines(
        { coverage: run.coverage, thresholds: report.thresholds, trend: report.trend },
        options,
      ),
    );

  if (report.security) {
    const sec = report.security;
    lines.push(
      '',
      c.bold('Security'),
      `  ${sec.findings.length} finding(s) · critical ${sec.counts['critical'] ?? 0} · high ${sec.counts['high'] ?? 0} · ${sec.filesScanned} files`,
    );
  }

  const flakyRun = run.stats.flaky ?? 0;
  lines.push(
    '',
    run.success
      ? flakyRun > 0
        ? c.yellow(
            c.bold(
              `✔ All tests passed, but ${flakyRun} ${flakyRun === 1 ? 'was' : 'were'} flaky (passed only on a re-run)`,
            ),
          )
        : c.green(c.bold('✔ All tests passed'))
      : c.red(c.bold('✖ Test run failed')),
  );
  return lines.join('\n');
}

/** Tests that passed only after a re-run, taken straight from a run's results. */
function flakyFromRun(files: readonly TestFileResult[]): FlakyReport {
  const tests: FlakyTest[] = files.flatMap((file) =>
    file.tests
      .filter((test) => test.flaky)
      .map((test) => ({
        key: `${file.path} › ${test.fullName}`,
        file: file.path,
        name: test.fullName,
        verdict: 'confirmed' as const,
        observations: 1,
        failures: 1,
        flips: 1,
        lastFailure: '',
        evidence: 'failed, then passed when re-run without any change to the code',
      })),
  );
  return { window: 1, runsAnalyzed: 1, tests };
}

/** The flaky tests as lines of text: confirmed ones first, each with the reason it is flagged. */
export function renderFlakyLines(flaky: FlakyReport, max = 10): string[] {
  const confirmed = flaky.tests.filter((test) => test.verdict === 'confirmed').length;
  const suspected = flaky.tests.length - confirmed;
  const counts = [
    confirmed > 0 ? `${confirmed} confirmed` : '',
    suspected > 0 ? `${suspected} suspected` : '',
  ]
    .filter(Boolean)
    .join(', ');
  const lines = [c.yellow(c.bold(`Flaky tests (${counts})`))];
  for (const test of flaky.tests.slice(0, max)) {
    const mark = test.verdict === 'confirmed' ? c.yellow('⚠') : c.dim('?');
    lines.push(`${mark} ${c.bold(test.name)}${test.file ? c.dim(`  ${test.file}`) : ''}`);
    lines.push(c.dim(`    ${test.verdict}: ${test.evidence}`));
  }
  if (flaky.tests.length > max)
    lines.push(c.dim(`  … and ${flaky.tests.length - max} more (see the JSON or HTML report)`));
  return lines;
}

interface Failure {
  file: string;
  title: string;
  message: string;
}

function failuresOf(file: TestFileResult): Failure[] {
  const results: Failure[] = file.tests
    .filter((test) => test.status === 'failed')
    .map((test) => ({
      file: file.path,
      title: test.fullName,
      message: test.failureMessages.join('\n').trim(),
    }));
  if (file.status === 'failed' && file.errorMessage && results.length === 0) {
    results.push({
      file: file.path,
      title: `${file.path} (failed to run)`,
      message: file.errorMessage,
    });
  }
  return results;
}

export interface CoverageTextInput {
  coverage: CoverageSummary;
  thresholds?: KuwasafeReport['thresholds'];
  trend?: KuwasafeReport['trend'];
}

/** The coverage table, least-covered files, threshold verdict and trend as lines of text. */
export function renderCoverageLines(
  input: CoverageTextInput,
  options: TerminalOptions = {},
): string[] {
  const { coverage } = input;
  const report = input;
  const lines: string[] = [c.bold('Coverage')];
  lines.push(
    formatTable(
      ['Metric', 'Covered', 'Total', 'Percent'],
      METRIC_NAMES.map((name) => [
        name,
        String(coverage.totals[name].covered),
        String(coverage.totals[name].total),
        coverageCell(coverage.totals[name]),
      ]),
    ),
  );
  const count = options.coverageFiles ?? 5;
  const lowest = coverage.files
    .filter((file) => file.totals.lines.total > 0 && file.totals.lines.pct < 100)
    .sort((a, b) => a.totals.lines.pct - b.totals.lines.pct)
    .slice(0, count);
  if (count > 0 && lowest.length > 0) {
    lines.push('', c.dim('Least covered files (lines):'));
    for (const file of lowest)
      lines.push(`  ${coverageCell(file.totals.lines).padEnd(18)} ${file.path}`);
  }
  if (report.thresholds?.checked) {
    if (report.thresholds.passed) lines.push('', c.green('✔ Coverage thresholds met'));
    else {
      lines.push('', c.red(c.bold('✖ Coverage thresholds not met')));
      for (const failure of report.thresholds.failures.slice(0, 15))
        lines.push(`  ${c.red(describeFailure(failure))}`);
      if (report.thresholds.failures.length > 15)
        lines.push(c.dim(`  … and ${report.thresholds.failures.length - 15} more`));
    }
  }
  if (report.trend) {
    const arrow =
      report.trend.direction === 'up'
        ? c.green('▲')
        : report.trend.direction === 'down'
          ? c.red('▼')
          : c.dim('■');
    lines.push(
      '',
      `${c.bold('Trend')} ${arrow} lines ${signed(report.trend.delta.lines)} pts  ${c.dim(sparkline(report.trend.series))}`,
    );
  }
  return lines;
}
