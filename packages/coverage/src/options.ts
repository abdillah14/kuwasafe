import type { RunnerId, KuwasafeConfig } from '@kuwasafe/config';
import { DependencyError } from '@kuwasafe/core';

export type CoverageProviderId = 'v8' | 'istanbul';

export interface ProviderChoice {
  provider: CoverageProviderId;
  /** npm package the runner needs for this provider (Jest bundles its providers). */
  packageName?: string;
  reason: string;
}

const SOURCE_EXTENSIONS = 'ts,tsx,js,jsx,mjs,cjs,mts,cts,vue';

/** Picks the coverage provider: configuration first, then what is installed, then V8. */
export function resolveCoverageProvider(
  runner: RunnerId,
  configured: KuwasafeConfig['coverage']['provider'],
  installed: ReadonlyArray<CoverageProviderId>,
): ProviderChoice {
  const choose = (provider: CoverageProviderId, reason: string): ProviderChoice => ({
    provider,
    reason,
    ...(runner === 'vitest'
      ? { packageName: provider === 'v8' ? '@vitest/coverage-v8' : '@vitest/coverage-istanbul' }
      : {}),
  });
  if (configured !== 'auto') return choose(configured, 'set in configuration');
  if (runner === 'jest') return choose('istanbul', "Jest's default coverage provider");
  if (installed.includes('v8')) return choose('v8', '@vitest/coverage-v8 is installed');
  if (installed.includes('istanbul'))
    return choose('istanbul', '@vitest/coverage-istanbul is installed');
  return choose('v8', 'recommended default (fast, no instrumentation)');
}

/** Throws a helpful error when the Vitest coverage package for `choice` is not installed. */
export function assertCoverageProviderInstalled(
  choice: ProviderChoice,
  installed: ReadonlyArray<CoverageProviderId>,
): void {
  if (!choice.packageName || installed.includes(choice.provider)) return;
  throw new DependencyError(
    `Coverage provider "${choice.provider}" requires ${choice.packageName}, which is not installed.`,
    {
      hint: `Install it with: npm install --save-dev ${choice.packageName}  (or run "kuwasafe init")`,
    },
  );
}

/** Default coverage include globs: `src/` when it exists, otherwise every source file in the project. */
export function defaultCoverageInclude(rootEntries: readonly string[]): string[] {
  return rootEntries.includes('src')
    ? [`src/**/*.{${SOURCE_EXTENSIONS}}`]
    : [`**/*.{${SOURCE_EXTENSIONS}}`];
}

/** Configured exclusions plus build output that must never be counted. */
export function coverageExcludes(config: KuwasafeConfig): string[] {
  const always = [
    '**/coverage/**',
    '**/.next/**',
    '**/.kuwasafe/**',
    '**/kuwasafe-report/**',
    `${config.e2e.directory}/**`,
  ];
  return [...new Set([...config.coverage.exclude, ...always])];
}

export interface CoverageArgsInput {
  runner: RunnerId;
  config: KuwasafeConfig;
  provider: CoverageProviderId;
  include: string[];
  /** Overrides `config.coverage.reporters`. */
  reporters?: string[];
}

/** Reporters to request. `json-summary` is always included because Kuwasafe reads it. */
export function effectiveReporters(config: KuwasafeConfig, override?: string[]): string[] {
  const reporters = override && override.length > 0 ? override : [...config.coverage.reporters];
  return [...new Set([...reporters, 'json-summary'])];
}

/** Runner command-line flags that turn coverage on and configure it. */
export function coverageArgs(input: CoverageArgsInput): string[] {
  const { runner, config, provider } = input;
  const reporters = effectiveReporters(config, input.reporters);
  const excludes = coverageExcludes(config);
  const directory = config.coverage.directory;
  if (runner === 'vitest') {
    return [
      '--coverage.enabled=true',
      `--coverage.provider=${provider}`,
      `--coverage.reportsDirectory=${directory}`,
      '--coverage.reportOnFailure=true',
      ...reporters.map((r) => `--coverage.reporter=${r}`),
      ...input.include.map((glob) => `--coverage.include=${glob}`),
      ...excludes.map((glob) => `--coverage.exclude=${glob}`),
    ];
  }
  return [
    '--coverage',
    `--coverageProvider=${provider === 'v8' ? 'v8' : 'babel'}`,
    `--coverageDirectory=${directory}`,
    ...reporters.map((r) => `--coverageReporters=${r}`),
    ...input.include.map((glob) => `--collectCoverageFrom=${glob}`),
    ...excludes.map((glob) => `--collectCoverageFrom=!${glob}`),
  ];
}
