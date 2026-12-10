import { SecurityError, CancelledError } from './errors.js';

export interface CommandOptions {
  command: string;
  /** Arguments are passed verbatim to the process; they are never interpreted by a shell. */
  args: string[];
  cwd: string;
  env?: Record<string, string | undefined>;
  /** `inherit` streams the child's output straight to the terminal. */
  stdio?: 'inherit' | 'pipe';
  signal?: AbortSignal;
  /** Milliseconds before the process is killed. */
  timeoutMs?: number;
}

export interface CommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
  cancelled: boolean;
  timedOut: boolean;
}

/** Function signature used for dependency injection so tests never spawn real processes. */
export type CommandExecutor = (options: CommandOptions) => Promise<CommandResult>;

const FORBIDDEN_COMMAND = /[\0\r\n]/;

/** Rejects commands and arguments that could only be meaningful to a shell or are malformed. */
export function assertSafeCommand(command: string, args: string[]): void {
  if (command.length === 0 || FORBIDDEN_COMMAND.test(command)) {
    throw new SecurityError(
      'Refusing to run a command with an empty or malformed executable name.',
    );
  }
  const isAbsolutePath = /^[A-Za-z]:[\\/]/.test(command) || command.startsWith('/');
  // Executables are either an absolute path or a bare program name. Embedded arguments and shell
  // syntax (e.g. "npm install; rm -rf /") are never accepted.
  if (!isAbsolutePath && !/^[A-Za-z0-9._@+-]+$/.test(command)) {
    throw new SecurityError(
      `Refusing to run "${command}": executables must not contain shell syntax or arguments.`,
    );
  }
  for (const arg of args) {
    if (typeof arg !== 'string' || arg.includes('\0')) {
      throw new SecurityError('Refusing to run a command with an invalid argument.');
    }
  }
}

/** Runs a subprocess without a shell, with cancellation and timeout support. */
export const runCommand: CommandExecutor = async (options) => {
  assertSafeCommand(options.command, options.args);
  const { execa } = await import('execa');
  const started = Date.now();
  const subprocess = execa(options.command, options.args, {
    cwd: options.cwd,
    env: options.env as Record<string, string> | undefined,
    extendEnv: true,
    stdio: options.stdio === 'inherit' ? 'inherit' : 'pipe',
    reject: false,
    shell: false,
    windowsHide: true,
    ...(options.signal ? { cancelSignal: options.signal, forceKillAfterDelay: 3000 } : {}),
    ...(options.timeoutMs ? { timeout: options.timeoutMs } : {}),
  });
  const result = await subprocess;
  const cancelled =
    Boolean((result as { isCanceled?: boolean; isTerminated?: boolean }).isCanceled) ||
    options.signal?.aborted === true;
  const toText = (value: unknown): string => (typeof value === 'string' ? value : '');
  return {
    exitCode: typeof result.exitCode === 'number' ? result.exitCode : cancelled ? 130 : 1,
    stdout: toText(result.stdout),
    stderr: toText(result.stderr),
    durationMs: Date.now() - started,
    cancelled,
    timedOut: Boolean((result as { timedOut?: boolean }).timedOut),
  };
};

/** Throws `CancelledError` when the signal has been aborted. */
export function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new CancelledError();
}

/**
 * Wires SIGINT/SIGTERM to an AbortController. Returns the controller and a disposer that must be
 * called to release the listeners.
 */
export function createProcessAbort(): { controller: AbortController; dispose: () => void } {
  const controller = new AbortController();
  const handler = (): void => controller.abort();
  process.once('SIGINT', handler);
  process.once('SIGTERM', handler);
  return {
    controller,
    dispose: () => {
      process.off('SIGINT', handler);
      process.off('SIGTERM', handler);
    },
  };
}
