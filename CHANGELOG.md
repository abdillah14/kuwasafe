# Changelog

All notable changes to `kuwasafe-js` are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project follows
[Semantic Versioning](https://semver.org/).

## [0.1.0] - Unreleased

First release candidate.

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
- Smart test generation: statically derived edge cases (exact return values per branch, thrown errors with
  type and message, `null` dereferences, boundaries, invalid inputs, determinism) without executing user
  code. `generate --verify` runs the generated tests and demotes failing ones to `it.todo`;
  `--no-edge-cases` / `generator.edgeCases` turn the proposals off.
- Universal HTML dashboard: self-contained, light/dark, with overview, failures, coverage gauges and
  per-file table, filterable test explorer and execution history (tests, duration and coverage charts,
  new and recurring failures). History entries now record up to 20 failed test names.
- Helper subpaths: `kuwasafe-js/mocking`, `/react`, `/vue`, `/next`, `/nest`, `/express`, `/node`.
- ESM and CommonJS builds with bundled type declarations and a `typesVersions` map for classic TypeScript
  resolution.
