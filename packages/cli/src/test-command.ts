import path from 'node:path';
import type { ReportFormat } from '@kuwasafe/config';
import {
  analyzeFlakiness,
  appendHistory,
  assertCoverageProviderInstalled,
  computeTrend,
  defaultCoverageInclude,
  entryFromRun,
  evaluateThresholds,
  readCoverage,
  resolveCoverageProvider,
  type ThresholdResult,
} from '@kuwasafe/coverage';
import {
  ExitCode,
  SafeWriter,
  KUWASAFE_VERSION,
  UsageError,
  colors as c,
  discoverTestFiles,
  type CoverageSummary,
  type TestRunResult,
} from '@kuwasafe/core';
import {
  renderJson,
  renderTerminalReport,
  saveLastReport,
  writeReports,
  REPORT_SCHEMA_VERSION,
  type KuwasafeReport,
} from '@kuwasafe/reporter';
import { runPlaywright, runTests, watchTests, type RunTestsOptions } from '@kuwasafe/runner';
import { makeLogger, type CliContext } from './context.js';
import { rerunFailures } from './rerun.js';
import { codeRevision } from './revision.js';
import { loadSecurityDashboard } from './security-summary.js';
import type { Session } from './session.js';

export interface TestCommandOptions {
  /** Test files or filters (positional). */
  files?: string[];
  /** Run only tests whose name matches. */
  filter?: string;
  watch?: boolean;
  /** `undefined` follows `coverage.enabled` from the configuration. */
  coverage?: boolean;
  changed?: boolean;
  sequential?: boolean;
  retry?: number;
  /**
   * Re-run the test files that had failures up to this many times and treat tests that then pass as flaky
   * (reported, not failed). `undefined` follows `execution.rerunFailed`.
   */
  rerunFailed?: number;
  /** Exit with a test-failure code when flaky tests were found, even though they passed on re-run. */
  failOnFlaky?: boolean;
  timeout?: number;
  bail?: boolean;
  /** Report formats to produce (overrides `reporting.formats`). */
  reporters?: ReportFormat[];
  /** Print the machine-readable report to stdout and nothing else. */
  json?: boolean;
  /** Run the end-to-end suite with Playwright instead (experimental). */
  e2e?: boolean;
  updateSnapshots?: boolean;
  /** Arguments after `--`, forwarded to the runner untouched. */
  passthrough?: string[];
  verbose?: boolean;
}

export interface TestCommandResult {
  exitCode: number;
  report?: KuwasafeReport;
}

/** Builds the full report for a finished run: coverage, thresholds, history and trend. */
export async function buildReport(
  ctx: CliContext,
  session: Session,
  run: TestRunResult,
  coverage?: CoverageSummary,
  extras: { nameFiltered?: boolean } = {},
): Promise<KuwasafeReport> {
  const { config, rootDir } = session;
  const withCoverage: TestRunResult = coverage ? { ...run, coverage } : run;
  const report: KuwasafeReport = {
    schemaVersion: REPORT_SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),
    run: withCoverage,
  };
  const projectName = session.project.packageJson?.name;
  if (projectName) report.projectName = projectName;
  if (coverage) {
    const thresholds: ThresholdResult = evaluateThresholds(coverage, config.coverage.thresholds, {
      perFile: config.coverage.perFile,
    });
    if (thresholds.checked) report.thresholds = thresholds;
  }
  if (config.reporting.history) {
    try {
      const revision = await codeRevision({
        exec: ctx.exec,
        fs: ctx.fs,
        rootDir,
        ignore: ['.kuwasafe', config.reporting.outputDirectory, config.coverage.directory],
        ...(ctx.signal ? { signal: ctx.signal } : {}),
      });
      const history = await appendHistory(
        rootDir,
        entryFromRun(withCoverage, undefined, {
          ...(revision ? { revision } : {}),
          ...(extras.nameFiltered ? { nameFiltered: true } : {}),
        }),
        config.reporting.historyLimit,
        ctx.fs,
      );
      report.history = history;
      const trend = computeTrend(history);
      if (trend) report.trend = trend;
    } catch (error) {
      makeLogger(ctx).warn(`Could not update the run history: ${(error as Error).message}`);
    }
  }
  // Flaky tests come from re-runs in this run and from the recorded history. Without a history the
  // current run is all there is, which still shows tests that passed on a re-run.
  const flaky = analyzeFlakiness(report.history ?? [entryFromRun(withCoverage)]);
  if (flaky.tests.length > 0) report.flaky = flaky;
  const security = await loadSecurityDashboard(ctx.fs, rootDir, config.security.reporting.output);
  if (security) report.security = security;
  return report;
}

/** Prints the terminal summary and writes the file-based reports. */
export async function publishReport(
  ctx: CliContext,
  session: Session,
  report: KuwasafeReport,
  formats: readonly ReportFormat[],
  options: { json?: boolean } = {},
): Promise<void> {
  try {
    await saveLastReport(session.rootDir, report, ctx.fs);
  } catch (error) {
    makeLogger(ctx).warn(`Could not save the last-run report: ${(error as Error).message}`);
  }
  const written = await writeReports({
    rootDir: session.rootDir,
    outputDirectory: session.config.reporting.outputDirectory,
    formats,
    report,
    fs: ctx.fs,
  });
  if (options.json) {
    ctx.out(renderJson(report).trimEnd());
    return;
  }
  if (formats.includes('terminal')) {
    ctx.out();
    ctx.out(renderTerminalReport(report));
  }
  for (const file of written) ctx.err(`${c.dim('report')} ${file.relPath}`);
}

/** `kuwasafe test`: runs the project's tests and reports on them. */
export async function runTestCommand(
  ctx: CliContext,
  session: Session,
  options: TestCommandOptions = {},
): Promise<TestCommandResult> {
  const { config, rootDir } = session;
  const runner = session.runner.runner;
  const logger = makeLogger(ctx, options.verbose ? 'debug' : 'info');

  if (options.e2e) {
    if (!session.existing.playwright) {
      throw new UsageError('@playwright/test is not installed.', {
        hint: 'Install it with: npm install --save-dev @playwright/test',
      });
    }
    ctx.err(
      c.dim(
        'End-to-end support is experimental: kuwasafe forwards to your Playwright installation and reports its exit status.',
      ),
    );
    const result = await runPlaywright({
      rootDir,
      exec: ctx.exec,
      fs: ctx.fs,
      ...(options.files ? { files: options.files } : {}),
      ...(options.filter ? { grep: options.filter } : {}),
      ...(options.passthrough ? { passthrough: options.passthrough } : {}),
      ...(ctx.signal ? { signal: ctx.signal } : {}),
    });
    return { exitCode: result.success ? ExitCode.Success : ExitCode.TestFailure };
  }

  const explicitFiles = options.files ?? [];
  if (explicitFiles.length === 0 && !options.watch) {
    const found = await discoverTestFiles(rootDir, config, ctx.fs);
    if (found.length === 0) {
      throw new UsageError('No test files were found.', {
        hint: 'Create tests next to your code (*.test.ts), run "kuwasafe generate <path>" to scaffold some, or run "kuwasafe init" for an example.',
      });
    }
  }

  const wantCoverage = options.coverage ?? config.coverage.enabled;
  let coverageRequest: RunTestsOptions['coverage'];
  if (wantCoverage) {
    const choice = resolveCoverageProvider(
      runner,
      config.coverage.provider,
      session.existing.coverageProviders,
    );
    assertCoverageProviderInstalled(choice, session.existing.coverageProviders);
    const include =
      config.coverage.include.length > 0
        ? config.coverage.include
        : defaultCoverageInclude(session.project.rootEntries);
    coverageRequest = { provider: choice.provider, include };
    // A stale summary from an earlier run must never be mistaken for this run's result.
    await new SafeWriter({ rootDir, fs: ctx.fs }).remove(
      path.posix.join(config.coverage.directory.replace(/\\/g, '/'), 'coverage-summary.json'),
    );
  }

  const runOptions: RunTestsOptions = {
    runner,
    rootDir,
    config,
    exec: ctx.exec,
    fs: ctx.fs,
    logger,
    stdio: options.json ? 'pipe' : 'inherit',
    ...(explicitFiles.length > 0 ? { files: explicitFiles } : {}),
    ...(options.filter ? { testNamePattern: options.filter } : {}),
    ...(options.changed ? { changed: true } : {}),
    ...(options.sequential ? { parallel: false } : {}),
    ...(options.retry !== undefined ? { retry: options.retry } : {}),
    ...(options.timeout !== undefined ? { timeoutMs: options.timeout } : {}),
    ...(options.bail !== undefined ? { bail: options.bail } : {}),
    ...(coverageRequest ? { coverage: coverageRequest } : {}),
    ...(options.updateSnapshots ? { updateSnapshots: true } : {}),
    ...(options.passthrough ? { passthrough: options.passthrough } : {}),
    ...(ctx.signal ? { signal: ctx.signal } : {}),
  };

  if (options.watch) {
    ctx.err(c.dim(`Starting ${runner} in watch mode (press Ctrl+C to stop)…`));
    const result = await watchTests(runOptions);
    return { exitCode: result.exitCode };
  }

  if (!options.json)
    ctx.err(
      c.dim(
        `Running ${runner} for ${session.adapter.displayName}${wantCoverage ? ' with coverage' : ''}…`,
      ),
    );
  const run = await runTests(runOptions);
  run.framework = {
    primary: session.adapter.id,
    detected: session.detection.frameworks.map((f) => f.id),
    language: session.language === 'ts' ? 'typescript' : 'javascript',
  };

  let coverage: CoverageSummary | undefined;
  if (wantCoverage) {
    coverage = await readCoverage(rootDir, config.coverage.directory, ctx.fs).catch(
      (error: unknown) => {
        logger.warn(`Could not read coverage results: ${(error as Error).message}`);
        return undefined;
      },
    );
    if (!coverage)
      logger.warn(
        `No coverage output was found in "${config.coverage.directory}". Check the runner output above.`,
      );
  }

  // Flaky test detection: give every failed test file another chance, with the same code. Coverage was
  // read above and the re-runs never collect any, so they cannot change it.
  const rerunAttempts = options.rerunFailed ?? config.execution.rerunFailed;
  let flakyFound = 0;
  if (rerunAttempts > 0 && !run.success) {
    const rerunOptions: RunTestsOptions = {
      ...runOptions,
      stdio: 'pipe',
      passthrough: [
        ...(options.passthrough ?? []),
        runner === 'vitest' ? '--coverage.enabled=false' : '--coverage=false',
      ],
    };
    delete rerunOptions.coverage;
    delete rerunOptions.changed;
    delete rerunOptions.updateSnapshots;
    const outcome = await rerunFailures(
      run,
      rerunAttempts,
      (files) => runTests({ ...rerunOptions, files }),
      (progress) =>
        logger.info(
          `Re-running ${progress.files.length} test file${progress.files.length === 1 ? '' : 's'} with ${progress.pending} failing test${progress.pending === 1 ? '' : 's'} to look for flaky tests (attempt ${progress.attempt}/${progress.attempts})…`,
        ),
    );
    flakyFound = outcome.flaky.length;
    if (outcome.error)
      logger.warn(`Could not re-run the failed tests: ${outcome.error}. The failures stand.`);
  }

  const report = await buildReport(ctx, session, run, coverage, {
    nameFiltered: Boolean(options.filter),
  });
  const formats = options.reporters ?? (config.reporting.formats as ReportFormat[]);
  await publishReport(
    ctx,
    session,
    report,
    options.json ? [...formats.filter((f) => f !== 'terminal')] : formats,
    { json: options.json ?? false },
  );

  let exitCode: number = run.success ? ExitCode.Success : ExitCode.TestFailure;
  if (
    exitCode === ExitCode.Success &&
    flakyFound > 0 &&
    (options.failOnFlaky ?? config.execution.failOnFlaky)
  ) {
    ctx.err(
      c.red(
        `${flakyFound} flaky test${flakyFound === 1 ? '' : 's'} found (they passed on re-run); failing the run because failOnFlaky is set.`,
      ),
    );
    exitCode = ExitCode.TestFailure;
  }
  if (exitCode === ExitCode.Success && report.thresholds && !report.thresholds.passed)
    exitCode = ExitCode.CoverageThreshold;
  return { exitCode, report };
}

export { KUWASAFE_VERSION };
