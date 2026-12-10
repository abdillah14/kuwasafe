import path from 'node:path';
import {
  createLogger,
  createNonInteractivePrompter,
  createReadlinePrompter,
  nodeFs,
  runCommand,
  type AdapterRegistry,
  type CommandExecutor,
  type LogLevel,
  type Logger,
  type Prompter,
  type ProjectFileSystem,
} from '@kuwasafe/core';
import { createDefaultRegistry } from './adapters.js';

/** Everything a command needs from its environment. Tests replace the parts they want to observe. */
export interface CliContext {
  cwd: string;
  env: NodeJS.ProcessEnv;
  /** Result output (stdout). A trailing newline is added. */
  out(text?: string): void;
  /** Diagnostics and progress (stderr). A trailing newline is added. */
  err(text?: string): void;
  fs: ProjectFileSystem;
  exec: CommandExecutor;
  registry: AdapterRegistry;
  /** True when both stdin and stderr are terminals and the run is not in CI. */
  interactive: boolean;
  /** Aborted on SIGINT/SIGTERM. */
  signal?: AbortSignal;
  /** Absolute path of the module that exports `defineConfig`, so config files load without a local install. */
  selfModule?: string;
}

export function isInteractiveEnvironment(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(process.stdin.isTTY && process.stderr.isTTY) && !env['CI'];
}

export function createCliContext(overrides: Partial<CliContext> = {}): CliContext {
  return {
    cwd: process.cwd(),
    env: process.env,
    out: (text = '') => void process.stdout.write(`${text}\n`),
    err: (text = '') => void process.stderr.write(`${text}\n`),
    fs: nodeFs,
    exec: runCommand,
    registry: createDefaultRegistry(),
    interactive: isInteractiveEnvironment(),
    ...overrides,
  };
}

export function createPrompter(
  ctx: CliContext,
  options: { yes?: boolean; interactive?: boolean },
): Prompter {
  const interactive = (options.interactive ?? true) && ctx.interactive && !options.yes;
  return interactive
    ? createReadlinePrompter()
    : createNonInteractivePrompter(options.yes ?? false);
}

/** A logger that writes diagnostics to the context's stderr. */
export function makeLogger(ctx: CliContext, level: LogLevel = 'info'): Logger {
  const sink = { write: (text: string): void => ctx.err(text.replace(/\r?\n$/, '')) };
  return createLogger({ level, errStream: sink, outStream: sink });
}

export function resolveCwd(ctx: CliContext, cwd: string | undefined): string {
  return path.resolve(ctx.cwd, cwd ?? '.');
}

export type { Logger };
