import path from 'node:path';
import {
  ExitCode,
  UsageError,
  colors as c,
  formatTable,
  type FrameworkAdapter,
  type TestRunResult,
} from '@kuwasafe/core';
import {
  generateTests,
  resolveAiProvider,
  resolveModuleFormat,
  type AiProvider,
  type GenerateOptions,
  type GeneratedItem,
} from '@kuwasafe/generator';
import { runTests } from '@kuwasafe/runner';
import { createPrompter, makeLogger, type CliContext } from './context.js';
import type { Session } from './session.js';

export interface GenerateCommandOptions {
  /** Source files or directories. Defaults to `src` when it exists. */
  targets?: string[];
  dryRun?: boolean;
  overwrite?: boolean;
  /** Use the configured AI provider to improve the generated tests. */
  ai?: boolean;
  style?: 'bdd' | 'flat';
  /** Accept confirmation prompts (required to send code to an AI provider non-interactively). */
  yes?: boolean;
  interactive?: boolean;
  verbose?: boolean;
  /** Use this framework's adapter first. */
  framework?: string;
  /** Run the new test files and turn any generated test that fails into an `it.todo`. */
  verify?: boolean;
  /** `false` (from `--no-edge-cases`) skips the source-derived edge-case tests. */
  edgeCases?: boolean;
}

export interface GenerateCommandResult {
  items: GeneratedItem[];
  exitCode: number;
}

async function chooseTargets(
  ctx: CliContext,
  session: Session,
  requested: string[] | undefined,
): Promise<string[]> {
  if (requested && requested.length > 0) return requested;
  for (const candidate of ['src', 'app', 'lib']) {
    if (await ctx.fs.isDirectory(path.join(session.rootDir, candidate))) return [candidate];
  }
  throw new UsageError('Tell kuwasafe what to generate tests for.', {
    hint: 'Example: kuwasafe generate src/utils/math.ts   or   kuwasafe generate src',
  });
}

async function chooseAi(
  ctx: CliContext,
  session: Session,
  options: GenerateCommandOptions,
): Promise<AiProvider | undefined> {
  const ai = session.config.generator.ai;
  if (!(options.ai ?? ai.enabled)) return undefined;
  const config = {
    ...session.config,
    generator: { ...session.config.generator, ai: { ...ai, enabled: true } },
  };
  const provider = resolveAiProvider(config, ctx.env);
  const endpoint = new URL(ai.baseUrl).origin;
  ctx.err(
    c.yellow(
      `AI-assisted generation is on: the contents of each source file are sent to ${endpoint} (model ${ai.model ?? '?'}) using the key in $${ai.apiKeyEnv}.`,
    ),
  );
  const prompter = createPrompter(ctx, {
    yes: options.yes ?? false,
    interactive: options.interactive ?? true,
  });
  if (!prompter.interactive && !options.yes) {
    throw new UsageError('Sending source code to an AI provider needs confirmation.', {
      hint: 'Re-run with --yes to confirm, or without --ai to generate deterministic tests only.',
    });
  }
  if (!(await prompter.confirm('Continue?', false)))
    throw new UsageError('Cancelled: no code was sent to the AI provider.');
  return provider;
}

/** `kuwasafe generate`: writes new test files, never replacing existing ones unless asked. */
export async function runGenerateCommand(
  ctx: CliContext,
  session: Session,
  options: GenerateCommandOptions = {},
): Promise<GenerateCommandResult> {
  const targets = await chooseTargets(ctx, session, options.targets);
  if (options.verify && (options.ai ?? session.config.generator.ai.enabled)) {
    throw new UsageError('--verify cannot be combined with AI-assisted generation.', {
      hint: 'AI output is rewritten freely, so failing tests cannot be mapped back to the scaffold. Review AI-assisted tests by hand.',
    });
  }
  const ai = await chooseAi(ctx, session, options);
  const typescript = session.language === 'ts';

  let adapters: FrameworkAdapter[] = session.adapterChain;
  if (options.framework) {
    const preferred = ctx.registry.require(options.framework);
    adapters = [preferred, ...adapters.filter((adapter) => adapter !== preferred)];
  }

  const config =
    options.edgeCases === false
      ? { ...session.config, generator: { ...session.config.generator, edgeCases: false } }
      : session.config;
  const logger = makeLogger(ctx, options.verbose ? 'debug' : 'info');
  const generate = (overrides: Partial<GenerateOptions>): Promise<GeneratedItem[]> =>
    generateTests({
      rootDir: session.rootDir,
      fs: ctx.fs,
      targets,
      config,
      runner: session.runner.runner,
      adapters,
      detectedIds: session.detection.frameworks.map((f) => f.id),
      typescript,
      moduleFormat: resolveModuleFormat(
        session.project,
        session.runner.runner,
        typescript ? 'ts' : 'js',
      ),
      dryRun: options.dryRun ?? false,
      overwrite: options.overwrite ?? false,
      logger,
      ...(options.style ? { style: options.style } : {}),
      ...(ai ? { ai } : {}),
      ...(ctx.signal ? { signal: ctx.signal } : {}),
      ...overrides,
    });

  const items = await generate({});
  let verifyFailed = false;
  if (options.verify && !(options.dryRun ?? false)) {
    verifyFailed = await verifyGenerated(ctx, session, items, (retry) => generate(retry), logger);
  }
  return {
    items,
    exitCode:
      verifyFailed || items.some((item) => item.status === 'failed')
        ? ExitCode.TestFailure
        : ExitCode.Success,
  };
}

const FRESH_STATUSES = new Set<string>(['created', 'overwritten']);

function firstLine(text: string | undefined): string {
  const line = (text ?? 'the assertion failed').split(/\r?\n/).find((l) => l.trim().length > 0);
  // eslint-disable-next-line no-control-regex -- strips ANSI colour codes
  const clean = (line ?? 'the assertion failed').replace(/\u001b\[[0-9;]*m/g, '').trim();
  return clean.length > 200 ? `${clean.slice(0, 199)}…` : clean;
}

/**
 * Runs the test files this invocation just created. Tests that fail against the real code are replaced by
 * `it.todo` (a wrong generated assertion must never ship as a red test), then the files are run once more.
 * Returns true when generated tests are still failing afterwards.
 */
async function verifyGenerated(
  ctx: CliContext,
  session: Session,
  items: GeneratedItem[],
  regenerate: (overrides: Partial<GenerateOptions>) => Promise<GeneratedItem[]>,
  logger: ReturnType<typeof makeLogger>,
): Promise<boolean> {
  const fresh = items.filter((item) => FRESH_STATUSES.has(item.status) && item.testPath);
  if (fresh.length === 0) return false;
  ctx.err(c.dim(`Verifying ${fresh.length} generated test file(s) by running them…`));

  const run = async (files: string[]): Promise<TestRunResult> =>
    runTests({
      runner: session.runner.runner,
      rootDir: session.rootDir,
      config: session.config,
      exec: ctx.exec,
      fs: ctx.fs,
      logger,
      stdio: 'pipe',
      files,
      ...(ctx.signal ? { signal: ctx.signal } : {}),
    });
  const failuresOf = (result: TestRunResult, testPath: string): Map<string, string> => {
    const failures = new Map<string, string>();
    const file = result.files.find((f) => f.path === testPath);
    for (const test of file?.tests ?? []) {
      if (test.status === 'failed') failures.set(test.name, firstLine(test.failureMessages[0]));
    }
    return failures;
  };

  let result: TestRunResult;
  try {
    result = await run(fresh.map((item) => item.testPath as string));
  } catch (error) {
    for (const item of fresh) {
      item.verification = { passed: 0, demoted: [], error: (error as Error).message };
    }
    logger.warn(`Could not run the generated tests: ${(error as Error).message}`);
    return false;
  }

  const demotions = new Map<string, Map<string, string>>();
  for (const item of fresh) {
    const testPath = item.testPath as string;
    const failures = failuresOf(result, testPath);
    const file = result.files.find((f) => f.path === testPath);
    if (!file || (file.status === 'failed' && file.tests.length === 0)) {
      item.verification = {
        passed: 0,
        demoted: [],
        error: file?.errorMessage
          ? firstLine(file.errorMessage)
          : 'the runner did not report on this file',
      };
      continue;
    }
    if (failures.size > 0) demotions.set(testPath, failures);
    item.verification = {
      passed: file.tests.filter((t) => t.status === 'passed').length,
      demoted: [],
    };
  }

  if (demotions.size > 0) {
    const sources = fresh
      .filter((item) => demotions.has(item.testPath as string))
      .map((item) => item.source);
    // These files were created a moment ago by this very command, so replacing them is safe.
    const rewritten = await regenerate({ targets: sources, overwrite: true, demote: demotions });
    for (const redo of rewritten) {
      const original = fresh.find((item) => item.source === redo.source);
      if (!original || !original.verification) continue;
      if (redo.status === 'failed') {
        original.verification.error = redo.reason ?? 'could not rewrite the test file';
        continue;
      }
      original.tests = redo.tests;
      original.todos = redo.todos;
      original.verification.demoted = [...(demotions.get(original.testPath as string) ?? [])].map(
        ([title, reason]) => ({ title, reason }),
      );
    }
    try {
      result = await run(fresh.map((item) => item.testPath as string));
    } catch (error) {
      logger.warn(`Could not re-run the adjusted tests: ${(error as Error).message}`);
      return false;
    }
  }

  let stillFailing = false;
  for (const item of fresh) {
    if (!item.verification || item.verification.error) {
      stillFailing = stillFailing || Boolean(item.verification?.error);
      continue;
    }
    const failures = failuresOf(result, item.testPath as string);
    const file = result.files.find((f) => f.path === item.testPath);
    item.verification.passed = file?.tests.filter((t) => t.status === 'passed').length ?? 0;
    if (failures.size > 0) {
      stillFailing = true;
      item.warnings.push(
        `${failures.size} generated test(s) still fail after verification: ${[...failures.keys()].join('; ')}`,
      );
    }
  }
  return stillFailing;
}

const STATUS_STYLE: Record<string, (text: string) => string> = {
  created: c.green,
  overwritten: c.yellow,
  'would-create': c.cyan,
  'would-overwrite': c.yellow,
  'skipped-exists': c.dim,
  'skipped-existing-test': c.dim,
  'skipped-not-testable': c.dim,
  failed: c.red,
};

export function formatGenerateResult(
  items: GeneratedItem[],
  options: { dryRun?: boolean } = {},
): string[] {
  const lines: string[] = [];
  const rows = items.map((item) => [
    item.source,
    (STATUS_STYLE[item.status] ?? ((text: string) => text))(item.status),
    item.testPath ?? '',
    item.status === 'created' ||
    item.status === 'would-create' ||
    item.status === 'overwritten' ||
    item.status === 'would-overwrite'
      ? `${item.tests} tests, ${item.todos} todo`
      : '',
  ]);
  lines.push(formatTable(['Source', 'Result', 'Test file', 'Content'], rows));
  const reasons = items.filter((item) => item.reason && item.status !== 'created');
  if (reasons.length > 0) {
    lines.push('', c.dim('Why some files were skipped:'));
    for (const item of reasons) lines.push(c.dim(`  ${item.source}: ${item.reason}`));
  }
  const verified = items.filter((item) => item.verification);
  if (verified.length > 0) {
    lines.push('', c.bold('Verification (generated tests were run)'));
    for (const item of verified) {
      const v = item.verification as NonNullable<GeneratedItem['verification']>;
      if (v.error) {
        lines.push(c.red(`  ✖ ${item.testPath}: could not be verified: ${v.error}`));
        continue;
      }
      lines.push(
        v.demoted.length === 0
          ? c.green(`  ✔ ${item.testPath}: ${v.passed} passed`)
          : c.yellow(
              `  ! ${item.testPath}: ${v.passed} passed, ${v.demoted.length} failing test(s) turned into it.todo`,
            ),
      );
      for (const demoted of v.demoted)
        lines.push(c.dim(`      ${demoted.title} — ${demoted.reason}`));
    }
  }
  const warnings = items.flatMap((item) => item.warnings.map((w) => `${item.source}: ${w}`));
  if (warnings.length > 0)
    lines.push('', c.yellow('Warnings:'), ...warnings.map((w) => `  ! ${w}`));
  const notes = [
    ...new Set(
      items
        .filter((item) => item.status === 'created' || item.status === 'would-create')
        .flatMap((item) => item.notes),
    ),
  ];
  if (notes.length > 0) lines.push('', c.bold('Notes'), ...notes.map((n) => `  • ${n}`));
  const created = items.filter(
    (item) => item.status === 'created' || item.status === 'would-create',
  ).length;
  lines.push('');
  if (created > 0) {
    lines.push(
      options.dryRun
        ? c.cyan(`${created} test file(s) would be created. Nothing was written (dry run).`)
        : c.green(`${created} test file(s) created.`),
    );
    lines.push(
      c.dim(
        'Generated tests are starting points: review them (look for REVIEW comments and it.todo) before relying on them.',
      ),
    );
    if (!verified.length && !options.dryRun) {
      lines.push(
        c.dim(
          'Edge-case tests are derived from the source by static analysis; run "kuwasafe test", or re-run with --verify to have failing ones turned into todos automatically.',
        ),
      );
    }
  } else {
    lines.push(c.yellow('No test files were created.'));
  }
  return lines;
}
