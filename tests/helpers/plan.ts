import { parseConfig, type RunnerId } from '@kuwasafe/config';
import type { FrameworkAdapter, TestPlan } from '@kuwasafe/core';
import {
  analyzeSource,
  importPathBetween,
  renderTestPlan,
  testFilePathFor,
} from '@kuwasafe/generator';

export interface PlanResult {
  plan: TestPlan | undefined;
  code: string;
  testPath: string;
}

/** Runs the analyzer, an adapter's planner and the renderer on an in-memory source file. */
export function planFor(
  adapter: FrameworkAdapter,
  file: string,
  source: string,
  options: {
    runner?: RunnerId;
    typescript?: boolean;
    config?: Parameters<typeof parseConfig>[0];
  } = {},
): PlanResult {
  const runner = options.runner ?? 'vitest';
  const typescript = options.typescript ?? /\.(?:tsx?|vue)$/.test(file);
  const config = parseConfig(options.config ?? {});
  const module = analyzeSource(`/project/${file}`, file, source);
  const testPath = testFilePathFor(file, {
    outputDirectory: config.generator.outputDirectory,
    placement: config.generator.placement,
    typescript,
  });
  const context = {
    runner,
    language: typescript ? ('ts' as const) : ('js' as const),
    moduleFormat: 'esm' as const,
    importPath: importPathBetween(testPath, file),
    config,
    detected: [adapter.id],
  };
  const plan = adapter.generator?.plan(module, context);
  const code = plan
    ? renderTestPlan(plan, {
        runner,
        style: 'bdd',
        language: context.language,
        moduleFormat: 'esm',
        sourcePath: file,
      })
    : '';
  return { plan, code, testPath };
}
