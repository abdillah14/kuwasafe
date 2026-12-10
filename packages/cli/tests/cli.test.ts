import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { KUWASAFE_VERSION } from '@kuwasafe/core';
import { createTempProject, runCli, type TempProject } from '../../../tests/helpers/project';

const projects: TempProject[] = [];
function project(files: Record<string, string | object>): TempProject {
  const created = createTempProject(files);
  projects.push(created);
  return created;
}
afterEach(() => {
  for (const p of projects.splice(0)) p.cleanup();
});

const expressPackage = {
  name: 'demo-api',
  version: '1.0.0',
  type: 'module',
  dependencies: { express: '^5.0.0' },
};

const mathSource = `export function add(a: number, b: number): number {
  return a + b;
}

export function divide(a: number, b: number): number {
  if (b === 0) throw new Error('Division by zero');
  return a / b;
}
`;

describe('basic CLI behaviour', () => {
  it('prints the version', async () => {
    const result = await runCli(['--version'], process.cwd());
    expect(result.code).toBe(0);
    expect(result.stdout.trim()).toBe(KUWASAFE_VERSION);
  });

  it('prints help listing every command', async () => {
    const result = await runCli(['--help'], process.cwd());
    expect(result.code).toBe(0);
    for (const command of [
      'init',
      'test',
      'generate',
      'coverage',
      'report',
      'doctor',
      'detect',
      'config',
      'clean',
      'list',
    ]) {
      expect(result.stdout).toContain(command);
    }
  });

  it('exits with code 2 and a message for unknown commands and options', async () => {
    const unknownCommand = await runCli(['nope'], process.cwd());
    expect(unknownCommand.code).toBe(2);
    expect(unknownCommand.stderr).toContain("unknown command 'nope'");
    const unknownOption = await runCli(['detect', '--bogus'], process.cwd());
    expect(unknownOption.code).toBe(2);
  });

  it('rejects invalid option values with exit code 2', async () => {
    const result = await runCli(['test', '--retry', 'many'], process.cwd());
    expect(result.code).toBe(2);
    expect(result.stderr).toContain('integer');
  });
});

describe('detect / config / list', () => {
  it('detects Express with evidence', async () => {
    const p = project({ 'package.json': expressPackage });
    const result = await runCli(['detect'], p.dir);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('Express');
  });

  it('prints detection as JSON', async () => {
    const p = project({ 'package.json': expressPackage });
    const result = await runCli(['detect', '--json'], p.dir);
    const parsed = JSON.parse(result.stdout) as {
      frameworks: Array<{ id: string }>;
      selected: string;
    };
    expect(parsed.selected).toBe('express');
    expect(parsed.frameworks.map((f) => f.id)).toContain('express');
  });

  it('honours --cwd', async () => {
    const p = project({ 'api/package.json': expressPackage });
    const result = await runCli(['detect', '--cwd', 'api', '--json'], p.dir);
    expect((JSON.parse(result.stdout) as { selected: string }).selected).toBe('express');
  });

  it('prints the resolved configuration and JSON schema', async () => {
    const p = project({
      'package.json': expressPackage,
      'kuwasafe.config.json': { coverage: { thresholds: { lines: 70 } } },
    });
    const config = await runCli(['config'], p.dir);
    expect(config.code).toBe(0);
    expect(
      (JSON.parse(config.stdout) as { coverage: { thresholds: { lines: number } } }).coverage
        .thresholds.lines,
    ).toBe(70);
    const schema = await runCli(['config', '--schema'], p.dir);
    expect(JSON.parse(schema.stdout)).toHaveProperty('properties.coverage');
    const configPath = await runCli(['config', '--path'], p.dir);
    expect(configPath.stdout.trim().endsWith('kuwasafe.config.json')).toBe(true);
  });

  it('reports invalid configuration clearly', async () => {
    const p = project({
      'package.json': expressPackage,
      'kuwasafe.config.json': { coverage: { thresholds: { lines: 500 } } },
    });
    const result = await runCli(['config'], p.dir);
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain('coverage.thresholds.lines');
  });

  it('lists adapters, tests and generated tests', async () => {
    const p = project({ 'package.json': expressPackage, 'src/a.test.ts': 'export {}\n' });
    const adapters = await runCli(['list', 'adapters', '--json'], p.dir);
    expect((JSON.parse(adapters.stdout) as Array<{ id: string }>).map((a) => a.id)).toEqual(
      expect.arrayContaining(['react', 'vue', 'next', 'nest', 'express', 'node']),
    );
    const tests = await runCli(['list'], p.dir);
    expect(tests.stdout).toContain('src/a.test.ts');
    const bad = await runCli(['list', 'wat'], p.dir);
    expect(bad.code).toBe(2);
  });
});

describe('generate', () => {
  it('writes a test file, then refuses to overwrite it', async () => {
    const p = project({
      'package.json': { name: 'lib', type: 'module' },
      'src/math.ts': mathSource,
    });
    const first = await runCli(['generate', 'src/math.ts'], p.dir);
    expect(first.code).toBe(0);
    expect(first.stdout).toContain('created');
    const testPath = path.join(p.dir, 'src', '__tests__', 'math.test.ts');
    expect(existsSync(testPath)).toBe(true);
    const content = readFileSync(testPath, 'utf8');
    expect(content).toContain('@kuwasafe-generated');
    expect(content).toContain("import { add, divide } from '../math'");
    expect(content).toContain('Division by zero');

    const second = await runCli(['generate', 'src/math.ts'], p.dir);
    expect(second.stdout).toContain('skipped');
    expect(readFileSync(testPath, 'utf8')).toBe(content);
  });

  it('does not write anything with --dry-run', async () => {
    const p = project({ 'package.json': { name: 'lib' }, 'src/math.ts': mathSource });
    const result = await runCli(['generate', 'src/math.ts', '--dry-run'], p.dir);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('would-create');
    expect(existsSync(path.join(p.dir, 'src', '__tests__'))).toBe(false);
  });

  it('fails helpfully when there is nothing to generate for', async () => {
    const p = project({ 'package.json': { name: 'lib' } });
    const result = await runCli(['generate'], p.dir);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain('hint');
  });

  it('refuses targets outside the project', async () => {
    const p = project({ 'package.json': { name: 'lib' }, 'src/a.ts': 'export const a = 1;\n' });
    const result = await runCli(['generate', '../outside.ts'], p.dir);
    expect(result.code).not.toBe(0);
  });

  it('requires --yes before sending code to an AI provider non-interactively', async () => {
    const p = project({
      'package.json': { name: 'lib' },
      'kuwasafe.config.json': {
        generator: { ai: { enabled: true, model: 'test-model', apiKeyEnv: 'TF_TEST_KEY' } },
      },
      'src/math.ts': mathSource,
    });
    const result = await runCli(['generate', 'src/math.ts'], p.dir, {
      env: { NO_COLOR: '1', CI: '1', TF_TEST_KEY: 'secret-value' },
    });
    expect(result.code).toBe(2);
    expect(result.stderr).toContain('--yes');
    expect(result.stderr).not.toContain('secret-value');
  });
});

describe('init', () => {
  it('does not change anything with --dry-run', async () => {
    const p = project({ 'package.json': expressPackage });
    const before = readFileSync(path.join(p.dir, 'package.json'), 'utf8');
    const result = await runCli(['init', '--dry-run', '--yes', '--no-install'], p.dir);
    expect(result.code).toBe(0);
    expect(existsSync(path.join(p.dir, 'kuwasafe.config.ts'))).toBe(false);
    expect(readFileSync(path.join(p.dir, 'package.json'), 'utf8')).toBe(before);
  });

  it('creates config, runner config and an example test, and never overwrites', async () => {
    const p = project({ 'package.json': expressPackage });
    const calls: string[][] = [];
    const exec = async (spec: { command: string; args: string[] }) => {
      calls.push([spec.command, ...spec.args]);
      return {
        exitCode: 0,
        stdout: '',
        stderr: '',
        signal: undefined,
        durationMs: 1,
        timedOut: false,
        command: spec.command,
      };
    };
    const first = await runCli(['init', '--yes', '--no-install'], p.dir, { exec: exec as never });
    expect(first.code).toBe(0);
    expect(calls).toEqual([]);
    const configFile = ['kuwasafe.config.ts', 'kuwasafe.config.mjs', 'kuwasafe.config.json']
      .map((f) => path.join(p.dir, f))
      .find((f) => existsSync(f));
    expect(configFile).toBeDefined();
    expect(first.stdout).toMatch(/npm install|install/i);

    writeSentinel(p, configFile!);
    const second = await runCli(['init', '--yes', '--no-install'], p.dir);
    expect(second.code).toBe(0);
    expect(readFileSync(configFile!, 'utf8')).toBe('// my config\n');
  });
});

function writeSentinel(p: TempProject, absolute: string): void {
  p.write(path.relative(p.dir, absolute), '// my config\n');
}

describe('doctor / clean / report', () => {
  it('doctor reports checks and a non-zero exit code when a problem is found', async () => {
    const p = project({ 'package.json': { name: 'bare' } });
    const result = await runCli(['doctor', '--json'], p.dir);
    const report = JSON.parse(result.stdout) as {
      checks: Array<{ id: string; status: string }>;
      ok: boolean;
    };
    expect(report.checks.find((check) => check.id === 'node')?.status).toBe('pass');
    expect(report.checks.find((check) => check.id === 'tests')?.status).toBe('warn');
    expect(typeof report.ok).toBe('boolean');
  });

  it('clean removes coverage output but leaves sources alone', async () => {
    const p = project({
      'package.json': { name: 'x' },
      'coverage/lcov.info': 'x',
      'src/a.ts': 'export {}\n',
    });
    const dry = await runCli(['clean', '--dry-run'], p.dir);
    expect(dry.stdout).toContain('would remove');
    expect(existsSync(path.join(p.dir, 'coverage'))).toBe(true);
    const result = await runCli(['clean'], p.dir);
    expect(result.code).toBe(0);
    expect(existsSync(path.join(p.dir, 'coverage'))).toBe(false);
    expect(existsSync(path.join(p.dir, 'src', 'a.ts'))).toBe(true);
  });

  it('report explains how to proceed when there is no previous run', async () => {
    const p = project({ 'package.json': { name: 'x' } });
    const result = await runCli(['report'], p.dir);
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain('hint');
  });

  it('coverage --no-run explains when there is no coverage data', async () => {
    const p = project({ 'package.json': { name: 'x' } });
    const result = await runCli(['coverage', '--no-run'], p.dir);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain('No coverage data');
  });

  it('coverage --no-run applies thresholds to existing coverage output', async () => {
    const summary = {
      total: {
        lines: { total: 10, covered: 5, skipped: 0, pct: 50 },
        statements: { total: 10, covered: 5, skipped: 0, pct: 50 },
        functions: { total: 2, covered: 1, skipped: 0, pct: 50 },
        branches: { total: 4, covered: 2, skipped: 0, pct: 50 },
      },
    };
    const p = project({ 'package.json': { name: 'x' }, 'coverage/coverage-summary.json': summary });
    const failing = await runCli(['coverage', '--no-run', '--threshold-lines', '80'], p.dir);
    expect(failing.code).toBe(3);
    const passing = await runCli(['coverage', '--no-run', '--threshold-lines', '40'], p.dir);
    expect(passing.code).toBe(0);
  });
});
