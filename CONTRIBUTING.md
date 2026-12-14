# Contributing

Thanks for helping improve kuwasafe JS. By participating you agree to the [Code of Conduct](CODE_OF_CONDUCT.md).

## Setup

Requirements: Node.js 22.22.2 or newer (or 24.15+) and npm 10 or newer to work on this repository (its
build and test tooling, Vitest 5, tsup and jsdom 31, needs it). The published package itself supports Node.js 18.19 and newer, so
runtime code must not use newer APIs than that: `@types/node` is pinned to 18 so the type checker
flags them, and CI runs the real CLI on Node 18 and 20 (`node scripts/run-e2e.mjs --node <path-to-node>`).

```bash
git clone <your fork>
cd kuwasafe-js
npm install
npm run validate:fast   # typecheck + lint + format check + unit/integration tests
```

## Repository layout

| Path                   | Purpose                                                                  |
| ---------------------- | ------------------------------------------------------------------------ |
| `packages/core`        | Adapter contract, project scanning, detection, safe fs/process utilities |
| `packages/config`      | Zod schema, config loading (`defineConfig`)                              |
| `packages/runner`      | Vitest / Jest / Playwright integration                                   |
| `packages/coverage`    | Coverage parsing, thresholds, run history                                |
| `packages/reporter`    | Terminal, HTML, JSON, JUnit reports                                      |
| `packages/generator`   | Source analysis (TypeScript API) and test rendering                      |
| `packages/mocking`     | Runner-neutral mocking helpers                                           |
| `packages/adapter-*`   | One package per framework (detection, scaffolding, generation, helpers)  |
| `packages/cli`         | Commander program and command implementations                            |
| `packages/security-*`  | Security Intelligence Engine (private; bundled into `kuwasafe-js`)       |
| `packages/kuwasafe-js` | The published package: bundles all of the above with tsup                |
| `examples/*`           | Real projects used by the end-to-end suite                               |
| `tests/`               | Cross-package integration tests and helpers                              |
| `docs/`                | User documentation                                                       |

Only `kuwasafe-js` is published. The `@kuwasafe/*` packages are private workspace packages that tsup
bundles in. **Core must not contain framework-specific logic**; put it in an adapter.

## Commands

```bash
npm run typecheck        # tsc --noEmit (strict)
npm run lint             # ESLint
npm run format           # Prettier (format:check in CI)
npm test                 # all Vitest projects
npm run test:coverage    # enforces the repository's own coverage thresholds
npm run build            # bundles kuwasafe-js (ESM + CJS + d.ts)
npm run verify:package   # npm pack, install the tarball in a clean project, check ESM/CJS/types/bin
npm run test:e2e         # installs real example projects from npm and runs the CLI (needs network)
```

`npm run test:e2e -- react-example` runs a single example; `--keep` leaves the temp project for inspection.

## Adding or changing an adapter

1. Implement `FrameworkAdapter` (see [docs/architecture.md](docs/architecture.md)): `detect`,
   `dependencies`, `runnerConfig`, `scaffold` and optionally a `generator`.
2. Register it in `packages/cli/src/adapters.ts` and re-export helpers from a subpath in
   `packages/kuwasafe-js` (entry in `tsup.config.ts`, `exports` and `typesVersions` in `package.json`).
3. Add unit tests, a generation test in `tests/integration`, and an `examples/` project with an entry in
   `scripts/run-e2e.mjs`. Do not document a framework or version as supported until the e2e run passes.

## Pull requests

- Keep changes focused; add or update tests and documentation.
- Update `CHANGELOG.md` under "Unreleased".
- `npm run validate` must pass. CI runs the test suite on Node 22, 24 and 26 on Linux, macOS and Windows, and the example projects on Node 18 and 20 as well.
- Safety rules are not negotiable: no telemetry, no shell strings, no writes outside the project, no
  overwriting files without explicit consent, no hardcoded secrets.
