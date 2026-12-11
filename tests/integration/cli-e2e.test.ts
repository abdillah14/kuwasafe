import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createTempProject, runCli } from '../helpers/project';

/**
 * End-to-end: a real project directory, the real Vitest binary, no mocked execution.
 * Vitest and the V8 coverage provider resolve from the repository's node_modules.
 */
const project = createTempProject({
  'package.json': {
    name: 'e2e-lib',
    version: '1.0.0',
    type: 'module',
    devDependencies: { vitest: '*', '@vitest/coverage-v8': '*' },
  },
  'tsconfig.json': {
    compilerOptions: {
      target: 'ES2022',
      module: 'ESNext',
      moduleResolution: 'Bundler',
      strict: true,
    },
  },
  'src/math.ts': `export function add(a: number, b: number): number {
  return a + b;
}

export function divide(a: number, b: number): number {
  if (b === 0) throw new Error('Division by zero');
  return a / b;
}

export function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}
`,
});
afterAll(() => project.cleanup());

describe('init → generate → test → coverage → report', () => {
  it('init creates a working Vitest setup without touching the network', async () => {
    const result = await runCli(
      ['init', '--yes', '--no-install', '--no-scripts', '--no-gitignore', '--runner', 'vitest'],
      project.dir,
    );
    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(existsSync(path.join(project.dir, 'vitest.config.ts'))).toBe(true);
  }, 60_000);

  it('generate produces tests that pass', async () => {
    const generated = await runCli(['generate', 'src/math.ts'], project.dir);
    expect(generated.code).toBe(0);
    const testFile = path.join(project.dir, 'src', '__tests__', 'math.test.ts');
    expect(existsSync(testFile)).toBe(true);

    const run = await runCli(['test', '--json'], project.dir);
    const report = JSON.parse(run.stdout) as {
      run: { stats: { failed: number; passed: number; tests: number }; runner: string };
    };
    expect(run.code, run.stderr).toBe(0);
    expect(report.run.runner).toBe('vitest');
    expect(report.run.stats.failed).toBe(0);
    expect(report.run.stats.passed).toBeGreaterThan(0);
  }, 120_000);

  it('generate --verify runs the new tests and turns wrong ones into todos', async () => {
    // `copy` aliases `items`, so the evaluator's "items stays empty" assumption is wrong at run time.
    project.write(
      'src/alias.ts',
      `export function describeItems(items: number[]): string {
  const copy = items;
  copy.push(1);
  if (items.length === 0) return 'empty';
  return 'has items';
}

export function parity(n: number): string {
  if (n % 2 === 0) return 'even';
  return 'odd';
}
`,
    );
    const generated = await runCli(['generate', 'src/alias.ts', '--verify'], project.dir);
    expect(generated.code, generated.stderr + generated.stdout).toBe(0);
    expect(generated.stdout).toContain('Verification');
    expect(generated.stdout).toMatch(/turned into it\.todo/);
    const testFile = path.join(project.dir, 'src', '__tests__', 'alias.test.ts');
    const source = readFileSync(testFile, 'utf8');
    expect(source).toContain(`it.todo("describeItems() returns 'empty' when items.length === 0");`);
    expect(source).toContain('failed when it was run');
    expect(source).toContain("parity() returns 'even' when n % 2 === 0");

    const run = await runCli(['test', 'src/__tests__/alias.test.ts', '--json'], project.dir);
    const report = JSON.parse(run.stdout) as { run: { stats: { failed: number; passed: number } } };
    expect(run.code, run.stderr).toBe(0);
    expect(report.run.stats.failed).toBe(0);
    expect(report.run.stats.passed).toBeGreaterThan(0);
  }, 180_000);

  it('generate --no-edge-cases keeps the old smoke-level output', async () => {
    const generated = await runCli(
      ['generate', 'src/math.ts', '--no-edge-cases', '--overwrite', '--dry-run', '--json'],
      project.dir,
    );
    expect(generated.code, generated.stderr).toBe(0);
    const items = JSON.parse(generated.stdout) as Array<{ status: string; todos: number }>;
    expect(items[0]?.status).toBe('would-overwrite');
    expect(items[0]?.todos).toBeGreaterThan(0);
  }, 60_000);

  it('test fails with exit code 1 when a test fails', async () => {
    project.write(
      'src/broken.test.ts',
      `import { expect, it } from 'vitest';\nit('fails on purpose', () => { expect(1).toBe(2); });\n`,
    );
    const run = await runCli(['test', 'src/broken.test.ts'], project.dir);
    expect(run.code).toBe(1);
    project.write(
      'src/broken.test.ts',
      `import { expect, it } from 'vitest';\nit('passes', () => { expect(1).toBe(1); });\n`,
    );
  }, 120_000);

  it('test with a filter selects by name', async () => {
    const run = await runCli(['test', '--filter', 'passes', '--json'], project.dir);
    const report = JSON.parse(run.stdout) as { run: { stats: { tests: number } } };
    expect(run.code, run.stderr).toBe(0);
    expect(report.run.stats.tests).toBeGreaterThanOrEqual(1);
  }, 120_000);

  it('test --rerun-failed finds flaky tests; kuwasafe flaky lists them from the history', async () => {
    // Fails on the first attempt (leaving a marker behind) and passes on every later one.
    const marker = path.join(project.dir, 'src', 'flaky.marker');
    project.write(
      'src/flaky.test.ts',
      `import { existsSync, writeFileSync } from 'node:fs';
import { it } from 'vitest';
const marker = new URL('./flaky.marker', import.meta.url);
it('passes only on the second attempt', () => {
  if (!existsSync(marker)) {
    writeFileSync(marker, '1');
    throw new Error('first attempt fails');
  }
});
`,
    );
    const target = 'src/flaky.test.ts';
    try {
      // Without re-runs the failure stands.
      rmSync(marker, { force: true });
      const plain = await runCli(['test', target], project.dir);
      expect(plain.code).toBe(1);

      rmSync(marker, { force: true });
      const rerun = await runCli(['test', target, '--rerun-failed', '--json'], project.dir);
      expect(rerun.code, rerun.stderr).toBe(0);
      expect(rerun.stderr).toContain('Re-running 1 test file');
      const report = JSON.parse(rerun.stdout) as {
        run: { success: boolean; stats: { failed: number; passed: number; flaky?: number } };
        flaky?: { tests: Array<{ name: string; verdict: string }> };
      };
      expect(report.run.success).toBe(true);
      expect(report.run.stats).toMatchObject({ failed: 0, passed: 1, flaky: 1 });
      expect(report.flaky?.tests).toMatchObject([
        { name: 'passes only on the second attempt', verdict: 'confirmed' },
      ]);

      // The terminal report and the history agree.
      rmSync(marker, { force: true });
      const text = await runCli(['test', target, '--rerun-failed'], project.dir);
      expect(text.code, text.stderr).toBe(0);
      expect(text.stdout).toContain('Flaky tests (1 confirmed)');
      expect(text.stdout).toContain('All tests passed, but 1 was flaky');
      const listed = await runCli(['flaky', '--json'], project.dir);
      expect(listed.code, listed.stderr).toBe(0);
      expect(JSON.parse(listed.stdout)).toMatchObject({
        tests: [{ name: 'passes only on the second attempt', verdict: 'confirmed' }],
      });
      expect((await runCli(['flaky', '--fail'], project.dir)).code).toBe(1);

      // --fail-on-flaky turns a flaky pass into a failing exit code.
      rmSync(marker, { force: true });
      const strict = await runCli(
        ['test', target, '--rerun-failed', '--fail-on-flaky'],
        project.dir,
      );
      expect(strict.code).toBe(1);
      expect(strict.stderr).toContain('flaky');
      expect(strict.stdout).toContain('flaky');
    } finally {
      // Leave a plain passing file behind so later tests in this project are unaffected.
      rmSync(marker, { force: true });
      project.write(
        'src/flaky.test.ts',
        `import { expect, it } from 'vitest';\nit('is stable now', () => { expect(1).toBe(1); });\n`,
      );
    }
  }, 240_000);

  it('coverage collects data and enforces thresholds with exit code 3', async () => {
    // The generated tests alone cover everything; add a deliberately half-tested module so 100% is unreachable.
    project.write(
      'src/partial.ts',
      'export function sign(n: number): number {\n  if (n > 0) {\n    return 1;\n  }\n  return -1;\n}\n',
    );
    project.write(
      'src/partial.test.ts',
      `import { expect, it } from 'vitest';\nimport { sign } from './partial';\nit('is positive', () => { expect(sign(5)).toBe(1); });\n`,
    );
    const passing = await runCli(['coverage', '--threshold-lines', '1'], project.dir);
    expect(passing.code, passing.stderr + passing.stdout).toBe(0);
    expect(existsSync(path.join(project.dir, 'coverage', 'coverage-summary.json'))).toBe(true);
    expect(passing.stdout).toMatch(/Lines/i);

    const failing = await runCli(
      ['coverage', '--threshold-lines', '100', '--threshold-branches', '100'],
      project.dir,
    );
    expect(failing.code, failing.stderr).toBe(3);
    expect(failing.stderr + failing.stdout).toMatch(/threshold/i);
    const impossible = await runCli(
      ['coverage', '--no-run', '--threshold-lines', '100.0', '--per-file'],
      project.dir,
    );
    expect(impossible.code).toBe(3);
  }, 240_000);

  it('report writes HTML, JSON and JUnit files from the last run', async () => {
    const result = await runCli(['report', '--format', 'html,json,junit'], project.dir);
    expect(result.code, result.stderr).toBe(0);
    const dir = path.join(project.dir, 'kuwasafe-report');
    const files = ['index.html', 'report.json', 'junit.xml'].map((f) => path.join(dir, f));
    for (const file of files) expect(existsSync(file), file).toBe(true);
    expect(readFileSync(files[0]!, 'utf8')).toContain('<!doctype html>');
    expect(readFileSync(files[2]!, 'utf8')).toContain('<testsuites');
  }, 60_000);

  it('doctor is green for the configured project', async () => {
    const result = await runCli(['doctor', '--json'], project.dir);
    const report = JSON.parse(result.stdout) as {
      ok: boolean;
      checks: Array<{ id: string; status: string }>;
    };
    expect(report.ok).toBe(true);
    expect(report.checks.find((c) => c.id === 'runner')?.status).toBe('pass');
  }, 60_000);
});
