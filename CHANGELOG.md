# Changelog

All notable changes to `kuwasafe-js` are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project follows
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Broader Security Intelligence Engine coverage: NoSQL/LDAP/template injection, DOM XSS, unsafe
  deserialization, file-upload limits, password handling, sensitive logs, unbounded bodies, client-exposed
  secrets, API mass-assignment and IDOR heuristics, NestJS guard checks, CSRF/helmet hygiene, database URL
  secrets, yarn/pnpm lockfile parsing, unpinned dependency ranges, CORS credential checks, live CORS header
  checks, a richer HTML security dashboard with trend history, `security scan --all`, `security explain`
  (optional AI), and verified auto-fix with test rollback for a small set of mechanical patches.
- Stronger follow-up: interprocedural/cross-file and workspace taint, AST API/auth/CSRF/IDOR checks, robust
  yarn/pnpm lockfile parsers, OSV malware (`MAL-…`) plus npm deprecation and GitHub Advisory Database
  lookups, parameterized SQL auto-fix when the driver dialect is known, package-manager dependency upgrades
  that refresh lockfiles, CORS/open-redirect/cache DAST canaries (still GET/HEAD only), optional
  Semgrep/Gitleaks/ZAP auto-detect, and a Security section inside the test HTML dashboard.

## [0.3.0] - 2026-12-11

### Added

- Security Intelligence Engine (`kuwasafe security`): SAST, secrets, dependencies (OSV / npm audit),
  configuration, API/auth heuristics, authorized DAST (off by default), optional Semgrep/Gitleaks/ZAP import,
  SARIF/HTML/JSON/JUnit reports, suppressions/baseline, CI `--fail-on`, limited approved auto-fix, optional AI
  explanations. Bundled in `kuwasafe-js`. See [docs/security.md](docs/security.md).

## [0.2.0] - 2026-12-11

Supports Node.js 18.19 and newer (0.1.0 required 22.12), adds smart test generation, the HTML dashboard and
flaky test detection. Everything below that is not in 0.1.0 was added since it.

## [0.1.0] - 2026-12-10

First release.

### Added

- `kuwasafe` CLI: `init`, `test`, `generate` (`gen`), `coverage`, `report`, `doctor`, `detect`, `config`,
  `clean`, `list`, `--version`, `--help`.
- Framework detection with confidence scores and evidence for React, Vue 3, Next.js, NestJS, Express and
  Node.js/TypeScript/JavaScript, including multi-framework projects and npm/pnpm/yarn workspaces.
- Runner integration for Vitest and Jest (spawned without a shell, JSON results, timeouts, retries, watch,
  changed-files mode, cancellation) and an experimental Playwright launcher.
- Configuration through `kuwasafe.config.{ts,mts,js,mjs,cjs,json}` or `package.json#kuwasafe`, validated
  with Zod, with `defineConfig` for typed configuration.
- Static test generation with the TypeScript compiler API for functions, classes, React components and
  hooks, Vue components and composables, Express routes and middleware, NestJS providers, controllers and
  guards/pipes/interceptors, and Next.js route handlers, components and utilities. Generated tests are marked
  with `@kuwasafe-generated`, never overwrite existing files and never call functions with network,
  filesystem or process side effects.
- Optional, opt-in AI refinement through an OpenAI-compatible endpoint (API key from an environment variable
  only, HTTPS or localhost only).
- Coverage thresholds (lines, branches, functions, statements, per file) evaluated by kuwasafe, with
  text, HTML, JSON, JSON summary and LCOV reporters.
- Reports: terminal, HTML, JSON, JUnit and a local run history with coverage trends.
- Node.js 18.19 and newer (18, 20, 22, 24, 26). The runtime dependencies (`commander` 12, `execa` 9) and
  build target are Node 18 compatible, `AbortSignal.any` is no longer used, `kuwasafe` prints a clear
  message on unsupported Node.js, and `kuwasafe init` scaffolds tooling versions that run on the Node.js
  in use (Vitest 5, 4 or 2, matching jsdom, Vite plugins and Nest testing). `doctor` fails when the
  installed runner does not support the current Node.js. `scripts/run-e2e.mjs --node <path>` runs the
  example projects with the CLI on another Node.js, and CI does so on 18 and 20.
- Smart test generation: statically derived edge cases (exact return values per branch, thrown errors with
  type and message, `null` dereferences, boundaries, invalid inputs, determinism) without executing user
  code. `generate --verify` runs the generated tests and demotes failing ones to `it.todo`;
  `--no-edge-cases` / `generator.edgeCases` turn the proposals off.
- Universal HTML dashboard: self-contained, light/dark, with overview, failures, coverage gauges and
  per-file table, filterable test explorer and execution history (tests, duration and coverage charts,
  new and recurring failures). History entries now record up to 25 failed test names.
- Flaky test detection. `kuwasafe test --rerun-failed [n]` (or `execution.rerunFailed`) runs the failed test
  files again, without coverage, up to `n` times (1-5); a test that then passes is reported as flaky
  ("confirmed": same code, both outcomes) instead of failing the run, and `--fail-on-flaky` /
  `execution.failOnFlaky` makes such a run exit with code 1. From the run history, `kuwasafe flaky
  [--window n] [--json] [--fail]` also lists tests that passed and failed on the same git revision
  ("confirmed") or keep alternating between passing and failing across changing code ("suspected", a
  heuristic). Flaky tests appear in the terminal report, a new Flaky section of the HTML dashboard, the
  JSON report and as `<flakyFailure>` in JUnit. History entries now also record the re-run flaky tests, the
  test files that ran and a fingerprint of the tested code (git HEAD plus a hash of uncommitted changes;
  read-only git commands, never a shell).
- Helper subpaths: `kuwasafe-js/mocking`, `/react`, `/vue`, `/next`, `/nest`, `/express`, `/node`.
- ESM and CommonJS builds with bundled type declarations and a `typesVersions` map for classic TypeScript
  resolution.
