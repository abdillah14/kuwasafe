import { analyzeFlakiness, readHistory, type FlakyReport } from '@kuwasafe/coverage';
import { ExitCode, colors as c } from '@kuwasafe/core';
import { renderFlakyLines } from '@kuwasafe/reporter';
import type { CliContext } from './context.js';
import type { Session } from './session.js';

export interface FlakyCommandOptions {
  /** Most recent runs to analyse. Default 30. */
  window?: number;
  /** Exit with a failure code when a confirmed flaky test exists. */
  fail?: boolean;
}

export interface FlakyCommandResult {
  exitCode: number;
  report: FlakyReport;
  lines: string[];
  /** Number of runs in the history (before applying the window). */
  recordedRuns: number;
}

/** `kuwasafe flaky`: lists tests that fail intermittently, from the recorded run history. */
export async function runFlakyCommand(
  ctx: CliContext,
  session: Session,
  options: FlakyCommandOptions = {},
): Promise<FlakyCommandResult> {
  const history = await readHistory(session.rootDir, ctx.fs);
  const report = analyzeFlakiness(
    history,
    options.window !== undefined ? { window: options.window } : {},
  );
  const lines: string[] = [];
  if (history.length === 0) {
    lines.push(
      c.dim(
        'No run history yet. Run "kuwasafe test" a few times (add --rerun-failed to re-run failures); flaky tests are found from those runs.',
      ),
    );
    if (!session.config.reporting.history)
      lines.push(c.dim('Note: reporting.history is false, so runs are not recorded.'));
  } else if (report.tests.length === 0) {
    lines.push(
      `${c.green('✔')} No flaky tests found in the last ${report.runsAnalyzed} recorded run${report.runsAnalyzed === 1 ? '' : 's'}.`,
    );
    if (report.runsAnalyzed < 4)
      lines.push(c.dim('Only a few runs are recorded; more runs make the check more reliable.'));
  } else {
    lines.push(
      ...renderFlakyLines(report, 50),
      '',
      c.dim(
        `Based on the last ${report.runsAnalyzed} recorded run${report.runsAnalyzed === 1 ? '' : 's'}. "confirmed" means the same code both passed and failed; "suspected" means the test keeps flipping but the code changed in between.`,
      ),
    );
  }
  const confirmed = report.tests.some((test) => test.verdict === 'confirmed');
  return {
    exitCode: options.fail && confirmed ? ExitCode.TestFailure : ExitCode.Success,
    report,
    lines,
    recordedRuns: history.length,
  };
}
