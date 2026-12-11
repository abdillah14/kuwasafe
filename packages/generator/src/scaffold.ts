import type { AdapterContext, DependencySpec, ImportSpec, ProjectSnapshot } from '@kuwasafe/core';
import { recommendedVersionsFor } from '@kuwasafe/core';
import type { RunnerId } from '@kuwasafe/config';
import { renderImportStatements } from './render.js';

/** Dependencies every adapter needs for the chosen runner and environment. */
export function runnerDependencies(ctx: AdapterContext): DependencySpec[] {
  const v = recommendedVersionsFor();
  const deps: DependencySpec[] = [];
  if (ctx.runner === 'vitest') {
    deps.push({ name: 'vitest', range: v.vitest, reason: 'test runner' });
    const provider =
      ctx.config.coverage.provider === 'istanbul'
        ? '@vitest/coverage-istanbul'
        : '@vitest/coverage-v8';
    deps.push({ name: provider, range: v[provider], reason: 'coverage provider' });
    if (ctx.environment === 'jsdom')
      deps.push({ name: 'jsdom', range: v.jsdom, reason: 'DOM environment' });
    if (ctx.environment === 'happy-dom')
      deps.push({ name: 'happy-dom', range: v['happy-dom'], reason: 'DOM environment' });
  } else {
    deps.push({ name: 'jest', range: v.jest, reason: 'test runner', runner: 'jest' });
    if (ctx.language === 'ts') {
      deps.push({
        name: 'ts-jest',
        range: v['ts-jest'],
        reason: 'TypeScript transform for Jest',
        runner: 'jest',
      });
      deps.push({
        name: '@types/jest',
        range: v['@types/jest'],
        reason: 'Jest type definitions',
        runner: 'jest',
      });
    }
    if (ctx.environment === 'jsdom') {
      deps.push({
        name: 'jest-environment-jsdom',
        range: v['jest-environment-jsdom'],
        reason: 'DOM environment',
        runner: 'jest',
      });
    }
  }
  return deps;
}

/** Whether generated tests should use `import` (ESM) or `require` (CommonJS). */
export function resolveModuleFormat(
  project: ProjectSnapshot,
  runner: RunnerId,
  language: 'ts' | 'js',
): 'esm' | 'cjs' {
  if (language === 'ts') return 'esm';
  if (project.packageJson?.type === 'module') return 'esm';
  return runner === 'jest' ? 'cjs' : 'esm';
}

export interface ExampleFileOptions {
  ctx: AdapterContext;
  /** Imports other than the runner's own. */
  imports: ImportSpec[];
  /** Names to import from `vitest` (ignored for Jest, which uses globals). */
  vitestNames: string[];
  body: string;
}

/** Wraps an example test body with runner-appropriate imports. */
export function exampleFile(options: ExampleFileOptions): string {
  const { ctx } = options;
  const moduleFormat = resolveModuleFormat(ctx.project, ctx.runner, ctx.language);
  const specs: ImportSpec[] = [];
  if (ctx.runner === 'vitest') specs.push({ from: 'vitest', named: options.vitestNames });
  specs.push(...options.imports);
  const imports = renderImportStatements(specs, {
    moduleFormat,
    language: ctx.language,
    runner: ctx.runner,
  });
  return `${imports}${imports ? '\n\n' : ''}${options.body.trim()}\n`;
}

/** `vi` or `jest`, depending on the runner. */
export function spyNs(runner: RunnerId): 'vi' | 'jest' {
  return runner === 'jest' ? 'jest' : 'vi';
}

/** Returns `typed` for TypeScript contexts and `plain` for JavaScript. */
export function lang(ctx: AdapterContext, typed: string, plain = ''): string {
  return ctx.language === 'ts' ? typed : plain;
}

export function testExt(ctx: AdapterContext, jsx = false): string {
  if (ctx.language === 'ts') return jsx ? 'tsx' : 'ts';
  return jsx ? 'jsx' : 'js';
}
