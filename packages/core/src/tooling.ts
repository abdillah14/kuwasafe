import path from 'node:path';
import type { RunnerId, KuwasafeConfig } from '@kuwasafe/config';
import type { FrameworkAdapter, TestEnvironment } from './adapter.js';
import { nodeFs, type ProjectFileSystem } from './fs.js';
import type { ProjectSnapshot } from './project.js';

const EXTENSIONS = ['ts', 'mts', 'cts', 'js', 'mjs', 'cjs'];
const VITEST_CONFIGS = EXTENSIONS.map((ext) => `vitest.config.${ext}`);
const VITEST_WORKSPACES = EXTENSIONS.map((ext) => `vitest.workspace.${ext}`);
const VITE_CONFIGS = EXTENSIONS.map((ext) => `vite.config.${ext}`);
const JEST_CONFIGS = [...EXTENSIONS, 'json'].map((ext) => `jest.config.${ext}`);

export interface ExistingRunner {
  id: RunnerId;
  /** The package is declared as a dependency. */
  declared: boolean;
  installedVersion?: string;
  /** Root-relative config file, when one exists. */
  configFile?: string;
}

export interface ExistingTooling {
  vitest: ExistingRunner;
  jest: ExistingRunner;
  coverageProviders: Array<'v8' | 'istanbul'>;
  kuwasafeConfig?: string;
  playwright: boolean;
}

/** Inspects which testing tools a project already uses, so kuwasafe can respect them. */
export async function inspectExistingTooling(project: ProjectSnapshot): Promise<ExistingTooling> {
  const vitestDep = project.dependencies.get('vitest');
  const jestDep = project.dependencies.get('jest');

  let vitestConfig = [...VITEST_CONFIGS, ...VITEST_WORKSPACES].find((name) =>
    project.rootEntries.includes(name),
  );
  if (!vitestConfig) {
    for (const name of VITE_CONFIGS) {
      if (!project.rootEntries.includes(name)) continue;
      const content = await project.readFile(name);
      if (content !== undefined && /\btest\s*:/.test(content)) {
        vitestConfig = name;
        break;
      }
    }
  }

  let jestConfig = JEST_CONFIGS.find((name) => project.rootEntries.includes(name));
  if (!jestConfig && project.packageJson && 'jest' in project.packageJson)
    jestConfig = 'package.json#jest';

  const coverageProviders: Array<'v8' | 'istanbul'> = [];
  if (project.hasDependency('@vitest/coverage-v8')) coverageProviders.push('v8');
  if (project.hasDependency('@vitest/coverage-istanbul')) coverageProviders.push('istanbul');

  const kuwasafeConfig = project.rootEntries.find((name) =>
    /^kuwasafe\.config\.[cm]?[jt]s$|^kuwasafe\.config\.json$/.test(name),
  );

  const vitest: ExistingRunner = { id: 'vitest', declared: Boolean(vitestDep) };
  if (vitestDep?.installedVersion) vitest.installedVersion = vitestDep.installedVersion;
  if (vitestConfig) vitest.configFile = vitestConfig;
  const jest: ExistingRunner = { id: 'jest', declared: Boolean(jestDep) };
  if (jestDep?.installedVersion) jest.installedVersion = jestDep.installedVersion;
  if (jestConfig) jest.configFile = jestConfig;

  const result: ExistingTooling = {
    vitest,
    jest,
    coverageProviders,
    playwright: project.hasDependency('@playwright/test'),
  };
  if (kuwasafeConfig) result.kuwasafeConfig = kuwasafeConfig;
  return result;
}

export interface RunnerResolution {
  runner: RunnerId;
  reason: string;
}

/** Chooses the runner: explicit configuration wins, then the project's existing tooling, then Vitest. */
export function resolveRunner(config: KuwasafeConfig, existing: ExistingTooling): RunnerResolution {
  if (config.runner !== 'auto') return { runner: config.runner, reason: 'set in configuration' };
  const hasVitest = existing.vitest.declared || Boolean(existing.vitest.configFile);
  const hasJest = existing.jest.declared || Boolean(existing.jest.configFile);
  if (hasVitest && !hasJest) return { runner: 'vitest', reason: 'project already uses Vitest' };
  if (hasJest && !hasVitest) return { runner: 'jest', reason: 'project already uses Jest' };
  if (hasVitest && hasJest) {
    if (existing.vitest.configFile && !existing.jest.configFile)
      return { runner: 'vitest', reason: 'Vitest config found alongside Jest dependency' };
    if (existing.jest.configFile && !existing.vitest.configFile)
      return { runner: 'jest', reason: 'Jest config found alongside Vitest dependency' };
    return {
      runner: 'vitest',
      reason: 'both Vitest and Jest are present; defaulting to Vitest (set "runner" to override)',
    };
  }
  return { runner: 'vitest', reason: 'recommended default (fast, TypeScript and ESM ready)' };
}

export function resolveEnvironment(
  config: KuwasafeConfig,
  adapter: FrameworkAdapter,
): TestEnvironment {
  return config.environment === 'auto' ? adapter.defaultEnvironment : config.environment;
}

export const DEFAULT_TEST_PATTERNS = [
  '**/*.{test,spec}.{js,jsx,ts,tsx,mjs,cjs,mts,cts}',
  '**/__tests__/**/*.{js,jsx,ts,tsx,mjs,cjs,mts,cts}',
];

export function testIncludePatterns(config: KuwasafeConfig): string[] {
  return config.include.length > 0 ? config.include : DEFAULT_TEST_PATTERNS;
}

/** Globs excluded from test discovery (config excludes, build output and the e2e directory). */
export function testExcludePatterns(config: KuwasafeConfig): string[] {
  const patterns = [
    '**/node_modules/**',
    '**/dist/**',
    '**/build/**',
    '**/coverage/**',
    '**/.next/**',
    '**/.git/**',
    '**/.kuwasafe/**',
    '**/kuwasafe-report/**',
    ...config.exclude,
  ];
  if (config.testing.e2e) patterns.push(`${config.e2e.directory.replace(/\/+$/, '')}/**`);
  return patterns;
}

/** Finds test files using the configured include/exclude globs. */
export async function discoverTestFiles(
  rootDir: string,
  config: KuwasafeConfig,
  fs: ProjectFileSystem = nodeFs,
): Promise<string[]> {
  return fs.glob(testIncludePatterns(config), {
    cwd: path.resolve(rootDir),
    ignore: testExcludePatterns(config),
  });
}
