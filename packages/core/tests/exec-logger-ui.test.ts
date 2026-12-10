import { describe, expect, it, vi } from 'vitest';
import {
  CancelledError,
  ExitCode,
  SecurityError,
  KuwasafeError,
  UsageError,
  assertSafeCommand,
  buildInstallCommand,
  createLogger,
  createMemoryLogger,
  createNonInteractivePrompter,
  createReadlinePrompter,
  createSpinner,
  describeError,
  formatCommand,
  formatDuration,
  formatTable,
  runCommand,
  throwIfAborted,
  validateDependencySpec,
} from '../src/index.js';
import { PassThrough } from 'node:stream';

describe('command safety', () => {
  it('rejects shell syntax and malformed commands', () => {
    expect(() => assertSafeCommand('npm install; rm -rf /', [])).toThrowError(SecurityError);
    expect(() => assertSafeCommand('', [])).toThrowError(SecurityError);
    expect(() => assertSafeCommand('node\n', [])).toThrowError(SecurityError);
    expect(() => assertSafeCommand('node', ['a\0b'])).toThrowError(SecurityError);
  });

  it('accepts bare names and absolute paths', () => {
    expect(() => assertSafeCommand('node', ['-e', 'process.exit(0)'])).not.toThrow();
    expect(() => assertSafeCommand('C:\\Program Files\\nodejs\\node.exe', [])).not.toThrow();
    expect(() => assertSafeCommand('/usr/bin/node', [])).not.toThrow();
  });

  it('runs a process without a shell and captures output', async () => {
    const result = await runCommand({
      command: process.execPath,
      args: ['-e', 'console.log("a;b && c"); console.error("err"); process.exit(3)'],
      cwd: process.cwd(),
    });
    expect(result.exitCode).toBe(3);
    expect(result.stdout.trim()).toBe('a;b && c');
    expect(result.stderr.trim()).toBe('err');
    expect(result.cancelled).toBe(false);
  });

  it('does not interpret shell metacharacters in arguments', async () => {
    const result = await runCommand({
      command: process.execPath,
      args: ['-e', 'console.log(process.argv[1])', '$(whoami) && echo pwned'],
      cwd: process.cwd(),
    });
    expect(result.stdout.trim()).toBe('$(whoami) && echo pwned');
  });

  it('cancels a running process through an AbortSignal', async () => {
    const controller = new AbortController();
    const pending = runCommand({
      command: process.execPath,
      args: ['-e', 'setTimeout(()=>{}, 30000)'],
      cwd: process.cwd(),
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 300);
    const result = await pending;
    expect(result.cancelled).toBe(true);
    expect(result.durationMs).toBeLessThan(15000);
  });

  it('enforces timeouts', async () => {
    const result = await runCommand({
      command: process.execPath,
      args: ['-e', 'setTimeout(()=>{}, 30000)'],
      cwd: process.cwd(),
      timeoutMs: 300,
    });
    expect(result.timedOut).toBe(true);
    expect(result.exitCode).not.toBe(0);
  });

  it('throwIfAborted raises CancelledError', () => {
    const controller = new AbortController();
    expect(() => throwIfAborted(controller.signal)).not.toThrow();
    controller.abort();
    expect(() => throwIfAborted(controller.signal)).toThrowError(CancelledError);
    expect(() => throwIfAborted(undefined)).not.toThrow();
  });
});

describe('dependency specs', () => {
  it('validates names and ranges', () => {
    expect(() => validateDependencySpec('vitest', '^5.1.0')).not.toThrow();
    expect(() => validateDependencySpec('@scope/pkg', '>=1 <3')).not.toThrow();
    expect(() => validateDependencySpec('bad name; rm', '1.0.0')).toThrowError(UsageError);
    expect(() => validateDependencySpec('vitest', 'git+https://evil.example/x.git')).toThrowError(
      UsageError,
    );
  });

  it('builds install commands for each package manager', () => {
    const specs = [{ name: 'vitest', range: '^5.1.0' }];
    expect(buildInstallCommand('npm', specs)).toEqual({
      command: 'npm',
      args: ['install', '--save-dev', 'vitest@^5.1.0'],
    });
    expect(buildInstallCommand('pnpm', specs).args[0]).toBe('add');
    expect(buildInstallCommand('yarn', specs).args).toContain('--dev');
    expect(buildInstallCommand('bun', specs).command).toBe('bun');
    expect(formatCommand(buildInstallCommand('npm', specs))).toBe(
      'npm install --save-dev vitest@^5.1.0',
    );
    expect(() => buildInstallCommand('npm', [{ name: '$(x)', range: '1' }])).toThrowError(
      UsageError,
    );
  });
});

describe('errors', () => {
  it('describes kuwasafe errors, foreign errors and non-errors', () => {
    const own = new KuwasafeError('X', 'boom', {
      hint: 'try again',
      exitCode: ExitCode.Environment,
    });
    expect(describeError(own)).toMatchObject({
      message: 'boom',
      hint: 'try again',
      exitCode: 4,
      code: 'X',
    });
    expect(describeError(new Error('plain'))).toMatchObject({ exitCode: 1, code: 'UNEXPECTED' });
    expect(describeError('str')).toMatchObject({ message: 'str', exitCode: 1 });
    expect(new CancelledError().exitCode).toBe(130);
    expect(new UsageError('u').name).toBe('UsageError');
  });
});

describe('logger', () => {
  it('filters by level and routes streams', () => {
    const { logger, out, err } = createMemoryLogger('info');
    logger.debug('hidden');
    logger.info('shown');
    logger.warn('careful');
    logger.error('bad');
    logger.print('result');
    logger.success('done');
    expect(out.join('')).toContain('shown');
    expect(out.join('')).toContain('result');
    expect(out.join('')).toContain('done');
    expect(err.join('')).toContain('warn careful');
    expect(err.join('')).toContain('error bad');
    expect(out.join('') + err.join('')).not.toContain('hidden');
  });

  it('emits structured JSON', () => {
    const out: string[] = [];
    const err: string[] = [];
    const logger = createLogger({
      format: 'json',
      level: 'debug',
      outStream: { write: (t) => void out.push(t) },
      errStream: { write: (t) => void err.push(t) },
      now: () => new Date('2024-01-01T00:00:00Z'),
    }).child({ command: 'test' });
    logger.info('hello', { a: 1 });
    logger.warn('w');
    logger.print('p');
    logger.success('s');
    const first = JSON.parse(out[0] as string) as Record<string, unknown>;
    expect(first).toMatchObject({
      level: 'info',
      message: 'hello',
      time: '2024-01-01T00:00:00.000Z',
      context: { command: 'test', a: 1 },
    });
    expect(JSON.parse(err[0] as string)).toMatchObject({ level: 'warn' });
    expect(out).toHaveLength(3);
  });

  it('silent mode prints nothing', () => {
    const { logger, out, err } = createMemoryLogger('silent');
    logger.error('x');
    logger.print('y');
    logger.success('z');
    expect(out).toHaveLength(0);
    expect(err).toHaveLength(0);
  });

  it('includes context in debug output', () => {
    const { logger, err } = createMemoryLogger('debug');
    logger.debug('ctx', { k: 'v' });
    expect(err.join('')).toContain('"k":"v"');
  });
});

describe('ui helpers', () => {
  it('formats tables and durations', () => {
    const table = formatTable(
      ['Name', 'Value'],
      [
        ['a', '1'],
        ['longer', '22'],
      ],
    );
    expect(table.split('\n')).toHaveLength(4);
    expect(formatDuration(12)).toBe('12ms');
    expect(formatDuration(1500)).toBe('1.50s');
    expect(formatDuration(125_000)).toBe('2m 5s');
  });

  it('non-interactive prompter uses defaults or --yes', async () => {
    const strict = createNonInteractivePrompter(false);
    expect(await strict.confirm('ok?', false)).toBe(false);
    expect(await strict.confirm('ok?', true)).toBe(true);
    expect(
      await strict.select(
        'pick',
        [
          { value: 'a', label: 'A' },
          { value: 'b', label: 'B' },
        ],
        'b',
      ),
    ).toBe('b');
    expect(await strict.select('pick', [{ value: 'a', label: 'A' }])).toBe('a');
    expect(await createNonInteractivePrompter(true).confirm('ok?', false)).toBe(true);
  });

  it('readline prompter parses answers', async () => {
    const answers = async (
      lines: string[],
      run: (p: ReturnType<typeof createReadlinePrompter>) => Promise<unknown>,
    ) => {
      const input = new PassThrough();
      const output = new PassThrough();
      const prompter = createReadlinePrompter(input, output);
      const promise = run(prompter);
      for (const line of lines) {
        await new Promise((resolve) => setTimeout(resolve, 20));
        input.write(`${line}\n`);
      }
      return promise;
    };
    expect(await answers(['y'], (p) => p.confirm('go?'))).toBe(true);
    expect(await answers([''], (p) => p.confirm('go?', true))).toBe(true);
    expect(await answers(['no'], (p) => p.confirm('go?', true))).toBe(false);
    const choices = [
      { value: 'a' as const, label: 'A' },
      { value: 'b' as const, label: 'B' },
    ];
    expect(await answers(['2'], (p) => p.select('pick', choices))).toBe('b');
    expect(await answers([''], (p) => p.select('pick', choices, 'b'))).toBe('b');
    expect(await answers(['zzz'], (p) => p.select('pick', choices))).toBe('a');
  });

  it('spinner prints plain lines when not interactive', () => {
    const writes: string[] = [];
    const stream = {
      isTTY: false,
      write: (t: string) => void writes.push(t),
    } as unknown as NodeJS.WriteStream;
    const spinner = createSpinner('Working', { stream });
    spinner.update('Still working');
    spinner.succeed('Finished');
    const failing = createSpinner('Again', { stream });
    failing.fail('Broke');
    failing.stop();
    expect(writes.join('')).toContain('Working...');
    expect(writes.join('')).toContain('Finished');
    expect(writes.join('')).toContain('Broke');
  });

  it('spinner animates on a TTY and cleans up', () => {
    vi.useFakeTimers();
    const writes: string[] = [];
    const stream = {
      isTTY: true,
      write: (t: string) => void writes.push(t),
    } as unknown as NodeJS.WriteStream;
    const previous = process.env['CI'];
    delete process.env['CI'];
    const spinner = createSpinner('Spin', { stream });
    vi.advanceTimersByTime(300);
    spinner.stop();
    if (previous !== undefined) process.env['CI'] = previous;
    vi.useRealTimers();
    expect(writes.length).toBeGreaterThan(2);
  });
});
