# Architecture

kuwasafe JS is an npm-workspaces monorepo. Only `packages/kuwasafe-js` is published; it bundles every
other package (private, scoped `@kuwasafe/*`) with tsup into ESM and CommonJS builds with bundled type
declarations.

```
                       kuwasafe-js (published bundle)
                                   |
        +--------------------------+--------------------------+
        |                          |                          |
   @kuwasafe/cli            helper subpaths            programmatic API
   (Commander)         (mocking, react, vue, ...)     (run, detectProject, ...)
        |
  +-----+-------------------------------------------------------------+
  |     |            |             |              |                    |
config  runner     coverage     reporter      generator             adapters
(Zod)  (Vitest,   (parse,      (terminal,     (TS analyzer,   (react vue next nest
        Jest,     thresholds,   HTML, JSON,    plan, render)    express node)
        Playwright) history)    JUnit)
                  \             |             /               /
                   +--------- @kuwasafe/core ---------------+
              (adapter contract, project scan, detection, safe fs/exec)
```

## Packages

| Package      | Responsibility                                                                                                                                                                                                                                                                        |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `core`       | `FrameworkAdapter` contract, `AdapterRegistry`, project scanning (`package.json`, lockfiles, workspaces, tsconfig), detection, `ProjectFileSystem`, `SafeWriter` (path containment), `runCommand` (no shell), errors and exit codes, logger, prompts. **No framework-specific code.** |
| `config`     | Zod schema, `defineConfig` (type-only imports), config discovery and loading (jiti for `.ts`).                                                                                                                                                                                        |
| `runner`     | Resolves runner binaries, builds argument lists, runs Vitest/Jest with a JSON reporter in a temp dir, parses results, renders runner config files, Playwright launcher.                                                                                                               |
| `coverage`   | Parses coverage summaries/LCOV, evaluates thresholds (global and per file), keeps run history.                                                                                                                                                                                        |
| `reporter`   | Terminal output, HTML, JSON and JUnit reports.                                                                                                                                                                                                                                        |
| `generator`  | TypeScript-compiler-based source analysis, test plan model, rendering, naming/placement, scaffold helpers, AI provider.                                                                                                                                                               |
| `mocking`    | Runner-neutral mocking helpers.                                                                                                                                                                                                                                                       |
| `adapter-*`  | One adapter per framework: detection, dependencies, runner config, scaffold, generator, helpers.                                                                                                                                                                                      |
| `cli`        | Commander program, `init`, `test`, `generate`, `coverage`, `report`, `doctor`, `detect`, `config`, `clean`, `list`, `security`.                                                                                                                                                       |
| `security-*` | Private security engine packages bundled into `kuwasafe-js`: core contracts, scanners, SAST, secrets, dependencies, config, headers, API, auth, DAST, fixes, reports, compliance, optional integrations and optional AI. Not published separately.                                    |

## Data flow of a command

1. `openSession` canonicalises the project root (resolving Windows 8.3 short paths so the runner and tests
   see one real path), scans the project into an immutable `ProjectSnapshot`, loads and validates the
   config, runs detection, and resolves the adapter chain, runner, language and environment.
2. The command asks the adapter for what it needs: `dependencies`, `runnerConfig`, `scaffold`, or
   `generator.plan`.
3. All writes go through `SafeWriter`: containment check (including symlinks), no overwrite unless
   explicitly allowed, dry-run support, a record of what was created or skipped.
4. Processes are started through `runCommand`: executable plus argument array, `shell: false`,
   cancellation (`AbortSignal`) and timeouts, child cleanup on SIGINT/SIGTERM.

## The adapter contract

```ts
interface FrameworkAdapter {
  id: string; // lowercase letters, digits, dashes
  aliases?: string[];
  displayName: string;
  priority: number; // higher wins when several frameworks are detected
  supportedRunners: RunnerId[];
  scaffoldRunners: RunnerId[]; // runners `init` can configure
  defaultEnvironment: 'node' | 'jsdom' | 'happy-dom';
  fallback?: boolean; // selected when nothing else is detected
  limitations: string[]; // shown by init/doctor; keep honest
  detect(
    project,
  ): Promise<{ confidence: number; evidence: string[]; version?: string } | undefined>;
  dependencies(ctx): DependencySpec[]; // dev dependencies required
  runnerConfig(ctx): RunnerConfigSpec; // runner-neutral description
  scaffold(ctx): ScaffoldFile[]; // setup and example tests
  generator?: { plan(module: ModuleAnalysis, ctx): TestPlan | undefined };
}
```

- Detection scores evidence (dependencies, config files, folder conventions, source imports) and reports a
  framework when confidence passes a threshold. Multiple frameworks can be reported.
- `generator.plan` returns `undefined` when the adapter has nothing to say about a module; the engine then
  tries the next adapter in the chain, ending with the Node.js adapter.
- A `TestPlan` is runner- and framework-neutral data (imports, suites, cases, notes); the generator's
  renderer turns it into Vitest or Jest source, so adapters never concatenate strings of test code
  themselves.

## Bundling

- `@kuwasafe/*` packages expose their TypeScript sources through `exports`; Vitest aliases them to `src`
  for development and tsup inlines them (`noExternal`) for the published bundle.
- The package-local `tsconfig.json` maps `@kuwasafe/*` to sources so tsup can inline types in `.d.ts`.
- `defineConfig` lives in its own tiny module (`@kuwasafe/config/define`) so config files stay light.
- Production dependencies (`commander`, `execa`, `fast-glob`, `jiti`, `picocolors`, `semver`, `typescript`,
  `zod`) stay external; framework libraries are optional peer dependencies.
- `scripts/verify-package.mjs` installs the real tarball in a clean project and checks bin, ESM, CJS and
  types.

## Testing strategy

- Unit and integration tests (Vitest, ~260 tests) per package and under `tests/integration`, including
  real Vitest runs and fixtures written to a temp folder inside the repository.
- `scripts/run-e2e.mjs` installs real example projects from the npm registry, installs the packed
  tarball and drives the CLI end to end for every supported framework.
- The repository enforces its own coverage thresholds in CI.
