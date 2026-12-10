import pc from 'picocolors';

export type LogLevel = 'silent' | 'error' | 'warn' | 'info' | 'debug';
const LEVEL_ORDER: Record<LogLevel, number> = { silent: 0, error: 1, warn: 2, info: 3, debug: 4 };

export interface LogRecord {
  level: Exclude<LogLevel, 'silent'>;
  message: string;
  time: string;
  context?: Record<string, unknown>;
}

export interface LogSink {
  write(text: string): void;
}

export interface Logger {
  readonly level: LogLevel;
  error(message: string, context?: Record<string, unknown>): void;
  warn(message: string, context?: Record<string, unknown>): void;
  info(message: string, context?: Record<string, unknown>): void;
  debug(message: string, context?: Record<string, unknown>): void;
  /** Plain output that is part of a command's result (never filtered by level except `silent`). */
  print(message?: string): void;
  success(message: string): void;
  child(context: Record<string, unknown>): Logger;
}

export interface LoggerOptions {
  level?: LogLevel;
  /** `pretty` for humans, `json` for one structured JSON object per line. */
  format?: 'pretty' | 'json';
  color?: boolean;
  /** Where diagnostics (errors, warnings, debug) go. Defaults to stderr. */
  errStream?: LogSink;
  /** Where results and informational messages go. Defaults to stdout. */
  outStream?: LogSink;
  context?: Record<string, unknown>;
  now?: () => Date;
}

const stdoutSink: LogSink = { write: (text) => void process.stdout.write(text) };
const stderrSink: LogSink = { write: (text) => void process.stderr.write(text) };

/** Creates a logger. All output is routed through injectable sinks so it is easy to test. */
export function createLogger(options: LoggerOptions = {}): Logger {
  const level = options.level ?? 'info';
  const format = options.format ?? 'pretty';
  const color = options.color ?? pc.isColorSupported;
  const out = options.outStream ?? stdoutSink;
  const err = options.errStream ?? stderrSink;
  const baseContext = options.context ?? {};
  const now = options.now ?? (() => new Date());
  const colors = pc.createColors(color);

  const enabled = (target: LogLevel): boolean => LEVEL_ORDER[level] >= LEVEL_ORDER[target];

  const emit = (
    target: Exclude<LogLevel, 'silent'>,
    message: string,
    context?: Record<string, unknown>,
  ): void => {
    if (!enabled(target)) return;
    const merged = { ...baseContext, ...context };
    const hasContext = Object.keys(merged).length > 0;
    if (format === 'json') {
      const record: LogRecord = { level: target, message, time: now().toISOString() };
      if (hasContext) record.context = merged;
      (target === 'info' ? out : err).write(`${JSON.stringify(record)}\n`);
      return;
    }
    const prefix =
      target === 'error'
        ? colors.red('error')
        : target === 'warn'
          ? colors.yellow('warn')
          : target === 'debug'
            ? colors.gray('debug')
            : colors.cyan('info');
    const suffix =
      hasContext && target === 'debug' ? colors.gray(` ${JSON.stringify(merged)}`) : '';
    const line = target === 'info' ? `${message}\n` : `${prefix} ${message}${suffix}\n`;
    (target === 'info' ? out : err).write(line);
  };

  return {
    level,
    error: (message, context) => emit('error', message, context),
    warn: (message, context) => emit('warn', message, context),
    info: (message, context) => emit('info', message, context),
    debug: (message, context) => emit('debug', message, context),
    print: (message = '') => {
      if (level === 'silent') return;
      if (format === 'json') {
        out.write(`${JSON.stringify({ level: 'info', message, time: now().toISOString() })}\n`);
      } else {
        out.write(`${message}\n`);
      }
    },
    success: (message) => {
      if (!enabled('info')) return;
      if (format === 'json') emit('info', message);
      else out.write(`${colors.green('✔')} ${message}\n`);
    },
    child: (context) =>
      createLogger({
        level,
        format,
        color,
        errStream: err,
        outStream: out,
        context: { ...baseContext, ...context },
        now,
      }),
  };
}

/** A logger that records everything, for tests. */
export function createMemoryLogger(level: LogLevel = 'debug'): {
  logger: Logger;
  out: string[];
  err: string[];
} {
  const out: string[] = [];
  const err: string[] = [];
  const logger = createLogger({
    level,
    color: false,
    outStream: { write: (text) => void out.push(text) },
    errStream: { write: (text) => void err.push(text) },
  });
  return { logger, out, err };
}

/** A logger that discards everything. */
export const silentLogger: Logger = createLogger({ level: 'silent' });
