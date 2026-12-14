# kuwasafe JS

A testing toolkit for JavaScript and TypeScript projects. It detects your framework, sets up Vitest (or
Jest), generates reviewable starter tests, runs them, enforces coverage thresholds and writes reports. It
does not run a hosted service and sends no telemetry.

```bash
npm install --save-dev kuwasafe-js
npx kuwasafe init
npx kuwasafe generate src
npx kuwasafe test --coverage
```

Supported: **React, Vue 3, Next.js (App Router and Pages), NestJS, Express, Node.js and plain JS/TS**, with
**Vitest** (primary) and **Jest** (Node.js/TypeScript projects, and existing Jest setups of other
frameworks). Runs on **Node.js 18.19 and newer** (18, 20, 22, 24, 26); see [compatibility](docs/compatibility.md)
for what was verified on each.

## What it does

| Command             | What happens                                                                                                                                                                                                                          |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kuwasafe init`     | Detects the project, picks a runner, writes a runner config, setup file, example tests and `kuwasafe.config.*`, offers to install dev dependencies. Never overwrites existing files.                                                  |
| `kuwasafe generate` | Analyses source files with the TypeScript compiler and writes test files next to your code. Existing tests are never overwritten. Generated files are marked `@kuwasafe-generated` and contain `it.todo` for what cannot be inferred. |
| `kuwasafe test`     | Runs the runner without a shell, summarises failures, supports `--watch`, `--filter`, `--changed`, `--coverage`, retries and timeouts, and maps results to exit codes.                                                                |
| `kuwasafe coverage` | Runs tests with coverage (or analyses existing output with `--no-run`), checks line/branch/function/statement thresholds, optionally per file.                                                                                        |
| `kuwasafe security` | Security Intelligence Engine: SAST, secrets, dependencies, config/API/auth checks, optional authorized DAST, SARIF/HTML reports, suppressions and limited verified auto-fix. See [docs/security.md](docs/security.md).                |
| `kuwasafe flaky`    | Lists flaky tests from the run history; `kuwasafe test --rerun-failed` finds them by re-running failures.                                                                                                                             |
| `kuwasafe report`   | Writes a self-contained HTML dashboard (results, failures, coverage, test explorer, execution history), plus JSON and JUnit reports.                                                                                                  |
| `kuwasafe doctor`   | Checks Node version, package.json, framework, runner, config, adapter dependencies and coverage provider.                                                                                                                             |
| `kuwasafe detect`   | Shows detected frameworks (with confidence and evidence), language, package manager and monorepo workspaces.                                                                                                                          |
| `kuwasafe config`   | Prints the validated configuration (`--schema` prints its JSON Schema).                                                                                                                                                               |
| `kuwasafe clean`    | Removes coverage output and reports, never source or tests.                                                                                                                                                                           |
| `kuwasafe list`     | Lists test files, framework adapters or generated tests.                                                                                                                                                                              |

Full reference: [CLI](docs/cli.md) · [Configuration](docs/configuration.md) ·
[Frameworks](docs/frameworks.md) · [API](docs/api.md) · [Architecture](docs/architecture.md) ·
[Compatibility](docs/compatibility.md) · [Troubleshooting](docs/troubleshooting.md).

## Install

```bash
npm install --save-dev kuwasafe-js        # also: pnpm add -D / yarn add -D
npx kuwasafe --version
```

`kuwasafe-js` bundles every internal package, so one dependency is enough. Framework helpers (React Testing
Library, Vue Test Utils, ...) are optional peer dependencies that `kuwasafe init` installs for you when you
agree.

## Quick start

```bash
npx kuwasafe detect              # what kuwasafe sees
npx kuwasafe init                # asks before changing anything; --dry-run shows the plan
npx kuwasafe generate src        # writes src/**/__tests__/*.test.ts (adjacent placement by default)
npx kuwasafe test --coverage     # run + coverage thresholds + failure summary
npx kuwasafe report              # kuwasafe-report/index.html, report.json, junit.xml
```

Non-interactive use (CI, scripts): `npx kuwasafe init --yes --runner vitest` (never prompts; see
[docs/cli.md](docs/cli.md)).

Configuration is optional. Create `kuwasafe.config.ts` (also `.mts`, `.js`, `.mjs`, `.cjs`, `.json` or a
`kuwasafe` key in `package.json`):

```ts
import { defineConfig } from 'kuwasafe-js';

export default defineConfig({
  coverage: {
    enabled: true,
    thresholds: { lines: 80, branches: 70, functions: 80, statements: 80 },
  },
  reporting: { formats: ['terminal', 'html', 'junit'] },
});
```

## Test generation

Generation is deterministic and static. It reads your sources with the TypeScript compiler API and builds
tests per adapter:

- **Functions and classes**: sample inputs derived from parameter names and types, plus proposed edge
  cases worked out from the code: the exact value for each reachable `return`, the argument that triggers
  each `throw` (type and message), `null` handling, boundaries around the literals you compare against,
  and invalid-input tests that document current behaviour. Conditions it cannot evaluate statically become
  `it.todo` with suggested inputs rather than guesses. `kuwasafe generate --verify` runs what it just
  wrote and turns any failing proposal into an `it.todo`. Functions that touch the network, filesystem or
  process are **not called**, so generated tests never perform side effects. See
  [docs/generation.md](docs/generation.md) for how it works and its limits.
- **React**: components (render, props, accessibility smoke checks) and hooks.
- **Vue 3**: single-file components and composables, including Pinia and Vue Router wiring.
- **Express**: routes and middleware (supertest smoke tests, `status < 500`).
- **NestJS**: services, controllers, guards, pipes, interceptors with auto-mocked dependencies.
- **Next.js**: route handlers, pages API handlers, client components, utilities.

Every generated file starts with a `@kuwasafe-generated` header. Treat generated tests as a starting
point: review them, add domain assertions and replace the `it.todo` items. AI-assisted refinement is
optional and **off by default**; see [docs/configuration.md#ai](docs/configuration.md#ai).

## Helpers

Subpath exports with test helpers that work with Vitest and Jest:

```ts
import { mockEnv, mockTimers, mockFetch, createAutoMock } from 'kuwasafe-js/mocking';
import { renderWithProviders } from 'kuwasafe-js/react';
import { createTestPinia, mountWithPlugins } from 'kuwasafe-js/vue';
import { nextRouter, createRouteContext } from 'kuwasafe-js/next';
import { createMockExecutionContext, createTestApp } from 'kuwasafe-js/nest';
import { createMockRequest, runMiddleware } from 'kuwasafe-js/express';
import { withTempDir, collectStream } from 'kuwasafe-js/node';
```

See [docs/api.md](docs/api.md) for every export.

## Verified compatibility

Each row below is exercised end to end by `npm run test:e2e`, which installs the packed tarball into a copy
of the project in `examples/`, runs `init`, `generate`, `test`, `coverage` and `report`, and checks the
results.

| Project            | Versions verified                              | Runner   |
| ------------------ | ---------------------------------------------- | -------- |
| Node.js TypeScript | TypeScript 5.9, Node 18/20/22/24/26 runtime    | Vitest   |
| Node.js JavaScript | ESM JavaScript                                 | Vitest 5 |
| Node.js + Jest     | Jest 30 with ts-jest 29 (existing config kept) | Jest     |
| Express            | Express 5                                      | Vitest 5 |
| React              | React 19 (Vite 8) and React 18                 | Vitest 5 |
| Vue                | Vue 3.5, Pinia 3, Vue Router 4                 | Vitest 5 |
| Next.js            | Next 16 (App Router)                           | Vitest 5 |
| NestJS             | NestJS 11                                      | Vitest 5 |

Versions not in this table (for example NestJS 12, Vue Router 5, Pinia 4, Next.js Pages Router apps as a
full project) are **not verified**; they may work. Details and gaps: [docs/compatibility.md](docs/compatibility.md).

## Safety

- No telemetry. The only network use is dependency installation you approve and the optional AI provider you
  enable.
- Existing files are never overwritten; every write goes through a path guard that rejects paths outside the
  project directory.
- Child processes are started without a shell, from argument arrays.
- Dependencies are installed only after you confirm (or pass `--yes` / `--install`); `--no-install` prints
  the command instead.
- API keys are read from an environment variable only, never from config files, and only sent over HTTPS
  (or to localhost).

More in [SECURITY.md](SECURITY.md).

## Known limitations

- Generated tests are smoke/structure tests. Business rules and interactions become `it.todo` items.
- Jest scaffolding covers Node.js and TypeScript projects (CommonJS, ts-jest). For React/Vue/Next/Nest,
  `init` scaffolds Vitest; existing Jest setups can still be run and covered.
- Code coverage uses Vitest's v8 or Istanbul providers, or Jest's coverage output. Istanbul and happy-dom
  paths are covered by unit tests but not by the end-to-end projects.
- Playwright support (`test --e2e`) is experimental and only checks for and launches an installed
  `@playwright/test`.
- Third-party adapters can be registered programmatically (`createRegistry()` + `run(argv, { registry })`);
  there is no plugin discovery from configuration files.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Publishing instructions for maintainers:
[docs/publishing.md](docs/publishing.md). Licensed under the [MIT License](LICENSE).
