import { z } from 'zod';
import { securitySchema } from './security-schema.js';

/** Framework identifiers that ship with kuwasafe JS. Third-party adapters may register more. */
export const KNOWN_FRAMEWORKS = [
  'react',
  'vue',
  'next',
  'nest',
  'express',
  'node',
  'javascript',
  'typescript',
] as const;
export type KnownFramework = (typeof KNOWN_FRAMEWORKS)[number];

/** A framework id, `auto`, or the id of a custom adapter. */
export type FrameworkName = KnownFramework | 'auto' | (string & {});

export const RUNNER_IDS = ['vitest', 'jest'] as const;
export type RunnerId = (typeof RUNNER_IDS)[number];

export const COVERAGE_REPORTERS = [
  'text',
  'text-summary',
  'html',
  'json',
  'json-summary',
  'lcov',
] as const;
export type CoverageReporter = (typeof COVERAGE_REPORTERS)[number];

export const REPORT_FORMATS = ['terminal', 'html', 'json', 'junit'] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];

const percentage = z
  .number()
  .min(0, 'must be between 0 and 100')
  .max(100, 'must be between 0 and 100');

const relativePath = z
  .string()
  .min(1)
  .refine((value) => !value.includes('\0'), 'must not contain NUL characters');

const frameworkId = z
  .string()
  .regex(/^(auto|[a-z][a-z0-9-]*)$/, 'must be "auto" or a lowercase adapter id such as "react"');

export const coverageSchema = z.strictObject({
  enabled: z.boolean().default(false),
  provider: z.enum(['auto', 'v8', 'istanbul']).default('auto'),
  reporters: z
    .array(z.enum(COVERAGE_REPORTERS))
    .min(1)
    .default(['text', 'html', 'json', 'json-summary', 'lcov']),
  directory: relativePath.default('coverage'),
  include: z.array(z.string().min(1)).default([]),
  exclude: z
    .array(z.string().min(1))
    .default([
      '**/node_modules/**',
      '**/dist/**',
      '**/*.d.ts',
      '**/*.test.*',
      '**/*.spec.*',
      '**/__tests__/**',
      '**/__mocks__/**',
      '**/*.config.*',
    ]),
  perFile: z.boolean().default(false),
  thresholds: z
    .strictObject({
      lines: percentage.optional(),
      branches: percentage.optional(),
      functions: percentage.optional(),
      statements: percentage.optional(),
    })
    .prefault({}),
});

export const aiSchema = z.strictObject({
  enabled: z.boolean().default(false),
  provider: z.enum(['openai-compatible']).default('openai-compatible'),
  model: z.string().min(1).optional(),
  baseUrl: z.url().default('https://api.openai.com/v1'),
  /** Name of the environment variable holding the API key. Keys are never read from config files. */
  apiKeyEnv: z
    .string()
    .regex(/^[A-Z_][A-Z0-9_]*$/, 'must be an environment variable name such as KUWASAFE_AI_API_KEY')
    .default('KUWASAFE_AI_API_KEY'),
  maxOutputTokens: z.number().int().positive().max(32000).default(4000),
  timeoutMs: z.number().int().positive().default(60000),
});

export const generatorSchema = z.strictObject({
  overwrite: z.boolean().default(false),
  outputDirectory: relativePath.default('__tests__'),
  placement: z.enum(['adjacent', 'mirror']).default('adjacent'),
  style: z.enum(['bdd', 'flat']).default('bdd'),
  /** Derive edge-case tests (throw/return paths, null inputs, determinism) from the source code. */
  edgeCases: z.boolean().default(true),
  ai: aiSchema.prefault({}),
});

export const executionSchema = z.strictObject({
  parallel: z.boolean().default(true),
  retry: z.number().int().min(0).max(10).default(0),
  /**
   * After a run with failures, run the failed test files again up to this many times. Tests that pass
   * on a re-run are reported as flaky instead of failing the run. 0 disables it.
   */
  rerunFailed: z.number().int().min(0).max(5).default(0),
  /** Fail the run when a flaky test is found, even though it passed on a re-run. */
  failOnFlaky: z.boolean().default(false),
  timeout: z.number().int().positive().default(10000),
  bail: z.boolean().default(false),
});

export const reportingSchema = z.strictObject({
  outputDirectory: relativePath.default('kuwasafe-report'),
  formats: z.array(z.enum(REPORT_FORMATS)).default(['terminal']),
  history: z.boolean().default(true),
  historyLimit: z.number().int().min(1).max(500).default(50),
});

export const testingSchema = z.strictObject({
  /** Keep the Playwright directory out of the unit-test run and allow `test --e2e`. */
  e2e: z.boolean().default(false),
});

export const e2eSchema = z.strictObject({
  directory: relativePath.default('e2e'),
});

export const configSchema = z.strictObject({
  framework: frameworkId.default('auto'),
  runner: z.enum(['auto', ...RUNNER_IDS]).default('auto'),
  environment: z.enum(['auto', 'node', 'jsdom', 'happy-dom']).default('auto'),
  include: z.array(z.string().min(1)).default([]),
  exclude: z.array(z.string().min(1)).default([]),
  setupFiles: z.array(relativePath).default([]),
  testing: testingSchema.prefault({}),
  e2e: e2eSchema.prefault({}),
  execution: executionSchema.prefault({}),
  coverage: coverageSchema.prefault({}),
  generator: generatorSchema.prefault({}),
  reporting: reportingSchema.prefault({}),
  security: securitySchema.prefault({}),
});

/** Fully resolved configuration with every default applied. */
export type KuwasafeConfig = z.output<typeof configSchema>;

type DeepPartial<T> = T extends readonly unknown[]
  ? T
  : T extends object
    ? { [K in keyof T]?: DeepPartial<T[K]> }
    : T;

/** The shape users write in `kuwasafe.config.*`. Every field is optional. */
export type KuwasafeUserConfig = Omit<DeepPartial<z.input<typeof configSchema>>, 'framework'> & {
  framework?: FrameworkName;
};
