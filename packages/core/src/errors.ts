/** Process exit codes used by the CLI. */
export const ExitCode = {
  Success: 0,
  TestFailure: 1,
  Usage: 2,
  CoverageThreshold: 3,
  Environment: 4,
  Cancelled: 130,
} as const;
export type ExitCodeValue = (typeof ExitCode)[keyof typeof ExitCode];

export interface KuwasafeErrorOptions {
  hint?: string;
  exitCode?: number;
  cause?: unknown;
}

/** Base class for all errors that kuwasafe JS raises deliberately. */
export class KuwasafeError extends Error {
  readonly code: string;
  readonly exitCode: number;
  readonly hint?: string;

  constructor(code: string, message: string, options: KuwasafeErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = new.target.name;
    this.code = code;
    this.exitCode = options.exitCode ?? ExitCode.Usage;
    if (options.hint !== undefined) this.hint = options.hint;
  }
}

/** Invalid CLI usage or arguments. */
export class UsageError extends KuwasafeError {
  constructor(message: string, options: KuwasafeErrorOptions = {}) {
    super('USAGE', message, { exitCode: ExitCode.Usage, ...options });
  }
}

/** A required tool or dependency is missing or incompatible. */
export class DependencyError extends KuwasafeError {
  constructor(message: string, options: KuwasafeErrorOptions = {}) {
    super('DEPENDENCY', message, { exitCode: ExitCode.Environment, ...options });
  }
}

/** A path or command violated a safety rule. */
export class SecurityError extends KuwasafeError {
  constructor(message: string, options: KuwasafeErrorOptions = {}) {
    super('SECURITY', message, { exitCode: ExitCode.Usage, ...options });
  }
}

/** The test runner could not be started or produced unusable output. */
export class RunnerError extends KuwasafeError {
  constructor(message: string, options: KuwasafeErrorOptions = {}) {
    super('RUNNER', message, { exitCode: ExitCode.Environment, ...options });
  }
}

/** Source analysis or test generation failed. */
export class GenerationError extends KuwasafeError {
  constructor(message: string, options: KuwasafeErrorOptions = {}) {
    super('GENERATION', message, { exitCode: ExitCode.Usage, ...options });
  }
}

/** The operation was cancelled by the user (SIGINT/SIGTERM). */
export class CancelledError extends KuwasafeError {
  constructor(message = 'Operation cancelled.') {
    super('CANCELLED', message, { exitCode: ExitCode.Cancelled });
  }
}

export interface DescribedError {
  message: string;
  hint?: string;
  exitCode: number;
  code: string;
  stack?: string;
}

/** Normalises any thrown value (including `ConfigError` from the config package) for display. */
export function describeError(error: unknown): DescribedError {
  if (error instanceof Error) {
    const candidate = error as Error & { exitCode?: unknown; hint?: unknown; code?: unknown };
    const described: DescribedError = {
      message: error.message,
      exitCode: typeof candidate.exitCode === 'number' ? candidate.exitCode : 1,
      code: typeof candidate.code === 'string' ? candidate.code : 'UNEXPECTED',
    };
    if (typeof candidate.hint === 'string') described.hint = candidate.hint;
    if (error.stack) described.stack = error.stack;
    return described;
  }
  return { message: String(error), exitCode: 1, code: 'UNEXPECTED' };
}
