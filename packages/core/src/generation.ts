import type { RunnerId, KuwasafeConfig } from '@kuwasafe/config';

export interface ImportSpec {
  from: string;
  default?: string;
  named?: string[];
  namespace?: string;
  typeOnly?: boolean;
  /** `import 'module';` */
  sideEffect?: boolean;
}

export interface TestCase {
  title: string;
  /** Body statements, without indentation. Omit for `todo` cases. */
  body?: string[];
  /** Rendered as `it.todo(...)`: a planned test that needs a human to fill in expectations. */
  todo?: boolean;
  isAsync?: boolean;
  /** Short explanation shown as a REVIEW comment above the test. */
  review?: string;
}

export interface TestSuite {
  title: string;
  /** Statements placed at the top of the suite (variable declarations). */
  declarations?: string[];
  beforeEach?: string[];
  /** Render `beforeEach` as an async function (for `await Test.createTestingModule(...)`). */
  asyncSetup?: boolean;
  afterEach?: string[];
  cases: TestCase[];
  suites?: TestSuite[];
}

/** A framework-neutral description of a test file. The generator renders it in the chosen style. */
export interface TestPlan {
  imports: ImportSpec[];
  /** Statements emitted after the imports (module mocks, constants). */
  preamble: string[];
  suites: TestSuite[];
  /** Notes shown in the file header and the CLI output. */
  notes: string[];
  /** Per-file environment directive, e.g. `node` for Next.js route handlers. */
  environment?: 'node' | 'jsdom' | 'happy-dom';
  /** Which adapter produced the plan. */
  adapterId: string;
}

export interface GenerationContext {
  runner: RunnerId;
  language: 'ts' | 'js';
  /** `cjs` makes generated tests use `require` (plain CommonJS JavaScript under Jest). */
  moduleFormat: 'esm' | 'cjs';
  /** Import specifier from the test file to the source module. */
  importPath: string;
  config: KuwasafeConfig;
  /** Ids of every detected adapter (used by adapters that build on others). */
  detected: string[];
}
