import { randomBytes } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import type { RunnerId } from '@kuwasafe/config';
import {
  CancelledError,
  RunnerError,
  KUWASAFE_VERSION,
  formatCommand,
  nodeFs,
  runCommand,
  silentLogger,
  type CommandExecutor,
  type Logger,
  type ProjectFileSystem,
  type TestRunResult,
} from '@kuwasafe/core';
import { buildRunnerArgs, type RunArgsInput } from './args.js';
import { resolveRunnerBinary } from './binary.js';
import { computeStats, parseJsonReport } from './parse.js';

export interface RunTestsOptions extends Omit<RunArgsInput, 'reportFile' | 'watch'> {
  rootDir: string;
  /** `inherit` (default) streams the runner's own output; `pipe` captures it. */
  stdio?: 'inherit' | 'pipe';
  signal?: AbortSignal;
  /** Injectable process executor (tests replace it so nothing is spawned). */
  exec?: CommandExecutor;
  fs?: ProjectFileSystem;
  logger?: Logger;
  env?: Record<string, string | undefined>;
}

export interface WatchResult {
  exitCode: number;
}

function displayCommand(runner: RunnerId, args: string[]): string {
  return formatCommand({ command: runner, args });
}

/** Runs the project's Vitest or Jest once and returns structured results. */
export async function runTests(options: RunTestsOptions): Promise<TestRunResult> {
  const fs = options.fs ?? nodeFs;
  const exec = options.exec ?? runCommand;
  const log = options.logger ?? silentLogger;
  const binary = await resolveRunnerBinary(options.rootDir, options.runner, fs);

  const workDir = path.join(os.tmpdir(), `kuwasafe-${randomBytes(6).toString('hex')}`);
  const reportFile = path.join(workDir, 'report.json');
  await fs.mkdir(workDir);
  try {
    const built = buildRunnerArgs({ ...options, reportFile });
    for (const warning of built.warnings) log.warn(warning);
    const started = new Date();
    const result = await exec({
      command: binary.command,
      args: [...binary.scriptArgs, ...built.args],
      cwd: options.rootDir,
      stdio: options.stdio ?? 'inherit',
      ...(options.env ? { env: options.env } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
    });
    log.debug(`${options.runner} exited with ${result.exitCode}`, {
      durationMs: result.durationMs,
    });
    if (result.cancelled || options.signal?.aborted) throw new CancelledError();

    const raw = await fs.readFileIfExists(reportFile);
    if (raw === undefined) {
      const detail = result.stderr.trim()
        ? `\n${result.stderr.trim().split('\n').slice(-12).join('\n')}`
        : '';
      throw new RunnerError(
        `${options.runner} exited with code ${result.exitCode} without producing a test report.${detail}`,
        {
          hint:
            options.stdio === 'pipe'
              ? 'Check the runner output above for configuration or syntax errors.'
              : 'See the runner output above. Common causes: no test files were found, or the runner configuration is invalid.',
        },
      );
    }
    let files;
    try {
      files = parseJsonReport(raw, options.rootDir);
    } catch (error) {
      throw new RunnerError(
        `Could not read the ${options.runner} test report: ${(error as Error).message}`,
        { cause: error },
      );
    }
    const stats = computeStats(files);
    return {
      runner: options.runner,
      runnerVersion: binary.version,
      startedAt: started.toISOString(),
      durationMs: result.durationMs,
      success: result.exitCode === 0 && stats.failed === 0 && stats.filesFailed === 0,
      exitCode: result.exitCode,
      stats,
      files,
      kuwasafeVersion: KUWASAFE_VERSION,
      nodeVersion: process.version,
      platform: `${process.platform}-${process.arch}`,
      command: displayCommand(
        options.runner,
        built.args.filter((arg) => !arg.includes(workDir)),
      ),
    };
  } finally {
    await fs.remove(workDir).catch(() => undefined);
  }
}

/** Starts the runner in watch mode and waits until the user stops it. Results are not collected. */
export async function watchTests(options: RunTestsOptions): Promise<WatchResult> {
  const fs = options.fs ?? nodeFs;
  const exec = options.exec ?? runCommand;
  const log = options.logger ?? silentLogger;
  const binary = await resolveRunnerBinary(options.rootDir, options.runner, fs);
  const built = buildRunnerArgs({ ...options, watch: true });
  for (const warning of built.warnings) log.warn(warning);
  const result = await exec({
    command: binary.command,
    args: [...binary.scriptArgs, ...built.args],
    cwd: options.rootDir,
    stdio: 'inherit',
    ...(options.env ? { env: options.env } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
  });
  // Ending watch mode with Ctrl+C is the normal way out, not an error.
  if (result.cancelled || options.signal?.aborted) return { exitCode: 0 };
  return { exitCode: result.exitCode };
}
