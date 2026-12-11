import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseConfig } from '@kuwasafe/config';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AdapterRegistry,
  UsageError,
  collectDependencies,
  createMemoryFs,
  detectPackageManager,
  detectProject,
  discoverTestFiles,
  inspectExistingTooling,
  isTestFile,
  majorOf,
  readPackageJson,
  resolveEnvironment,
  resolveInstalledVersion,
  resolveRunner,
  recommendedVersionsFor,
  RECOMMENDED_VERSIONS,
  MIN_NODE_VERSION,
  satisfiesRange,
  scanProject,
  type FrameworkAdapter,
} from '../src/index.js';

function stubAdapter(
  id: string,
  options: Partial<FrameworkAdapter> & { dep?: string; confidence?: number } = {},
): FrameworkAdapter {
  const { dep, confidence = 0.8, ...rest } = options;
  return {
    id,
    displayName: id.toUpperCase(),
    priority: 50,
    supportedRunners: ['vitest'],
    scaffoldRunners: ['vitest'],
    defaultEnvironment: 'node',
    limitations: [],
    detect: async (project) =>
      dep && project.hasDependency(dep)
        ? {
            confidence,
            evidence: [`${dep} dependency`],
            version: project.dependencies.get(dep)?.range,
          }
        : undefined,
    dependencies: () => [],
    runnerConfig: () => ({ environment: 'node', globals: true, plugins: [], setupFiles: [] }),
    scaffold: () => [],
    ...rest,
  };
}

const registry = (): AdapterRegistry =>
  new AdapterRegistry()
    .register(stubAdapter('alpha', { dep: 'alpha-lib', priority: 90 }))
    .register(stubAdapter('beta', { dep: 'beta-lib', priority: 60 }))
    .register(stubAdapter('weak', { dep: 'weak-lib', confidence: 0.3 }))
    .register(stubAdapter('generic', { fallback: true, priority: 1 }));

describe('AdapterRegistry', () => {
  it('registers, resolves aliases and rejects duplicates', () => {
    const reg = new AdapterRegistry().register(stubAdapter('node', { aliases: ['javascript'] }));
    expect(reg.get('javascript')?.id).toBe('node');
    expect(reg.require('node').id).toBe('node');
    expect(reg.ids()).toEqual(['node', 'javascript']);
    expect(() => reg.register(stubAdapter('node'))).toThrowError(UsageError);
    expect(() => reg.register(stubAdapter('other', { aliases: ['javascript'] }))).toThrowError(
      /alias/,
    );
    expect(() => reg.register(stubAdapter('Bad Id'))).toThrowError(/Invalid adapter id/);
    expect(() => reg.require('nope')).toThrowError(
      expect.objectContaining({ hint: 'Available frameworks: node, javascript' }),
    );
  });
});

describe('detection with an in-memory project', () => {
  it('detects several frameworks and orders them by priority', async () => {
    const fs = createMemoryFs({
      'package.json': JSON.stringify({
        name: 'multi',
        dependencies: { 'alpha-lib': '^1.0.0' },
        devDependencies: { 'beta-lib': '2.0.0', 'weak-lib': '1.0.0', typescript: '^5' },
      }),
      'src/index.ts': 'export {}',
      'tsconfig.json': '{}',
    });
    const report = await detectProject('/project', registry(), { fs });
    expect(report.frameworks.map((f) => f.id)).toEqual(['alpha', 'beta']);
    expect(report.primary?.id).toBe('alpha');
    expect(report.primary?.version).toBe('^1.0.0');
    expect(report.weakSignals.map((f) => f.id)).toEqual(['weak']);
    expect(report.language).toMatchObject({ typescript: true, primary: 'typescript' });
    expect(report.packageName).toBe('multi');
  });

  it('uses the fallback adapter when nothing else matches', async () => {
    const fs = createMemoryFs({
      'package.json': '{"name":"plain"}',
      'index.js': 'module.exports = 1',
    });
    const report = await detectProject('/project', registry(), { fs });
    expect(report.primary?.id).toBe('generic');
    expect(report.primary?.confidence).toBe(0.5);
    expect(report.language.primary).toBe('javascript');
  });

  it('reports nothing for a directory without package.json', async () => {
    const report = await detectProject('/project', registry(), {
      fs: createMemoryFs({ 'readme.md': '' }),
    });
    expect(report.frameworks).toEqual([]);
    expect(report.primary).toBeUndefined();
  });

  it('tolerates a malformed package.json with a helpful error', async () => {
    const fs = createMemoryFs({ 'package.json': '{ nope' });
    await expect(detectProject('/project', registry(), { fs })).rejects.toThrowError(
      /Could not parse/,
    );
  });

  it('detects npm workspaces and each package independently', async () => {
    const fs = createMemoryFs({
      'package.json': JSON.stringify({ name: 'root', workspaces: ['packages/*'] }),
      'packages/web/package.json': JSON.stringify({
        name: 'web',
        dependencies: { 'alpha-lib': '1' },
      }),
      'packages/api/package.json': JSON.stringify({
        name: 'api',
        dependencies: { 'beta-lib': '1' },
      }),
    });
    const report = await detectProject('/project', registry(), { fs });
    expect(report.workspace).toMatchObject({ isMonorepo: true, tool: 'npm' });
    expect(report.packages.map((p) => [p.name, p.report.primary?.id])).toEqual([
      ['api', 'beta'],
      ['web', 'alpha'],
    ]);
    const shallow = await detectProject('/project', registry(), { fs, includeWorkspaces: false });
    expect(shallow.packages).toEqual([]);
  });

  it('understands pnpm workspaces and object-style workspaces', async () => {
    const pnpm = createMemoryFs({
      'package.json': '{"name":"root"}',
      'pnpm-workspace.yaml': 'packages:\n  - \'apps/*\'\n  - "libs/*" # comment\nother: x\n',
      'apps/a/package.json': '{"name":"a"}',
      'libs/b/package.json': '{"name":"b"}',
    });
    const report = await detectProject('/project', registry(), { fs: pnpm });
    expect(report.workspace.tool).toBe('pnpm');
    expect(report.workspace.packages.map((p) => p.name).sort()).toEqual(['a', 'b']);

    const yarn = createMemoryFs({
      'package.json': JSON.stringify({ workspaces: { packages: ['pkgs/*', '!pkgs/skip'] } }),
      'yarn.lock': '',
      'pkgs/one/package.json': '{"name":"one"}',
      'pkgs/skip/package.json': '{"name":"skip"}',
    });
    const yarnReport = await detectProject('/project', registry(), {
      fs: yarn,
      includeWorkspaces: false,
    });
    expect(yarnReport.workspace.tool).toBe('yarn');
    expect(yarnReport.workspace.packages.map((p) => p.name)).toEqual(['one']);
  });
});

describe('project scanning on disk', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'tf-scan-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('resolves installed versions, package managers and source samples', async () => {
    writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({ name: 'p', dependencies: { left: '^1.0.0' }, packageManager: 'pnpm@9.0.0' }),
    );
    mkdirSync(path.join(dir, 'node_modules', 'left'), { recursive: true });
    writeFileSync(path.join(dir, 'node_modules', 'left', 'package.json'), '{"version":"1.2.3"}');
    mkdirSync(path.join(dir, 'src'));
    writeFileSync(path.join(dir, 'src', 'a.ts'), 'export const a = 1;');
    writeFileSync(path.join(dir, 'src', 'a.test.ts'), 'test');
    writeFileSync(path.join(dir, 'src', 'big.js'), 'x'.repeat(250_000));
    const project = await scanProject(dir);
    expect(project.dependencies.get('left')?.installedVersion).toBe('1.2.3');
    expect(project.packageManager).toBe('pnpm');
    expect(project.sourceFiles).toEqual(['src/a.test.ts', 'src/a.ts', 'src/big.js']);
    const samples = await project.sampleSources();
    expect(samples.map((s) => s.path)).toEqual(['src/a.ts']);
    expect(await project.sampleSources()).toBe(samples);
    expect(await project.readFile('src/a.ts')).toBe('export const a = 1;');
    expect(project.hasRootFile('package.json')).toBe(true);
    expect(await resolveInstalledVersion(project.fs, dir, 'nope')).toBeUndefined();
  });

  it('detects package managers from lockfiles', async () => {
    const mem = createMemoryFs({ 'yarn.lock': '' });
    expect(await detectPackageManager(mem, '/project')).toBe('yarn');
    expect(await detectPackageManager(createMemoryFs({ 'bun.lock': '' }), '/project')).toBe('bun');
    expect(await detectPackageManager(createMemoryFs({}), '/project')).toBe('npm');
  });

  it('caps the number of enumerated files', async () => {
    for (let i = 0; i < 5; i += 1) writeFileSync(path.join(dir, `f${i}.js`), '');
    const project = await scanProject(dir, { maxFiles: 3 });
    expect(project.sourceFiles).toHaveLength(3);
  });
});

describe('package.json helpers', () => {
  it('collects dependencies from every section', async () => {
    const pkg = await readPackageJson(
      createMemoryFs({
        'package.json': JSON.stringify({
          dependencies: { a: '1' },
          devDependencies: { a: '1', b: '2' },
          peerDependencies: { c: '3' },
        }),
      }),
      '/project',
    );
    const deps = collectDependencies(pkg);
    expect(deps.get('a')?.sections).toEqual(['dependencies', 'devDependencies']);
    expect([...deps.keys()]).toEqual(['a', 'b', 'c']);
    expect(collectDependencies(undefined).size).toBe(0);
  });

  it('rejects non-object package.json', async () => {
    await expect(
      readPackageJson(createMemoryFs({ 'package.json': '[]' }), '/project'),
    ).rejects.toThrowError(/Could not parse/);
  });

  it('compares versions', () => {
    expect(satisfiesRange('5.1.2', '^5.0.0')).toBe(true);
    expect(satisfiesRange('4.0.0', '^5.0.0')).toBe(false);
    expect(satisfiesRange('garbage', '^5.0.0')).toBe(false);
    expect(majorOf('^18.2.0')).toBe(18);
    expect(majorOf('latest')).toBeUndefined();
  });

  it('scaffolds tooling versions that run on the Node.js doing the work', () => {
    // Current Node.js gets the newest majors, including 24 and 26.
    for (const node of ['v22.12.0', 'v24.17.0', 'v26.0.0']) {
      expect(recommendedVersionsFor(node).vitest).toBe(RECOMMENDED_VERSIONS.vitest);
    }
    // jsdom 31 fails to load before Node.js 22.22.2 / 24.15, so 22.12 keeps Vitest 5 with jsdom 27.
    expect(recommendedVersionsFor('v22.12.0').vitest).toBe(RECOMMENDED_VERSIONS.vitest);
    expect(recommendedVersionsFor('v22.12.0').jsdom).toBe('^27.4.0');
    expect(recommendedVersionsFor('v22.22.2').jsdom).toBe(RECOMMENDED_VERSIONS.jsdom);
    expect(recommendedVersionsFor('v24.14.0').jsdom).toBe('^27.4.0');
    expect(recommendedVersionsFor('v24.15.0').jsdom).toBe(RECOMMENDED_VERSIONS.jsdom);
    // Vitest 5 and Vite 8 do not run on Node.js 20, so it gets Vitest 4 / Vite 7.
    expect(recommendedVersionsFor('v20.19.0').vitest).toBe('^4.1.0');
    expect(recommendedVersionsFor('v20.19.0')['@vitejs/plugin-react']).toBe('^5.2.0');
    // Node.js 18 (and older 20.x or 22.x) gets Vitest 2, which still supports it.
    for (const node of ['v18.19.0', 'v18.20.8', 'v20.18.0', 'v22.11.0']) {
      const versions = recommendedVersionsFor(node);
      expect(versions.vitest).toBe('^2.1.9');
      expect(versions['@vitest/coverage-v8']).toBe('^2.1.9');
      expect(versions.jsdom).toBe('^26.1.0');
      expect(versions['@nestjs/testing']).toBe('^10.4.0');
    }
    // Jest 30 supports Node.js 18.14+, so it is the same everywhere.
    expect(recommendedVersionsFor('v18.19.0').jest).toBe(RECOMMENDED_VERSIONS.jest);
    // Unparseable input falls back to the newest set rather than throwing.
    expect(recommendedVersionsFor('not-a-version').vitest).toBe(RECOMMENDED_VERSIONS.vitest);
    expect(MIN_NODE_VERSION).toBe('18.19.0');
  });
});

describe('existing tooling inspection', () => {
  const inspect = async (files: Record<string, string>) => {
    const project = await scanProject('/project', { fs: createMemoryFs(files) });
    return { project, tooling: await inspectExistingTooling(project) };
  };
  const config = parseConfig({});

  it('prefers existing Vitest, then existing Jest, then defaults to Vitest', async () => {
    const vitest = await inspect({
      'package.json': '{"devDependencies":{"vitest":"^3"}}',
      'vitest.config.ts': '',
    });
    expect(resolveRunner(config, vitest.tooling)).toMatchObject({
      runner: 'vitest',
      reason: 'project already uses Vitest',
    });
    const jest = await inspect({ 'package.json': '{"devDependencies":{"jest":"^29"},"jest":{}}' });
    expect(jest.tooling.jest.configFile).toBe('package.json#jest');
    expect(resolveRunner(config, jest.tooling).runner).toBe('jest');
    const none = await inspect({ 'package.json': '{}' });
    expect(resolveRunner(config, none.tooling).runner).toBe('vitest');
  });

  it('breaks ties using config files and honours explicit configuration', async () => {
    const both = await inspect({
      'package.json': '{"devDependencies":{"vitest":"1","jest":"1"}}',
      'jest.config.js': '',
    });
    expect(resolveRunner(config, both.tooling).runner).toBe('jest');
    const bothV = await inspect({
      'package.json': '{"devDependencies":{"vitest":"1","jest":"1"}}',
      'vitest.config.mts': '',
    });
    expect(resolveRunner(config, bothV.tooling).runner).toBe('vitest');
    const ambiguous = await inspect({
      'package.json': '{"devDependencies":{"vitest":"1","jest":"1"}}',
    });
    expect(resolveRunner(config, ambiguous.tooling).reason).toContain('defaulting to Vitest');
    expect(resolveRunner(parseConfig({ runner: 'jest' }), ambiguous.tooling)).toEqual({
      runner: 'jest',
      reason: 'set in configuration',
    });
  });

  it('finds vitest settings inside vite.config and coverage providers', async () => {
    const { tooling } = await inspect({
      'package.json': '{"devDependencies":{"@vitest/coverage-istanbul":"1"}}',
      'vite.config.ts': 'export default { test: { globals: true } }',
      'kuwasafe.config.ts': '',
    });
    expect(tooling.vitest.configFile).toBe('vite.config.ts');
    expect(tooling.coverageProviders).toEqual(['istanbul']);
    expect(tooling.kuwasafeConfig).toBe('kuwasafe.config.ts');
    const plainVite = await inspect({
      'package.json': '{}',
      'vite.config.ts': 'export default {}',
    });
    expect(plainVite.tooling.vitest.configFile).toBeUndefined();
  });

  it('resolves environment and discovers tests', async () => {
    const adapter = stubAdapter('x', { defaultEnvironment: 'jsdom' });
    expect(resolveEnvironment(config, adapter)).toBe('jsdom');
    expect(resolveEnvironment(parseConfig({ environment: 'node' }), adapter)).toBe('node');
    const fs = createMemoryFs({
      'src/a.test.ts': '',
      'src/__tests__/b.ts': '',
      'src/c.ts': '',
      'e2e/login.spec.ts': '',
      'node_modules/x/y.test.js': '',
    });
    expect(await discoverTestFiles('/project', config, fs)).toEqual([
      'e2e/login.spec.ts',
      'src/__tests__/b.ts',
      'src/a.test.ts',
    ]);
    expect(
      await discoverTestFiles('/project', parseConfig({ testing: { e2e: true } }), fs),
    ).toEqual(['src/__tests__/b.ts', 'src/a.test.ts']);
    expect(await discoverTestFiles('/project', parseConfig({ include: ['src/c.ts'] }), fs)).toEqual(
      ['src/c.ts'],
    );
    expect(isTestFile('a/b.spec.tsx')).toBe(true);
    expect(isTestFile('a/b.ts')).toBe(false);
  });
});
