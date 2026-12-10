import path from 'node:path';
import type { RunnerId, KuwasafeConfig } from '@kuwasafe/config';
import {
  GenerationError,
  SOURCE_EXTENSIONS,
  SafeWriter,
  UsageError,
  discoverTestFiles,
  isTestFile,
  relativeTo,
  resolveInside,
  type FrameworkAdapter,
  type GenerationContext,
  type Logger,
  type ModuleAnalysis,
  type ProjectFileSystem,
  type TestPlan,
  type WriteStatus,
} from '@kuwasafe/core';
import type { AiProvider } from './ai.js';
import { baseName, importPathBetween, testFilePathFor } from './naming.js';
import { GENERATED_MARKER, isGeneratedContent, renderTestPlan } from './render.js';

export type GenerateStatus =
  WriteStatus | 'skipped-existing-test' | 'skipped-not-testable' | 'failed';

export interface GeneratedItem {
  /** Project-relative source path. */
  source: string;
  /** Project-relative test path (when one was determined). */
  testPath?: string;
  status: GenerateStatus;
  reason?: string;
  adapterId?: string;
  /** Number of concrete tests and todo placeholders in the generated file. */
  tests: number;
  todos: number;
  notes: string[];
  warnings: string[];
  /** Set by `generate --verify`: what happened when the generated tests were run. */
  verification?: GenerationVerification;
}

export interface GenerationVerification {
  /** Generated tests that passed (after any demotion). */
  passed: number;
  /** Tests that failed against the real code and were turned into `it.todo`. */
  demoted: Array<{ title: string; reason: string }>;
  /** The generated file could not be verified (for example it failed to load). */
  error?: string;
}

/**
 * Tests to turn into `it.todo`, by project-relative test path then by test title. Used by
 * `generate --verify` so a wrong generated assertion never ships as a failing test.
 */
export type DemotionMap = ReadonlyMap<string, ReadonlyMap<string, string>>;

function demoteCases(suites: TestPlan['suites'], reasons: ReadonlyMap<string, string>): void {
  for (const suite of suites) {
    suite.cases = suite.cases.map((testCase) => {
      // Flat style prefixes the suite name, so also accept names that merely end with the title.
      let reason = reasons.get(testCase.title);
      if (reason === undefined) {
        for (const [name, text] of reasons) {
          if (name.endsWith(` ${testCase.title}`)) reason = text;
        }
      }
      if (reason === undefined || testCase.todo) return testCase;
      return {
        title: testCase.title,
        todo: true,
        review: [
          'This generated test failed when it was run, so it was turned into a todo (generate --verify).',
          `Failure: ${reason}`,
          'Decide whether the code or the expectation is wrong, then write the test by hand.',
        ].join('\n'),
      };
    });
    if (suite.suites) demoteCases(suite.suites, reasons);
  }
}

export interface GenerateOptions {
  /** Tests that failed verification and must be rendered as todos. */
  demote?: DemotionMap;
  rootDir: string;
  fs: ProjectFileSystem;
  /** Source files or directories, relative to `rootDir`. */
  targets: string[];
  config: KuwasafeConfig;
  runner: RunnerId;
  /** Adapters to consult in order; the first that returns a plan wins. */
  adapters: FrameworkAdapter[];
  detectedIds: string[];
  /** Language for newly created test files. */
  typescript: boolean;
  moduleFormat: 'esm' | 'cjs';
  dryRun?: boolean;
  overwrite?: boolean;
  style?: 'bdd' | 'flat';
  ai?: AiProvider;
  logger?: Logger;
  signal?: AbortSignal;
}

const SOURCE_EXT = new RegExp(`\\.(?:${SOURCE_EXTENSIONS.join('|')})$`);
const NON_TARGET =
  /(?:\.d\.ts$|\.config\.[cm]?[jt]s$|\.stories\.[jt]sx?$|(?:^|\/)__mocks__\/|(?:^|\/)__tests__\/|\.test\.|\.spec\.)/;

async function expandTargets(options: GenerateOptions): Promise<string[]> {
  const files = new Set<string>();
  for (const target of options.targets) {
    const absolute = resolveInside(options.rootDir, target, 'generate target');
    if (await options.fs.isDirectory(absolute)) {
      const found = await options.fs.glob(`**/*.{${SOURCE_EXTENSIONS.join(',')}}`, {
        cwd: absolute,
      });
      for (const file of found) {
        const rel = relativeTo(options.rootDir, path.join(absolute, file));
        if (!NON_TARGET.test(rel) && !isTestFile(rel)) files.add(rel);
      }
    } else if (await options.fs.exists(absolute)) {
      if (!SOURCE_EXT.test(absolute)) {
        throw new UsageError(
          `"${target}" is not a supported source file (${SOURCE_EXTENSIONS.join(', ')}).`,
        );
      }
      files.add(relativeTo(options.rootDir, absolute));
    } else {
      throw new UsageError(`Target not found: ${target}`);
    }
  }
  return [...files].sort();
}

function countPlan(plan: TestPlan): { tests: number; todos: number } {
  let tests = 0;
  let todos = 0;
  const walk = (suites: TestPlan['suites']): void => {
    for (const suite of suites) {
      for (const testCase of suite.cases) {
        if (testCase.todo || !testCase.body) todos += 1;
        else tests += 1;
      }
      walk(suite.suites ?? []);
    }
  };
  walk(plan.suites);
  return { tests, todos };
}

function ensureGeneratedHeader(code: string, sourcePath: string): string {
  if (isGeneratedContent(code)) return code;
  return `/**\n * ${GENERATED_MARKER}\n * NEEDS HUMAN REVIEW: generated by kuwasafe JS from ${sourcePath} with AI assistance.\n */\n${code}\n`;
}

/** Generates test files for the given targets. Existing tests are never replaced unless `overwrite` is set. */
export async function generateTests(options: GenerateOptions): Promise<GeneratedItem[]> {
  const { analyzeFile } = await import('./analyzer.js');
  const log = options.logger;
  const writer = new SafeWriter({
    rootDir: options.rootDir,
    fs: options.fs,
    dryRun: options.dryRun ?? false,
  });
  const sources = await expandTargets(options);
  if (sources.length === 0) throw new UsageError('No source files found for the given targets.');

  const existingTests = await discoverTestFiles(options.rootDir, options.config, options.fs);
  const existingByBase = new Map<string, string[]>();
  for (const file of existingTests) {
    const key = baseName(file).replace(/\.(test|spec)$/, '');
    existingByBase.set(key, [...(existingByBase.get(key) ?? []), file]);
  }

  const overwrite = options.overwrite ?? options.config.generator.overwrite;
  const style = options.style ?? options.config.generator.style;
  const items: GeneratedItem[] = [];

  for (const source of sources) {
    if (options.signal?.aborted) break;
    const item: GeneratedItem = {
      source,
      status: 'skipped-not-testable',
      tests: 0,
      todos: 0,
      notes: [],
      warnings: [],
    };
    items.push(item);
    try {
      const absolute = path.join(options.rootDir, source);
      const testPath = testFilePathFor(source, {
        outputDirectory: options.config.generator.outputDirectory,
        placement: options.config.generator.placement,
        typescript: options.typescript,
      });
      item.testPath = testPath;

      const existing = existingByBase.get(baseName(source)) ?? [];
      const targetExists = await options.fs.exists(path.join(options.rootDir, testPath));
      if (existing.length > 0 && !overwrite) {
        item.status = 'skipped-existing-test';
        item.reason = `existing test found: ${existing.join(', ')}`;
        continue;
      }
      if (targetExists && !overwrite) {
        item.status = 'skipped-exists';
        item.reason = 'target test file already exists (use --overwrite to replace it)';
        continue;
      }

      const module: ModuleAnalysis = await analyzeFile(absolute, {
        rootDir: options.rootDir,
        readFile: (file) => options.fs.readFile(file),
      });
      for (const diagnostic of module.diagnostics) item.warnings.push(`syntax: ${diagnostic}`);

      const context: GenerationContext = {
        runner: options.runner,
        language: options.typescript ? 'ts' : 'js',
        moduleFormat: options.moduleFormat,
        importPath: importPathBetween(testPath, source),
        config: options.config,
        detected: options.detectedIds,
      };

      let plan: TestPlan | undefined;
      for (const adapter of options.adapters) {
        plan = adapter.generator?.plan(module, context);
        if (plan && plan.suites.length > 0) break;
        plan = undefined;
      }
      if (!plan) {
        item.reason =
          module.exports.length === 0 ? 'no exports found' : 'no testable exports recognised';
        continue;
      }

      const demotions = options.demote?.get(testPath);
      if (demotions) demoteCases(plan.suites, demotions);

      item.adapterId = plan.adapterId;
      item.notes = plan.notes;
      const counts = countPlan(plan);
      item.tests = counts.tests;
      item.todos = counts.todos;

      const renderOptions = {
        runner: options.runner,
        style,
        language: context.language,
        moduleFormat: options.moduleFormat,
        sourcePath: source,
      } as const;
      let code = renderTestPlan(plan, renderOptions);

      if (options.ai) {
        try {
          const improved = await options.ai.complete(
            {
              sourcePath: source,
              source: module.source,
              scaffold: code,
              runner: options.runner,
              framework: plan.adapterId,
              language: context.language,
              importPath: context.importPath,
            },
            options.signal,
          );
          code = ensureGeneratedHeader(improved, source);
          item.notes = [
            ...item.notes,
            `AI-assisted by provider "${options.ai.name}"; review carefully.`,
          ];
        } catch (error) {
          item.warnings.push(
            `AI generation failed, using the deterministic output: ${(error as Error).message}`,
          );
        }
      }

      const written = await writer.write(testPath, code, { overwrite: overwrite && targetExists });
      item.status = written.status;
      if (written.status === 'skipped-exists')
        item.reason = 'target test file already exists (use --overwrite to replace it)';
      log?.debug(`generate ${source} -> ${testPath}: ${written.status}`);
    } catch (error) {
      item.status = 'failed';
      item.reason =
        error instanceof GenerationError || error instanceof UsageError
          ? error.message
          : (error as Error).message;
      log?.debug(`generate failed for ${source}`, { error: (error as Error).stack });
    }
  }
  return items;
}
