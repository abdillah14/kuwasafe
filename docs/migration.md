# Migration guides

kuwasafe JS is a layer on top of Vitest and Jest; it does not replace them. "Migrating" means adding
kuwasafe to a project that already has tests. Nothing is converted or rewritten automatically, and your
runner configuration and tests are never overwritten.

## From plain Vitest

1. `npm install --save-dev kuwasafe-js`
2. `npx kuwasafe init --dry-run`, then `npx kuwasafe init`.
   - An existing `vitest.config.*` is kept. If your config lacks something the adapter needs (for example
     `environment: 'jsdom'` or a setup file for a React project), `init` prints it as a manual step.
   - Missing dev dependencies (for example the coverage provider) are offered for installation.
3. Keep using `npx vitest` if you like; `npx kuwasafe test` runs the same Vitest with a failure summary,
   reports, history and kuwasafe's threshold handling.
4. Move coverage thresholds from `vitest.config` to `kuwasafe.config.ts` (`coverage.thresholds`) if you want
   kuwasafe's exit code 3 and per-file reporting. Thresholds left in the Vitest config remain Vitest's
   own concern: Vitest reports them and fails its own process.
5. Optionally run `npx kuwasafe generate src --dry-run` to see which tests it would add for untested files.

## From plain Jest

1. `npm install --save-dev kuwasafe-js`
2. `npx kuwasafe init --runner jest`. An existing `jest.config.*` is kept; kuwasafe detects Jest from the
   dependency or config.
3. `npx kuwasafe test` runs Jest (`--json` output is collected from Jest's JSON reporter).
4. Generated tests use `describe`/`it`/`expect` globals and import from `kuwasafe-js/mocking` when they
   need helpers. Because Jest does not expose `jest` as a global inside modules, register it once per
   test file or in a setup file: `configureMocking(jest)`.
5. TypeScript projects need `ts-jest` (or your own transform); `init` lists it as a missing dependency if
   it is absent. With `moduleResolution: "node"` in `tsconfig.json`, `kuwasafe-js/mocking`
   resolves through the package's `typesVersions`.
6. Jest ESM mode is not scaffolded.

## From Jest to Vitest (using kuwasafe as the harness)

kuwasafe does not convert Jest tests, but it can run both:

1. Add Vitest next to Jest and create `vitest.config.ts` with `kuwasafe init --runner vitest`.
2. Set `"runner": "vitest"` in `kuwasafe.config.ts` once the suite is converted; until then pass
   `--runner jest` / `--runner vitest` per command.
3. Typical manual changes when converting tests: replace `jest.fn` / `jest.mock` / `jest.spyOn` with
   `vi.fn` / `vi.mock` / `vi.spyOn`, replace `jest.useFakeTimers()` with `vi.useFakeTimers()`, import
   `describe`, `it`, `expect`, `vi` from `vitest` (or enable `globals: true`). The helpers in
   `kuwasafe-js/mocking` work with both runners, so tests written with them need no change.

## From Create React App or other setups

If your project has Jest through `react-scripts`, kuwasafe detects React and the existing Jest setup but
does not generate Jest configuration for React; keep running through your scripts or move to Vitest with
`kuwasafe init --runner vitest`.
