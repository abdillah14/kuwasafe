import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  createMemoryFs,
  type CommandOptions,
  type CommandResult,
  type TestCaseResult,
  type TestFileResult,
  type TestRunResult,
} from '@kuwasafe/core';
import { computeStats } from '@kuwasafe/runner';
import { codeRevision } from '../src/revision.js';
import { rerunFailures } from '../src/rerun.js';

const test = (name: string, status: TestCaseResult['status']): TestCaseResult => ({
  name,
  fullName: `suite ${name}`,
  status,
  durationMs: 1,
  failureMessages: status === 'failed' ? [`${name} failed`] : [],
});

function fileOf(
  filePath: string,
  tests: TestCaseResult[],
  extra: Partial<TestFileResult> = {},
): TestFileResult {
  return {
    path: filePath,
    status: tests.some((t) => t.status === 'failed') ? 'failed' : 'passed',
    durationMs: 1,
    tests,
    ...extra,
  };
}

function runOf(files: TestFileResult[]): TestRunResult {
  const stats = computeStats(files);
  return {
    runner: 'vitest',
    startedAt: '2025-01-01T00:00:00.000Z',
    durationMs: 1,
    success: stats.failed === 0 && stats.filesFailed === 0,
    exitCode: stats.failed === 0 ? 0 : 1,
    stats,
    files,
    kuwasafeVersion: '0.0.0',
    nodeVersion: 'v22',
    platform: 'test',
  };
}

describe('rerunFailures', () => {
  it('forgives a test that passes on a re-run and recomputes the statistics', async () => {
    const run = runOf([
      fileOf('a.test.ts', [test('ok', 'passed'), test('flip', 'failed')]),
      fileOf('b.test.ts', [test('fine', 'passed')]),
    ]);
    const asked: string[][] = [];
    const outcome = await rerunFailures(run, 2, async (files) => {
      asked.push(files);
      return runOf([fileOf('a.test.ts', [test('flip', 'passed')])]);
    });

    expect(asked).toEqual([['a.test.ts']]);
    expect(outcome).toEqual({ flaky: ['a.test.ts › suite flip'], stillFailing: [] });
    const flip = run.files[0]?.tests[1];
    expect(flip?.status).toBe('passed');
    expect(flip?.flaky).toEqual({ attempts: 2 });
    expect(flip?.failureMessages).toEqual(['flip failed']);
    expect(run.files[0]?.status).toBe('passed');
    expect(run.success).toBe(true);
    expect(run.stats).toMatchObject({ failed: 0, passed: 3, flaky: 1 });
  });

  it('keeps tests that keep failing, and only re-runs what is still failing', async () => {
    const run = runOf([
      fileOf('a.test.ts', [test('flip', 'failed')]),
      fileOf('b.test.ts', [test('broken', 'failed')]),
    ]);
    const asked: string[][] = [];
    const outcome = await rerunFailures(run, 3, async (files) => {
      asked.push(files);
      return runOf([
        fileOf('a.test.ts', [test('flip', asked.length === 1 ? 'passed' : 'failed')]),
        fileOf('b.test.ts', [test('broken', 'failed')]),
      ]);
    });

    expect(asked).toEqual([['a.test.ts', 'b.test.ts'], ['b.test.ts'], ['b.test.ts']]);
    expect(outcome.flaky).toEqual(['a.test.ts › suite flip']);
    expect(outcome.stillFailing).toEqual(['b.test.ts › suite broken']);
    expect(run.success).toBe(false);
    expect(run.stats).toMatchObject({ failed: 1, passed: 1, flaky: 1 });
  });

  it('does not forgive a failure when another test in the file passes', async () => {
    const run = runOf([fileOf('a.test.ts', [test('x', 'failed'), test('y', 'failed')])]);
    const outcome = await rerunFailures(run, 1, async () =>
      runOf([fileOf('a.test.ts', [test('x', 'passed'), test('y', 'failed')])]),
    );
    expect(outcome.flaky).toEqual(['a.test.ts › suite x']);
    expect(outcome.stillFailing).toEqual(['a.test.ts › suite y']);
    expect(run.files[0]?.status).toBe('failed');
    expect(run.success).toBe(false);
  });

  it('never re-runs files that failed to load', async () => {
    const run = runOf([
      fileOf('broken.test.ts', [], { status: 'failed', errorMessage: 'SyntaxError' }),
    ]);
    let called = false;
    const outcome = await rerunFailures(run, 2, async () => {
      called = true;
      return runOf([]);
    });
    expect(called).toBe(false);
    expect(outcome).toEqual({ flaky: [], stillFailing: [] });
    expect(run.success).toBe(false);
  });

  it('leaves the failures alone when the re-run itself cannot be executed', async () => {
    const run = runOf([fileOf('a.test.ts', [test('flip', 'failed')])]);
    const outcome = await rerunFailures(run, 1, async () => {
      throw new Error('runner crashed');
    });
    expect(outcome.error).toBe('runner crashed');
    expect(outcome.flaky).toEqual([]);
    expect(run.success).toBe(false);
    expect(run.stats.failed).toBe(1);
  });

  it('does nothing when asked for zero attempts or when nothing failed', async () => {
    const failed = runOf([fileOf('a.test.ts', [test('flip', 'failed')])]);
    const never = async (): Promise<TestRunResult> => {
      throw new Error('should not run');
    };
    expect((await rerunFailures(failed, 0, never)).error).toBeUndefined();
    const green = runOf([fileOf('a.test.ts', [test('ok', 'passed')])]);
    expect(await rerunFailures(green, 2, never)).toEqual({ flaky: [], stillFailing: [] });
  });

  it('reports progress before every attempt', async () => {
    const run = runOf([fileOf('a.test.ts', [test('flip', 'failed')])]);
    const progress: Array<[number, number, number]> = [];
    await rerunFailures(
      run,
      2,
      async () => runOf([fileOf('a.test.ts', [test('flip', 'failed')])]),
      (p) => progress.push([p.attempt, p.attempts, p.pending]),
    );
    expect(progress).toEqual([
      [1, 2, 1],
      [2, 2, 1],
    ]);
  });
});

describe('codeRevision', () => {
  const root = path.resolve('/project');
  const HEAD = 'a'.repeat(40);

  function fakeGit(responses: { diff?: string; untracked?: string; head?: string | null }) {
    const calls: string[][] = [];
    const exec = async (options: CommandOptions): Promise<CommandResult> => {
      expect(options.command).toBe('git');
      calls.push(options.args ?? []);
      const sub = options.args?.[0];
      const ok = (stdout: string): CommandResult => ({
        exitCode: 0,
        stdout,
        stderr: '',
        durationMs: 1,
        cancelled: false,
        timedOut: false,
      });
      if (sub === 'rev-parse')
        return responses.head === null
          ? { ...ok(''), exitCode: 128 }
          : ok(`${responses.head ?? HEAD}\n`);
      if (sub === 'diff') return ok(responses.diff ?? '');
      return ok(responses.untracked ?? '');
    };
    return { exec, calls };
  }

  it('is the short HEAD commit for a clean tree', async () => {
    const { exec, calls } = fakeGit({});
    const fs = createMemoryFs({}, root);
    const revision = await codeRevision({
      exec,
      fs,
      rootDir: root,
      ignore: ['.kuwasafe', 'kuwasafe-report/'],
    });
    expect(revision).toBe('a'.repeat(12));
    const diffArgs = calls.find((args) => args[0] === 'diff') ?? [];
    expect(diffArgs).toContain(':(exclude).kuwasafe');
    expect(diffArgs).toContain(':(exclude)kuwasafe-report');
  });

  it('changes with uncommitted edits and untracked files, and is stable otherwise', async () => {
    const fs = createMemoryFs({ 'new.ts': 'one' }, root);
    const options = (diff: string) => ({
      exec: fakeGit({ diff, untracked: 'new.ts\0' }).exec,
      fs,
      rootDir: root,
    });
    const first = await codeRevision(options('diff A'));
    expect(first).toMatch(/^a{12}\+[0-9a-f]{10}$/);
    expect(await codeRevision(options('diff A'))).toBe(first);
    expect(await codeRevision(options('diff B'))).not.toBe(first);

    const edited = createMemoryFs({ 'new.ts': 'two' }, root);
    expect(
      await codeRevision({
        exec: fakeGit({ diff: 'diff A', untracked: 'new.ts\0' }).exec,
        fs: edited,
        rootDir: root,
      }),
    ).not.toBe(first);
  });

  it('is unknown without git, outside a repository, or when git fails', async () => {
    const fs = createMemoryFs({}, root);
    expect(await codeRevision({ exec: fakeGit({ head: null }).exec, fs, rootDir: root })).toBe(
      undefined,
    );
    expect(
      await codeRevision({
        exec: async () => {
          throw new Error('ENOENT');
        },
        fs,
        rootDir: root,
      }),
    ).toBe(undefined);
    expect(
      await codeRevision({ exec: fakeGit({ head: 'not a hash' }).exec, fs, rootDir: root }),
    ).toBe(undefined);
  });

  it('gives up on very large uncommitted changes instead of hashing them', async () => {
    const fs = createMemoryFs({}, root);
    const untracked = Array.from({ length: 300 }, (_, i) => `f${i}.ts`).join('\0');
    expect(
      await codeRevision({ exec: fakeGit({ untracked }).exec, fs, rootDir: root }),
    ).toBeUndefined();
  });
});
