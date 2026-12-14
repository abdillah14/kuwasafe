# API reference

All public API is exported from `kuwasafe-js` and its subpaths. Types are bundled; both ESM
(`import`) and CommonJS (`require`) are supported, and TypeScript resolves types under `node16`,
`nodenext`, `bundler` and classic `node10` module resolution.

## `kuwasafe-js`

```ts
import { defineConfig, run, detectProject, loadConfig, createRegistry, VERSION } from 'kuwasafe-js';
```

| Export                                          | Description                                                                                                                                                                                                                                                                |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `defineConfig(config)`                          | Identity helper for typed `kuwasafe.config.*` files. Loads nothing heavy.                                                                                                                                                                                                  |
| `run(argv, context?)`                           | Runs the CLI in-process and resolves with the exit code instead of exiting. `argv` excludes `node` and the script, e.g. `['test', '--coverage']`. `context` overrides parts of the CLI environment (`cwd`, `env`, `out`, `err`, `registry`, `interactive`, `signal`, ...). |
| `detectProject({ cwd? })`                       | Returns a `DetectionReport` (frameworks with confidence and evidence, language, package manager, workspaces). Reads files only.                                                                                                                                            |
| `loadConfig({ cwd?, configPath?, overrides? })` | Loads and validates the configuration. Rejects with a descriptive error for invalid input.                                                                                                                                                                                 |
| `createRegistry()`                              | Returns an adapter registry containing the built-in adapters.                                                                                                                                                                                                              |
| `VERSION`                                       | The installed version string.                                                                                                                                                                                                                                              |
| `scanSecurity({ cwd?, offline? })`              | Runs the Security Intelligence Engine and returns a `ScanResult`. Reads files only; never applies fixes.                                                                                                                                                                   |

Types: `KuwasafeConfig`, `KuwasafeUserConfig`, `RunnerId`, `KnownFramework`, `CoverageReporter`,
`ReportFormat`, `FrameworkAdapter`, `AdapterContext`, `AdapterRegistry`, `DependencySpec`,
`DetectionReport`, `FrameworkDetection`, `ModuleAnalysis`, `TestPlan`, `CliContext`, `LoadedConfig`,
`Finding`, `ScanResult`, `RuleMeta`, `SecurityConfig`.

```ts
import { run } from 'kuwasafe-js';

const code = await run(['test', '--coverage', '--json'], { cwd: '/path/to/project' });
process.exitCode = code;
```

### Custom adapters

An adapter implements `FrameworkAdapter`; see [architecture](architecture.md#the-adapter-contract).

```ts
import { createRegistry, run, type FrameworkAdapter } from 'kuwasafe-js';

const svelte: FrameworkAdapter = {
  id: 'svelte',
  displayName: 'Svelte',
  priority: 60,
  supportedRunners: ['vitest'],
  scaffoldRunners: ['vitest'],
  defaultEnvironment: 'jsdom',
  limitations: [],
  async detect(project) {
    return project.hasDependency('svelte')
      ? { confidence: 0.9, evidence: ['svelte dependency'] }
      : undefined;
  },
  dependencies: () => [],
  runnerConfig: () => ({ environment: 'jsdom', globals: true, plugins: [], setupFiles: [] }),
  scaffold: () => [],
};

const registry = await createRegistry();
registry.register(svelte);
await run(['detect'], { registry });
```

Ids must be lowercase letters, digits and dashes and must not collide with an existing adapter or alias.

## `kuwasafe-js/mocking`

Runner-neutral helpers. They use the `vi` global (Vitest with `globals: true`), or an explicit
registration. **Jest does not expose `jest` as a global inside modules**, so register it once:

```ts
import { configureMocking } from 'kuwasafe-js/mocking';
configureMocking(jest); // Jest
// import { vi } from 'vitest'; configureMocking(vi);   // Vitest without globals
```

| Export                                                           | Description                                                                                                                                                                                  |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `configureMocking(api)` / `resetMockingConfiguration()`          | Register or clear the `vi`/`jest` object.                                                                                                                                                    |
| `mockEnv(vars)` → `{ restore() }`                                | Sets (or with `undefined`, deletes) `process.env` variables.                                                                                                                                 |
| `withEnv(vars, fn)`                                              | Runs `fn` with the variables and always restores them.                                                                                                                                       |
| `mockTimers({ now? })` → `{ advance(ms), runAll(), restore() }`  | Fake timers with an optional pinned clock.                                                                                                                                                   |
| `mockFetch(routes)` → `{ calls, on(route, handler), restore() }` | Replaces `globalThis.fetch` with a route table (`"POST /url"`). Unmatched requests reject, so no accidental network access. Routes return `{ status, headers, json, text, error, delayMs }`. |
| `createAutoMock<T>(overrides?)`                                  | Object whose every property is a spy, created lazily.                                                                                                                                        |
| `createMockRepository(methods)`                                  | Repository double with exactly the listed methods (ORM-agnostic).                                                                                                                            |
| `createServiceMock(methods)`                                     | External service client double.                                                                                                                                                              |
| `createMockRequest()` / `createMockResponse()`                   | Minimal Express-style request/response doubles.                                                                                                                                              |
| `createFn()`, `getRunnerApi()`                                   | Create a spy / access the registered runner API.                                                                                                                                             |

## Framework subpaths

| Subpath               | Exports                                                                                                                                                                                                                                                                                                                   |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kuwasafe-js/react`   | `render`, `screen`, `fireEvent`, `waitFor`, `waitForElementToBeRemoved`, `within`, `act`, `cleanup`, `renderHook`, `configure`, `getConfig`, `prettyDOM`, `userEvent`, `renderWithProviders`, `renderHookWithProviders`, `composeProviders`, `mockComponent`, `createMockFn` (needs `react` and `@testing-library/react`) |
| `kuwasafe-js/vue`     | `mountWithPlugins`, `createTestPinia`, `createTestRouter`, `withSetup`, `createMockFn` (needs `vue` and `@vue/test-utils`; Pinia and Vue Router are loaded lazily)                                                                                                                                                        |
| `kuwasafe-js/next`    | `nextRouter`, `nextNavigationMock`, `resetNextNavigationMock`, `setMockPathname`, `setMockSearchParams`, `setMockParams`, `createNextHeadersMock`, `createRouteContext`, `createMockApiRequest`, `createMockApiResponse`, `mockEnv`, `mockFetch`, `withEnv`                                                               |
| `kuwasafe-js/nest`    | `Test`, `createTestApp`, `mockProvider`, `createMockExecutionContext`, `createMockArgumentsHost`, `createMockCallHandler`, `createAutoMock`, `createMockRequest`, `createMockResponse`, `mockEnv`, `withEnv`, `mockTimers` (needs `@nestjs/testing`)                                                                      |
| `kuwasafe-js/express` | `runMiddleware`, `createMockRequest`, `createMockResponse`, `createAutoMock`, `mockEnv`, `withEnv`, `mockFetch`, `mockTimers`                                                                                                                                                                                             |
| `kuwasafe-js/node`    | `withTempDir`, `collectStream`, `createReadable`, `createWritableSink`, `waitForEvent`, `captureError`, `captureRejection`, plus the mocking helpers above                                                                                                                                                                |

Optional peer dependencies (`react`, `@testing-library/*`, `vue`, `@vue/test-utils`, `pinia`,
`vue-router`, `@nestjs/*`, `rxjs`, `@types/express`) are only needed for the subpath that uses them.

## Exit codes

`run()` returns the same exit codes as the CLI: 0 success, 1 test failures, 2 usage, 3 coverage threshold,
4 environment, 130 cancelled.
