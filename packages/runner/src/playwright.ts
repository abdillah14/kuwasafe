import {
  RunnerError,
  nodeFs,
  runCommand,
  type CommandExecutor,
  type ProjectFileSystem,
} from '@kuwasafe/core';
import { resolveRunnerBinary } from './binary.js';

export interface PlaywrightOptions {
  rootDir: string;
  /** Spec files or filters. */
  files?: string[];
  /** Only run tests matching this title pattern (`--grep`). */
  grep?: string;
  /** Extra arguments forwarded verbatim. */
  passthrough?: string[];
  signal?: AbortSignal;
  exec?: CommandExecutor;
  fs?: ProjectFileSystem;
}

export interface PlaywrightResult {
  exitCode: number;
  success: boolean;
}

/**
 * Runs `playwright test` in the project (experimental: it forwards to the project's own Playwright
 * installation and reports only the exit status; no results are parsed).
 */
export async function runPlaywright(options: PlaywrightOptions): Promise<PlaywrightResult> {
  const binary = await resolveRunnerBinary(
    options.rootDir,
    '@playwright/test',
    options.fs ?? nodeFs,
  );
  const args = [
    'test',
    ...(options.grep ? ['--grep', options.grep] : []),
    ...(options.passthrough ?? []),
    ...(options.files ?? []),
  ];
  const result = await (options.exec ?? runCommand)({
    command: binary.command,
    args: [...binary.scriptArgs, ...args],
    cwd: options.rootDir,
    stdio: 'inherit',
    ...(options.signal ? { signal: options.signal } : {}),
  });
  if (result.cancelled) throw new RunnerError('Playwright run was cancelled.', { exitCode: 130 });
  return { exitCode: result.exitCode, success: result.exitCode === 0 };
}
