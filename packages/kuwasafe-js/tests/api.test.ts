import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  createRegistry,
  defineConfig,
  detectProject,
  loadConfig,
  run,
  VERSION,
  type FrameworkAdapter,
} from '../src/index.js';

const tmpRoot = path.resolve(__dirname, '..', '..', '..', '.tmp-tests');
mkdirSync(tmpRoot, { recursive: true });
const dir = mkdtempSync(path.join(tmpRoot, 'api-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('public API of kuwasafe-js', () => {
  it('defineConfig returns its argument unchanged', () => {
    const config = { coverage: { enabled: true } };
    expect(defineConfig(config)).toBe(config);
  });

  it('exposes a version string', () => {
    expect(VERSION).toMatch(/^\d+\.\d+\.\d+|^0\.0\.0-dev$/);
  });

  it('detectProject reads a project without modifying it', async () => {
    writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({ name: 'api-fixture', dependencies: { express: '^5.0.0' } }),
    );
    const report = await detectProject({ cwd: dir });
    expect(report.frameworks.map((f) => f.id)).toContain('express');
  });

  it('loadConfig applies defaults and validates overrides', async () => {
    const loaded = await loadConfig({ cwd: dir, overrides: { coverage: { enabled: true } } });
    expect(loaded.config.coverage.enabled).toBe(true);
    expect(loaded.config.execution.retry).toBe(0);
    await expect(
      loadConfig({ cwd: dir, overrides: { execution: { retry: 99 } } }),
    ).rejects.toThrow();
  });

  it('run resolves with an exit code instead of exiting', async () => {
    const output: string[] = [];
    const code = await run(['--version'], { out: (text = '') => void output.push(text) });
    expect(code).toBe(0);
    expect(output.join('').trim()).toMatch(/^\d+\.\d+\.\d+|^0\.0\.0/);
  });

  it('createRegistry returns the built-in adapters and accepts custom ones', async () => {
    const registry = await createRegistry();
    expect(registry.ids()).toEqual(expect.arrayContaining(['react', 'vue', 'next', 'nest']));
    const custom: FrameworkAdapter = {
      id: 'custom-fw',
      displayName: 'Custom',
      priority: 1,
      supportedRunners: ['vitest'],
      scaffoldRunners: ['vitest'],
      defaultEnvironment: 'node',
      limitations: [],
      detect: async () => undefined,
      dependencies: () => [],
      runnerConfig: () => ({ environment: 'node', globals: true, plugins: [], setupFiles: [] }),
      scaffold: () => [],
    };
    registry.register(custom);
    expect(registry.get('custom-fw')).toBe(custom);
  });
});
