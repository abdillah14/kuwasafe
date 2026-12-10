import type { RunnerId, KuwasafeConfig } from '@kuwasafe/config';
import type { ModuleAnalysis } from './analysis.js';
import { UsageError } from './errors.js';
import type { GenerationContext, TestPlan } from './generation.js';
import type { ProjectSnapshot } from './project.js';

export type TestEnvironment = 'node' | 'jsdom' | 'happy-dom';

/** Result of probing a project for one framework. */
export interface AdapterDetection {
  /** 0..1. A framework is reported when confidence is at least `DETECTION_THRESHOLD`. */
  confidence: number;
  evidence: string[];
  version?: string;
}

export interface DependencySpec {
  name: string;
  /** Semver range to install when missing. */
  range: string;
  reason: string;
  /** Restrict the requirement to one runner. Defaults to all runners. */
  runner?: RunnerId;
}

export interface RunnerPlugin {
  /** Local identifier used in the generated config, e.g. `react`. */
  importName: string;
  from: string;
  /** Expression used in the plugins array, e.g. `react()`. */
  call: string;
}

/** Runner-neutral description of the test environment an adapter needs. */
export interface RunnerConfigSpec {
  environment: TestEnvironment;
  globals: boolean;
  /** Vite plugins (Vitest only). */
  plugins: RunnerPlugin[];
  /** Project-relative paths of setup files. */
  setupFiles: string[];
  /** Extra `test` options merged into the Vitest config (JSON-serialisable). */
  vitestTest?: Record<string, unknown>;
}

export interface ScaffoldFile {
  /** Project-relative POSIX path. */
  path: string;
  content: string;
  purpose: string;
  kind: 'setup' | 'example';
}

export interface AdapterContext {
  project: ProjectSnapshot;
  config: KuwasafeConfig;
  runner: RunnerId;
  language: 'ts' | 'js';
  environment: TestEnvironment;
}

export interface AdapterGenerator {
  /**
   * Builds a test plan for a module, or returns `undefined` when this adapter has nothing to say
   * about it (so the engine can fall back to the next adapter).
   */
  plan(module: ModuleAnalysis, context: GenerationContext): TestPlan | undefined;
}

/** Contract every framework adapter implements. The core never contains framework-specific logic. */
export interface FrameworkAdapter {
  readonly id: string;
  readonly aliases?: readonly string[];
  readonly displayName: string;
  /** Higher priority wins when several frameworks are detected (Next.js beats React). */
  readonly priority: number;
  readonly supportedRunners: readonly RunnerId[];
  /** Runners for which `init` can scaffold a configuration. */
  readonly scaffoldRunners: readonly RunnerId[];
  readonly defaultEnvironment: TestEnvironment;
  /** When true the adapter is selected if no other framework reaches the detection threshold. */
  readonly fallback?: boolean;
  /** Short statements about unsupported or hard-to-unit-test features, shown by `init`/`doctor`. */
  readonly limitations: readonly string[];
  detect(project: ProjectSnapshot): Promise<AdapterDetection | undefined>;
  /** Development dependencies needed to run tests for this framework. */
  dependencies(context: AdapterContext): DependencySpec[];
  runnerConfig(context: AdapterContext): RunnerConfigSpec;
  /** Setup files and runnable example tests. */
  scaffold(context: AdapterContext): ScaffoldFile[];
  readonly generator?: AdapterGenerator;
}

export const ADAPTER_ID_PATTERN = /^[a-z][a-z0-9-]*$/;

/** Holds the adapters available to the engine. Third-party adapters can be registered at runtime. */
export class AdapterRegistry {
  private readonly adapters = new Map<string, FrameworkAdapter>();
  private readonly aliasIndex = new Map<string, string>();

  register(adapter: FrameworkAdapter): this {
    if (!ADAPTER_ID_PATTERN.test(adapter.id)) {
      throw new UsageError(
        `Invalid adapter id "${adapter.id}". Use lowercase letters, digits and dashes.`,
      );
    }
    if (this.adapters.has(adapter.id) || this.aliasIndex.has(adapter.id)) {
      throw new UsageError(`An adapter with id "${adapter.id}" is already registered.`);
    }
    for (const alias of adapter.aliases ?? []) {
      if (this.adapters.has(alias) || this.aliasIndex.has(alias)) {
        throw new UsageError(`Adapter alias "${alias}" is already registered.`);
      }
    }
    this.adapters.set(adapter.id, adapter);
    for (const alias of adapter.aliases ?? []) this.aliasIndex.set(alias, adapter.id);
    return this;
  }

  get(idOrAlias: string): FrameworkAdapter | undefined {
    return this.adapters.get(idOrAlias) ?? this.adapters.get(this.aliasIndex.get(idOrAlias) ?? '');
  }

  require(idOrAlias: string): FrameworkAdapter {
    const adapter = this.get(idOrAlias);
    if (!adapter) {
      throw new UsageError(`Unknown framework "${idOrAlias}".`, {
        hint: `Available frameworks: ${this.ids().join(', ')}`,
      });
    }
    return adapter;
  }

  list(): FrameworkAdapter[] {
    return [...this.adapters.values()];
  }

  /** Ids plus aliases, for validation and help output. */
  ids(): string[] {
    return [...this.adapters.keys(), ...this.aliasIndex.keys()];
  }
}
