/**
 * Public programmatic API of kuwasafe JS.
 *
 * `defineConfig` is loaded eagerly because configuration files import it; everything else is loaded
 * on first use so that `import 'kuwasafe-js'` stays cheap.
 */
import type { CliContext } from '@kuwasafe/cli';
import type { LoadedConfig, KuwasafeUserConfig } from '@kuwasafe/config';
import type { AdapterRegistry, DetectionReport } from '@kuwasafe/core';

export { defineConfig } from '@kuwasafe/config/define';

export type {
  CoverageReporter,
  KnownFramework,
  ReportFormat,
  RunnerId,
  KuwasafeConfig,
  KuwasafeUserConfig,
} from '@kuwasafe/config';
export type {
  AdapterContext,
  AdapterRegistry,
  DependencySpec,
  DetectionReport,
  FrameworkAdapter,
  FrameworkDetection,
  ModuleAnalysis,
  TestPlan,
} from '@kuwasafe/core';
export type { CliContext } from '@kuwasafe/cli';
export type { LoadedConfig } from '@kuwasafe/config';
export type { SecurityConfig } from '@kuwasafe/config';
export type { Finding, ScanResult, RuleMeta } from '@kuwasafe/security-core';

/** Runs the Security Intelligence Engine against a project. Does not modify source files. */
export async function scanSecurity(
  options: ProgrammaticOptions & { offline?: boolean } = {},
): Promise<import('@kuwasafe/security-core').ScanResult> {
  const [{ runSecurityScan }, { loadConfig: load }, { nodeFs, runCommand }] = await Promise.all([
    import('@kuwasafe/security-scanner'),
    import('@kuwasafe/config'),
    import('@kuwasafe/core'),
  ]);
  const cwd = options.cwd ?? process.cwd();
  const loaded = await load(cwd);
  return runSecurityScan({
    rootDir: cwd,
    fs: nodeFs,
    exec: runCommand,
    config: loaded.config.security,
    env: process.env,
    profile: 'all',
    options: options.offline ? { online: false } : {},
  });
}

/** Version of this kuwasafe JS installation. */
export const VERSION: string =
  typeof __KUWASAFE_VERSION__ === 'string' ? __KUWASAFE_VERSION__ : '0.0.0-dev';
declare const __KUWASAFE_VERSION__: string | undefined;

/** Options for the programmatic entry points. */
export interface ProgrammaticOptions {
  /** Project directory. Defaults to `process.cwd()`. */
  cwd?: string;
}

/**
 * Runs the command line interface in-process and resolves with the exit code instead of exiting.
 *
 * @param argv Arguments without `node` and the script, e.g. `['test', '--coverage']`.
 * @param context Optional overrides, mainly to capture output or to register extra framework adapters.
 */
export async function run(argv: string[], context: Partial<CliContext> = {}): Promise<number> {
  const { createCliContext, run: runCli } = await import('@kuwasafe/cli');
  return runCli(argv, createCliContext(context));
}

/**
 * Creates an adapter registry that already contains the built-in adapters. Call
 * `registry.register(myAdapter)` and pass it as `run(argv, { registry })` to add a custom framework.
 */
export async function createRegistry(): Promise<AdapterRegistry> {
  const { createDefaultRegistry } = await import('@kuwasafe/cli');
  return createDefaultRegistry();
}

/** Detects frameworks, language, package manager and workspaces of a project. Reads files only. */
export async function detectProject(options: ProgrammaticOptions = {}): Promise<DetectionReport> {
  const [{ detectProject: detect }, { createDefaultRegistry }] = await Promise.all([
    import('@kuwasafe/core'),
    import('@kuwasafe/cli'),
  ]);
  return detect(options.cwd ?? process.cwd(), createDefaultRegistry());
}

/** Loads and validates `kuwasafe.config.*` (or `package.json#kuwasafe`), applying defaults. */
export async function loadConfig(
  options: ProgrammaticOptions & { configPath?: string; overrides?: KuwasafeUserConfig } = {},
): Promise<LoadedConfig> {
  const { loadConfig: load } = await import('@kuwasafe/config');
  return load(options.cwd ?? process.cwd(), {
    ...(options.configPath ? { configPath: options.configPath } : {}),
    ...(options.overrides ? { overrides: options.overrides } : {}),
  });
}
