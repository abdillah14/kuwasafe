import type { RunnerId, KuwasafeConfig } from '@kuwasafe/config';
import { coverageArgs, type CoverageProviderId } from '@kuwasafe/coverage';

export interface CoverageRequest {
  provider: CoverageProviderId;
  include: string[];
  reporters?: string[];
}

export interface RunArgsInput {
  runner: RunnerId;
  config: KuwasafeConfig;
  /** Test file paths or patterns. */
  files?: string[];
  /** Only run tests whose full name matches this pattern. */
  testNamePattern?: string;
  watch?: boolean;
  changed?: boolean;
  coverage?: CoverageRequest;
  retry?: number;
  timeoutMs?: number;
  parallel?: boolean;
  bail?: boolean;
  /** Explicit runner configuration file. */
  configFile?: string;
  /** Absolute path where the JSON report should be written (omit in watch mode). */
  reportFile?: string;
  /** Extra arguments forwarded verbatim to the runner. */
  passthrough?: string[];
  /** Update obsolete or failing snapshots. */
  updateSnapshots?: boolean;
}

export interface BuiltArgs {
  args: string[];
  warnings: string[];
}

/** Translates kuwasafe options into runner command-line arguments. Never builds shell strings. */
export function buildRunnerArgs(input: RunArgsInput): BuiltArgs {
  return input.runner === 'vitest' ? buildVitestArgs(input) : buildJestArgs(input);
}

function buildVitestArgs(input: RunArgsInput): BuiltArgs {
  const warnings: string[] = [];
  const args: string[] = [input.watch ? 'watch' : 'run'];
  if (input.configFile) args.push(`--config=${input.configFile}`);
  if (input.testNamePattern) args.push('-t', input.testNamePattern);
  if (input.changed) args.push('--changed');
  const retry = input.retry ?? input.config.execution.retry;
  if (retry > 0) args.push(`--retry=${retry}`);
  args.push(`--testTimeout=${input.timeoutMs ?? input.config.execution.timeout}`);
  if (!(input.parallel ?? input.config.execution.parallel)) args.push('--no-file-parallelism');
  if (input.bail ?? input.config.execution.bail) args.push('--bail=1');
  if (input.updateSnapshots) args.push('--update');
  if (input.coverage)
    args.push(...coverageArgs({ runner: 'vitest', config: input.config, ...input.coverage }));
  if (input.reportFile && !input.watch) {
    args.push('--reporter=default', '--reporter=json', `--outputFile.json=${input.reportFile}`);
  }
  args.push(...(input.passthrough ?? []));
  // Positional filters go last so they cannot be mistaken for option values.
  args.push(...(input.files ?? []));
  return { args, warnings };
}

function buildJestArgs(input: RunArgsInput): BuiltArgs {
  const warnings: string[] = [];
  const args: string[] = [];
  if (input.configFile) args.push(`--config=${input.configFile}`);
  if (input.watch) args.push('--watch');
  if (input.testNamePattern) args.push('-t', input.testNamePattern);
  if (input.changed) args.push('--onlyChanged');
  const retry = input.retry ?? input.config.execution.retry;
  if (retry > 0) {
    warnings.push(
      'Jest has no command-line retry option; "retry" is ignored (use jest.retryTimes() in a setup file).',
    );
  }
  args.push(`--testTimeout=${input.timeoutMs ?? input.config.execution.timeout}`);
  if (!(input.parallel ?? input.config.execution.parallel)) args.push('--runInBand');
  if (input.bail ?? input.config.execution.bail) args.push('--bail');
  if (input.updateSnapshots) args.push('--updateSnapshot');
  if (input.coverage)
    args.push(...coverageArgs({ runner: 'jest', config: input.config, ...input.coverage }));
  if (input.reportFile && !input.watch) args.push('--json', `--outputFile=${input.reportFile}`);
  args.push(...(input.passthrough ?? []));
  args.push(...(input.files ?? []));
  return { args, warnings };
}
