import path from 'node:path';
import {
  loadConfig,
  type LoadedConfig,
  type RunnerId,
  type KuwasafeConfig,
  type KuwasafeUserConfig,
} from '@kuwasafe/config';
import {
  UsageError,
  detectProjectFromSnapshot,
  inspectExistingTooling,
  resolveEnvironment,
  resolveRunner,
  scanProject,
  type DetectionReport,
  type ExistingTooling,
  type FrameworkAdapter,
  type ProjectSnapshot,
  type RunnerResolution,
  type TestEnvironment,
} from '@kuwasafe/core';
import type { CliContext } from './context.js';

export interface GlobalOptions {
  /** Project directory (default: the current directory). */
  cwd?: string;
  /** Explicit config file. */
  config?: string;
  /** Configuration overrides from command-line flags. */
  overrides?: KuwasafeUserConfig;
  /** Force a framework instead of auto-detecting it. */
  framework?: string;
  /** Force a runner. */
  runner?: RunnerId;
}

/** Everything known about the project a command operates on. */
export interface Session {
  rootDir: string;
  project: ProjectSnapshot;
  loaded: LoadedConfig;
  config: KuwasafeConfig;
  detection: DetectionReport;
  existing: ExistingTooling;
  /** The adapter used for configuration, scaffolding and generation. */
  adapter: FrameworkAdapter;
  /** Adapters to consult when generating tests, best first (always ends with the fallback). */
  adapterChain: FrameworkAdapter[];
  runner: RunnerResolution;
  language: 'ts' | 'js';
  environment: TestEnvironment;
}

/** Loads configuration and inspects the project. Nothing is written. */
export async function openSession(ctx: CliContext, options: GlobalOptions = {}): Promise<Session> {
  const requested = path.resolve(ctx.cwd, options.cwd ?? '.');
  if (!(await ctx.fs.isDirectory(requested))) {
    throw new UsageError(`Project directory not found: ${requested}`, {
      hint: 'Check the --cwd value.',
    });
  }
  // Canonical spelling of the directory (resolves symlinks and Windows short names), so that the
  // runner and the project agree on module paths.
  const rootDir = await ctx.fs.realpath(requested).catch(() => requested);

  const overrides: KuwasafeUserConfig = { ...options.overrides };
  if (options.framework) overrides.framework = options.framework;
  if (options.runner) overrides.runner = options.runner;
  const loaded = await loadConfig(rootDir, {
    overrides,
    ...(options.config ? { configPath: options.config } : {}),
    ...(ctx.selfModule ? { aliases: { 'kuwasafe-js': ctx.selfModule } } : {}),
  });
  const config = loaded.config;

  const project = await scanProject(rootDir, { fs: ctx.fs });
  const detection = await detectProjectFromSnapshot(project, ctx.registry);
  const existing = await inspectExistingTooling(project);

  const adapterChain = chooseAdapters(ctx, config, detection);
  const adapter = adapterChain[0];
  if (!adapter) {
    throw new UsageError('No framework adapter is available.', {
      hint: 'This is a bug: the node adapter should always be registered.',
    });
  }
  const runner = resolveRunner(config, existing);
  return {
    rootDir,
    project,
    loaded,
    config,
    detection,
    existing,
    adapter,
    adapterChain,
    runner,
    language: project.language.primary === 'typescript' ? 'ts' : 'js',
    environment: resolveEnvironment(config, adapter),
  };
}

function chooseAdapters(
  ctx: CliContext,
  config: KuwasafeConfig,
  detection: DetectionReport,
): FrameworkAdapter[] {
  const chain: FrameworkAdapter[] = [];
  const add = (adapter: FrameworkAdapter | undefined): void => {
    if (adapter && !chain.includes(adapter)) chain.push(adapter);
  };
  if (config.framework !== 'auto') add(ctx.registry.require(config.framework));
  for (const framework of detection.frameworks) add(ctx.registry.get(framework.id));
  // The generic Node.js adapter is always the last resort.
  add(ctx.registry.list().find((adapter) => adapter.fallback));
  return chain;
}
