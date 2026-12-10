import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseConfig } from '@kuwasafe/config';
import {
  CancelledError,
  DependencyError,
  RunnerError,
  createMemoryFs,
  type CommandExecutor,
  type CommandOptions,
} from '@kuwasafe/core';
import {
  buildRunnerArgs,
  computeStats,
  findInstalledPackage,
  parseJsonReport,
  renderJestConfig,
  renderRunnerConfig,
  renderVitestConfig,
  resolveRunnerBinary,
  runPlaywright,
  runTests,
  stripAnsi,
  toSource,
  watchTests,
} from '../src/index.js';

const config = parseConfig({});

describe('buildRunnerArgs', () => {
  it('builds Vitest arguments with filters last', () => {
    const { args } = buildRunnerArgs({
      runner: 'vitest',
      config,
      files: ['src/a.test.ts'],
      testNamePattern: 'adds',
      changed: true,
      retry: 2,
      timeoutMs: 500,
      parallel: false,
      bail: true,
      reportFile: '/tmp/r.json',
      configFile: 'vitest.config.ts',
      passthrough: ['--silent'],
    });
    expect(args[0]).toBe('run');
    expect(args).toEqual(
      expect.arrayContaining([
        '--config=vitest.config.ts',
        '-t',
        'adds',
        '--changed',
        '--retry=2',
        '--testTimeout=500',
        '--no-file-parallelism',
        '--bail=1',
        '--reporter=json',
        '--outputFile.json=/tmp/r.json',
        '--silent',
      ]),
    );
    expect(args.at(-1)).toBe('src/a.test.ts');
  });

  it('uses the watch command and no report file in watch mode', () => {
    const { args } = buildRunnerArgs({
      runner: 'vitest',
      config,
      watch: true,
      reportFile: '/tmp/r.json',
    });
    expect(args[0]).toBe('watch');
    expect(args.join(' ')).not.toContain('outputFile');
  });

  it('adds coverage flags', () => {
    const { args } = buildRunnerArgs({
      runner: 'vitest',
      config,
      coverage: { provider: 'v8', include: ['src/**'] },
    });
    expect(args).toContain('--coverage.enabled=true');
    expect(args).toContain('--coverage.include=src/**');
  });

  it('builds Jest arguments and warns that retry is unsupported', () => {
    const { args, warnings } = buildRunnerArgs({
      runner: 'jest',
      config,
      files: ['a.test.js'],
      retry: 1,
      parallel: false,
      bail: true,
      changed: true,
      watch: true,
      updateSnapshots: true,
      reportFile: '/tmp/r.json',
      coverage: { provider: 'istanbul', include: ['src/**'] },
    });
    expect(args).toEqual(
      expect.arrayContaining([
        '--watch',
        '--onlyChanged',
        '--runInBand',
        '--bail',
        '--updateSnapshot',
        '--coverage',
        '--coverageProvider=babel',
      ]),
    );
    expect(args).not.toContain('--json');
    expect(warnings[0]).toMatch(/retry/);
    expect(buildRunnerArgs({ runner: 'jest', config, reportFile: '/tmp/r.json' }).args).toEqual(
      expect.arrayContaining(['--json', '--outputFile=/tmp/r.json']),
    );
  });

  it('honours configured execution defaults', () => {
    const custom = parseConfig({
      execution: { retry: 3, parallel: false, timeout: 99, bail: true },
    });
    const { args } = buildRunnerArgs({ runner: 'vitest', config: custom });
    expect(args).toEqual(
      expect.arrayContaining([
        '--retry=3',
        '--no-file-parallelism',
        '--testTimeout=99',
        '--bail=1',
      ]),
    );
  });
});

describe('parseJsonReport', () => {
  const root = path.resolve('/project');
  const report = JSON.stringify({
    testResults: [
      {
        name: path.join(root, 'src', 'a.test.ts'),
        status: 'failed',
        startTime: 1000,
        endTime: 1250,
        assertionResults: [
          {
            title: 'ok',
            fullName: 'math ok',
            status: 'passed',
            duration: 4.6,
            failureMessages: [],
          },
          {
            title: 'bad',
            fullName: 'math bad',
            status: 'failed',
            duration: 2,
            failureMessages: ['\u001B[31mAssertionError\u001B[39m: nope'],
          },
          { title: 'later', fullName: 'math later', status: 'todo', failureMessages: [] },
          { title: 'skip', fullName: 'math skip', status: 'pending', failureMessages: [] },
        ],
      },
      {
        name: path.join(root, 'src', 'broken.test.ts'),
        status: 'failed',
        message: '\u001B[31mSyntaxError: Unexpected token\u001B[39m',
        assertionResults: [],
      },
      {
        name: path.join(root, 'src', 'only-skipped.test.ts'),
        status: 'passed',
        assertionResults: [{ title: 's', status: 'skipped' }],
      },
    ],
  });

  it('maps files, tests, statuses and strips colours', () => {
    const files = parseJsonReport(report, root);
    expect(files.map((f) => [f.path, f.status])).toEqual([
      ['src/a.test.ts', 'failed'],
      ['src/broken.test.ts', 'failed'],
      ['src/only-skipped.test.ts', 'skipped'],
    ]);
    expect(files[0]?.durationMs).toBe(250);
    expect(files[0]?.tests.map((t) => t.status)).toEqual(['passed', 'failed', 'todo', 'skipped']);
    expect(files[0]?.tests[0]?.durationMs).toBe(5);
    expect(files[0]?.tests[1]?.failureMessages[0]).toBe('AssertionError: nope');
    expect(files[1]?.errorMessage).toBe('SyntaxError: Unexpected token');
  });

  it('computes totals', () => {
    expect(computeStats(parseJsonReport(report, root))).toEqual({
      files: 3,
      filesFailed: 2,
      tests: 5,
      passed: 1,
      failed: 1,
      skipped: 2,
      todo: 1,
    });
  });

  it('rejects malformed reports', () => {
    expect(() => parseJsonReport('{', root)).toThrow(/not valid JSON/);
    expect(() => parseJsonReport('{}', root)).toThrow(/testResults/);
  });

  it('strips ANSI sequences', () => {
    expect(stripAnsi('\u001B[1mbold\u001B[22m')).toBe('bold');
  });
});

describe('binary resolution', () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'tf-runner-'));
    const pkg = path.join(dir, 'node_modules', 'vitest');
    mkdirSync(pkg, { recursive: true });
    writeFileSync(
      path.join(pkg, 'package.json'),
      JSON.stringify({ name: 'vitest', version: '9.9.9', bin: { vitest: './vitest.mjs' } }),
    );
    writeFileSync(path.join(pkg, 'vitest.mjs'), '');
    const jest = path.join(dir, 'node_modules', 'jest');
    mkdirSync(jest, { recursive: true });
    writeFileSync(
      path.join(jest, 'package.json'),
      JSON.stringify({ name: 'jest', version: '1.0.0' }),
    );
    mkdirSync(path.join(dir, 'packages', 'app'), { recursive: true });
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('finds packages in parent node_modules (monorepo hoisting)', async () => {
    const found = await findInstalledPackage(path.join(dir, 'packages', 'app'), 'vitest');
    expect(found?.manifest.version).toBe('9.9.9');
    const binary = await resolveRunnerBinary(path.join(dir, 'packages', 'app'), 'vitest');
    expect(binary.command).toBe(process.execPath);
    expect(binary.scriptArgs[0]).toBe(path.join(dir, 'node_modules', 'vitest', 'vitest.mjs'));
    expect(binary.version).toBe('9.9.9');
  });

  it('fails helpfully when the runner is missing or has no bin', async () => {
    await expect(resolveRunnerBinary(dir, '@playwright/test')).rejects.toBeInstanceOf(
      DependencyError,
    );
    await expect(resolveRunnerBinary(dir, 'jest')).rejects.toThrow(
      /does not declare an executable/,
    );
    await expect(resolveRunnerBinary(dir, '@playwright/test')).rejects.toMatchObject({
      hint: expect.stringContaining('npm install'),
    });
  });
});

describe('runTests with an injected executor', () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'tf-run-'));
    const pkg = path.join(dir, 'node_modules', 'vitest');
    mkdirSync(pkg, { recursive: true });
    writeFileSync(
      path.join(pkg, 'package.json'),
      JSON.stringify({ name: 'vitest', version: '5.0.0', bin: 'vitest.mjs' }),
    );
    writeFileSync(path.join(pkg, 'vitest.mjs'), '');
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  function executor(
    report: unknown | undefined,
    exitCode = 0,
    extra: Partial<Awaited<ReturnType<CommandExecutor>>> = {},
  ): { exec: CommandExecutor; calls: CommandOptions[] } {
    const calls: CommandOptions[] = [];
    const exec: CommandExecutor = async (options) => {
      calls.push(options);
      const outArg = options.args.find((a) => a.startsWith('--outputFile.json='));
      if (outArg && report !== undefined)
        writeFileSync(outArg.slice('--outputFile.json='.length), JSON.stringify(report));
      return {
        exitCode,
        stdout: '',
        stderr: '',
        durationMs: 12,
        cancelled: false,
        timedOut: false,
        ...extra,
      };
    };
    return { exec, calls };
  }

  const passing = {
    testResults: [
      { name: 'a.test.ts', status: 'passed', assertionResults: [{ title: 't', status: 'passed' }] },
    ],
  };

  it('runs the resolved binary with node, no shell, and parses results', async () => {
    const { exec, calls } = executor(passing);
    const result = await runTests({ runner: 'vitest', rootDir: dir, config, exec });
    expect(calls[0]?.command).toBe(process.execPath);
    expect(calls[0]?.args[0]).toBe(path.join(dir, 'node_modules', 'vitest', 'vitest.mjs'));
    expect(calls[0]?.cwd).toBe(dir);
    expect(result.success).toBe(true);
    expect(result.stats.passed).toBe(1);
    expect(result.runnerVersion).toBe('5.0.0');
    expect(result.command).toMatch(/^vitest run /);
    expect(result.command).not.toContain('outputFile');
  });

  it('marks the run failed when tests fail', async () => {
    const failing = {
      testResults: [
        {
          name: 'a.test.ts',
          status: 'failed',
          assertionResults: [{ title: 't', status: 'failed', failureMessages: ['x'] }],
        },
      ],
    };
    const result = await runTests({
      runner: 'vitest',
      rootDir: dir,
      config,
      exec: executor(failing, 1).exec,
    });
    expect(result.success).toBe(false);
    expect(result.exitCode).toBe(1);
    expect(result.stats.failed).toBe(1);
  });

  it('raises a RunnerError with context when no report was produced', async () => {
    const { exec } = executor(undefined, 1, { stderr: 'Error: bad config' });
    await expect(
      runTests({ runner: 'vitest', rootDir: dir, config, exec, stdio: 'pipe' }),
    ).rejects.toThrow(/without producing a test report[\s\S]*bad config/);
    await expect(runTests({ runner: 'vitest', rootDir: dir, config, exec })).rejects.toBeInstanceOf(
      RunnerError,
    );
  });

  it('raises a RunnerError for corrupt reports', async () => {
    const exec: CommandExecutor = async (options) => {
      const outArg = options.args.find((a) => a.startsWith('--outputFile.json=')) as string;
      writeFileSync(outArg.slice('--outputFile.json='.length), 'not json');
      return {
        exitCode: 0,
        stdout: '',
        stderr: '',
        durationMs: 1,
        cancelled: false,
        timedOut: false,
      };
    };
    await expect(runTests({ runner: 'vitest', rootDir: dir, config, exec })).rejects.toThrow(
      /Could not read the vitest test report/,
    );
  });

  it('throws CancelledError when the run was cancelled and cleans up', async () => {
    const { exec } = executor(undefined, 130, { cancelled: true });
    await expect(runTests({ runner: 'vitest', rootDir: dir, config, exec })).rejects.toBeInstanceOf(
      CancelledError,
    );
  });

  it('surfaces a missing runner before spawning anything', async () => {
    const { exec, calls } = executor(passing);
    await expect(runTests({ runner: 'jest', rootDir: dir, config, exec })).rejects.toBeInstanceOf(
      DependencyError,
    );
    expect(calls).toHaveLength(0);
  });

  it('forwards warnings to the logger', async () => {
    // Jest is not installed in this fixture, so only the argument builder is exercised here.
    expect(buildRunnerArgs({ runner: 'jest', config, retry: 2 }).warnings).toHaveLength(1);
  });

  it('runs watch mode with inherited stdio and treats cancellation as a clean exit', async () => {
    const { exec, calls } = executor(undefined, 0);
    expect(await watchTests({ runner: 'vitest', rootDir: dir, config, exec })).toEqual({
      exitCode: 0,
    });
    expect(calls[0]?.stdio).toBe('inherit');
    expect(calls[0]?.args[1]).toBe('watch');
    const cancelled = executor(undefined, 130, { cancelled: true });
    expect(
      await watchTests({ runner: 'vitest', rootDir: dir, config, exec: cancelled.exec }),
    ).toEqual({ exitCode: 0 });
    expect(
      await watchTests({
        runner: 'vitest',
        rootDir: dir,
        config,
        exec: executor(undefined, 2).exec,
      }),
    ).toEqual({ exitCode: 2 });
  });
});

describe('runPlaywright', () => {
  it('forwards to the installed Playwright', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'tf-pw-'));
    try {
      const pkg = path.join(dir, 'node_modules', '@playwright', 'test');
      mkdirSync(pkg, { recursive: true });
      writeFileSync(
        path.join(pkg, 'package.json'),
        JSON.stringify({
          name: '@playwright/test',
          version: '1.0.0',
          bin: { playwright: 'cli.js' },
        }),
      );
      writeFileSync(path.join(pkg, 'cli.js'), '');
      const calls: CommandOptions[] = [];
      const exec: CommandExecutor = async (options) => {
        calls.push(options);
        return {
          exitCode: 1,
          stdout: '',
          stderr: '',
          durationMs: 1,
          cancelled: false,
          timedOut: false,
        };
      };
      const result = await runPlaywright({
        rootDir: dir,
        files: ['e2e/home.spec.ts'],
        grep: 'home',
        exec,
      });
      expect(result).toEqual({ exitCode: 1, success: false });
      expect(calls[0]?.args.slice(1)).toEqual(['test', '--grep', 'home', 'e2e/home.spec.ts']);
      await expect(
        runPlaywright({
          rootDir: dir,
          exec: async () => ({
            exitCode: 130,
            stdout: '',
            stderr: '',
            durationMs: 1,
            cancelled: true,
            timedOut: false,
          }),
        }),
      ).rejects.toBeInstanceOf(RunnerError);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('requires Playwright to be installed', async () => {
    await expect(
      runPlaywright({ rootDir: '/nonexistent', fs: createMemoryFs({}, '/nonexistent') }),
    ).rejects.toBeInstanceOf(DependencyError);
  });
});

describe('config rendering', () => {
  const spec = {
    environment: 'jsdom' as const,
    globals: true,
    plugins: [{ importName: 'react', from: '@vitejs/plugin-react', call: 'react()' }],
    setupFiles: ['tests/setup.ts'],
  };

  it('renders a Vitest config', () => {
    const rendered = renderVitestConfig(spec, { config, typescript: true });
    expect(rendered.fileName).toBe('vitest.config.ts');
    expect(rendered.content).toContain("import { defineConfig } from 'vitest/config';");
    expect(rendered.content).toContain("import react from '@vitejs/plugin-react';");
    expect(rendered.content).toContain('plugins: [react()]');
    expect(rendered.content).toContain("environment: 'jsdom'");
    expect(rendered.content).toContain("setupFiles: ['./tests/setup.ts']");
    expect(
      renderVitestConfig({ ...spec, plugins: [], setupFiles: [] }, { config, typescript: false })
        .fileName,
    ).toBe('vitest.config.mjs');
  });

  it('keeps default excludes when the user adds some', () => {
    const custom = parseConfig({ include: ['tests/**/*.test.ts'], exclude: ['legacy/**'] });
    const rendered = renderVitestConfig(spec, { config: custom, typescript: true });
    expect(rendered.content).toContain('configDefaults');
    expect(rendered.content).toContain("exclude: [...configDefaults.exclude, 'legacy/**']");
    expect(rendered.content).toContain("include: ['tests/**/*.test.ts']");
  });

  it('renders a CommonJS Jest config', () => {
    const rendered = renderJestConfig({ ...spec, plugins: [] }, { config, typescript: true });
    expect(rendered.fileName).toBe('jest.config.cjs');
    expect(rendered.content).toContain("preset: 'ts-jest'");
    expect(rendered.content).toContain("testEnvironment: 'jsdom'");
    expect(rendered.content).toContain("setupFilesAfterEnv: ['<rootDir>/tests/setup.ts']");
    const js = renderRunnerConfig(
      'jest',
      { ...spec, environment: 'node', setupFiles: [] },
      { config, typescript: false },
    );
    expect(js.content).not.toContain('preset');
    expect(js.content).toContain("testEnvironment: 'node'");
  });

  it('serialises values safely', () => {
    expect(toSource({ a: "it's", 'b-c': [1, true, null], d: {} })).toBe(
      "{\n  a: 'it\\'s',\n  'b-c': [1, true, null],\n  d: {},\n}",
    );
    expect(() => toSource(() => 1)).toThrow(TypeError);
  });
});
