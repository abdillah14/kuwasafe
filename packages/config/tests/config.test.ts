import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ConfigError,
  configToJson,
  deepMerge,
  defineConfig,
  findConfigFile,
  loadConfig,
  parseConfig,
  renderConfigFile,
} from '../src/index.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'tf-config-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('parseConfig', () => {
  it('applies sensible defaults', () => {
    const config = parseConfig({});
    expect(config.framework).toBe('auto');
    expect(config.runner).toBe('auto');
    expect(config.coverage.enabled).toBe(false);
    expect(config.coverage.reporters).toContain('json-summary');
    expect(config.generator.overwrite).toBe(false);
    expect(config.generator.outputDirectory).toBe('__tests__');
    expect(config.generator.ai.enabled).toBe(false);
    expect(config.generator.edgeCases).toBe(true);
    expect(parseConfig({ generator: { edgeCases: false } }).generator.edgeCases).toBe(false);
    expect(config.execution.retry).toBe(0);
    expect(config.execution.rerunFailed).toBe(0);
    expect(config.execution.failOnFlaky).toBe(false);
  });

  it('validates the flaky test settings', () => {
    const config = parseConfig({ execution: { rerunFailed: 2, failOnFlaky: true } });
    expect(config.execution.rerunFailed).toBe(2);
    expect(config.execution.failOnFlaky).toBe(true);
    expect(() => parseConfig({ execution: { rerunFailed: 6 } })).toThrow();
    expect(() => parseConfig({ execution: { rerunFailed: -1 } })).toThrow();
    expect(() => parseConfig({ execution: { rerunFailed: 1.5 } })).toThrow();
  });

  it('accepts the documented example configuration', () => {
    const config = parseConfig({
      framework: 'react',
      runner: 'vitest',
      environment: 'jsdom',
      coverage: {
        enabled: true,
        provider: 'v8',
        thresholds: { lines: 80, branches: 75, functions: 80, statements: 80 },
      },
      testing: { e2e: false },
      generator: { overwrite: false, outputDirectory: '__tests__' },
    });
    expect(config.coverage.thresholds).toEqual({
      lines: 80,
      branches: 75,
      functions: 80,
      statements: 80,
    });
    expect(config.environment).toBe('jsdom');
  });

  it('rejects unknown keys with a readable message', () => {
    expect(() => parseConfig({ framwork: 'react' })).toThrowError(ConfigError);
    try {
      parseConfig({ framwork: 'react' });
    } catch (error) {
      expect((error as ConfigError).message).toContain('framwork');
      expect((error as ConfigError).exitCode).toBe(2);
    }
  });

  it('rejects out-of-range thresholds and invalid runners', () => {
    expect(() => parseConfig({ coverage: { thresholds: { lines: 120 } } })).toThrowError(
      /between 0 and 100/,
    );
    expect(() => parseConfig({ runner: 'mocha' })).toThrowError(ConfigError);
  });

  it('refuses API keys inside configuration files', () => {
    expect(() => parseConfig({ generator: { ai: { apiKey: 'sk-secret' } } })).toThrowError(
      ConfigError,
    );
  });

  it('validates the AI environment variable name', () => {
    expect(() => parseConfig({ generator: { ai: { apiKeyEnv: 'not valid' } } })).toThrowError(
      ConfigError,
    );
  });

  it('does not leak shared default instances between parses', () => {
    const a = parseConfig({});
    a.coverage.exclude.push('mutated');
    expect(parseConfig({}).coverage.exclude).not.toContain('mutated');
  });
});

describe('loadConfig', () => {
  it('returns defaults when no file exists', async () => {
    const loaded = await loadConfig(dir);
    expect(loaded.source).toBe('defaults');
    expect(loaded.filePath).toBeUndefined();
  });

  it('loads a TypeScript config file', async () => {
    writeFileSync(
      path.join(dir, 'kuwasafe.config.ts'),
      `export default { framework: 'vue', coverage: { enabled: true } } as const;\n`,
    );
    const loaded = await loadConfig(dir);
    expect(loaded.source).toBe('file');
    expect(loaded.config.framework).toBe('vue');
    expect(loaded.config.coverage.enabled).toBe(true);
  });

  it('loads .mjs and .js (ESM syntax) config files', async () => {
    writeFileSync(path.join(dir, 'kuwasafe.config.mjs'), `export default { runner: 'jest' };\n`);
    expect((await loadConfig(dir)).config.runner).toBe('jest');
  });

  it('loads .cjs config files', async () => {
    writeFileSync(
      path.join(dir, 'kuwasafe.config.cjs'),
      `module.exports = { environment: 'node' };\n`,
    );
    expect((await loadConfig(dir)).config.environment).toBe('node');
  });

  it('loads JSON config files and package.json "kuwasafe" keys', async () => {
    writeFileSync(path.join(dir, 'kuwasafe.config.json'), JSON.stringify({ framework: 'express' }));
    expect((await loadConfig(dir)).config.framework).toBe('express');
    rmSync(path.join(dir, 'kuwasafe.config.json'));
    writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({ name: 'x', kuwasafe: { framework: 'node' } }),
    );
    const loaded = await loadConfig(dir);
    expect(loaded.source).toBe('package.json');
    expect(loaded.config.framework).toBe('node');
  });

  it('supports function exports', async () => {
    writeFileSync(
      path.join(dir, 'kuwasafe.config.mjs'),
      `export default () => ({ framework: 'next' });\n`,
    );
    expect((await loadConfig(dir)).config.framework).toBe('next');
  });

  it('prefers .ts over other formats', () => {
    writeFileSync(path.join(dir, 'kuwasafe.config.js'), 'export default {}');
    writeFileSync(path.join(dir, 'kuwasafe.config.ts'), 'export default {}');
    expect(path.basename(findConfigFile(dir) ?? '')).toBe('kuwasafe.config.ts');
  });

  it('reports syntax errors with the file name', async () => {
    writeFileSync(path.join(dir, 'kuwasafe.config.mjs'), 'export default {');
    await expect(loadConfig(dir)).rejects.toThrowError(/kuwasafe\.config\.mjs/);
  });

  it('reports invalid JSON', async () => {
    writeFileSync(path.join(dir, 'kuwasafe.config.json'), '{ nope');
    await expect(loadConfig(dir)).rejects.toThrowError(/JSON/);
  });

  it('rejects non-object exports', async () => {
    writeFileSync(path.join(dir, 'kuwasafe.config.mjs'), 'export default 42;');
    await expect(loadConfig(dir)).rejects.toThrowError(/must export an object/);
  });

  it('fails for a missing explicit config path', async () => {
    await expect(loadConfig(dir, { configPath: 'nope.ts' })).rejects.toThrowError(/not found/);
  });

  it('applies overrides on top of the file and validates the result', async () => {
    writeFileSync(
      path.join(dir, 'kuwasafe.config.json'),
      JSON.stringify({ coverage: { enabled: false, provider: 'v8' } }),
    );
    const loaded = await loadConfig(dir, { overrides: { coverage: { enabled: true } } });
    expect(loaded.config.coverage.enabled).toBe(true);
    expect(loaded.config.coverage.provider).toBe('v8');
    await expect(loadConfig(dir, { overrides: { runner: 'bogus' as never } })).rejects.toThrowError(
      ConfigError,
    );
  });
});

describe('helpers', () => {
  it('defineConfig is an identity function', () => {
    const input = { framework: 'react' } as const;
    expect(defineConfig(input)).toBe(input);
  });

  it('deepMerge merges objects and replaces arrays', () => {
    expect(deepMerge({ a: { b: 1, c: [1] }, d: 1 }, { a: { c: [2] }, d: undefined })).toEqual({
      a: { b: 1, c: [2] },
      d: 1,
    });
  });

  it('renders a config file that round-trips through the loader', async () => {
    const source = renderConfigFile({
      framework: 'react',
      coverage: { exclude: ["it's/**"], thresholds: { lines: 80 } },
    });
    expect(source).toContain("import { defineConfig } from 'kuwasafe-js';");
    writeFileSync(
      path.join(dir, 'kuwasafe.config.mjs'),
      source.replace(
        "import { defineConfig } from 'kuwasafe-js';\n",
        'const defineConfig = (c) => c;\n',
      ),
    );
    const loaded = await loadConfig(dir);
    expect(loaded.config.coverage.exclude).toEqual(["it's/**"]);
    expect(loaded.config.coverage.thresholds.lines).toBe(80);
  });

  it('serialises the resolved config', () => {
    expect(JSON.parse(configToJson(parseConfig({})))).toHaveProperty(
      'coverage.directory',
      'coverage',
    );
  });
});
