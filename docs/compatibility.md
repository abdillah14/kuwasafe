# Compatibility

This page lists only what has been **verified**. "Verified" means that `npm run test:e2e` installed the
project's dependencies from the npm registry, installed the packed `kuwasafe-js` tarball, and then
succeeded at `detect`, `init` (including installing dependencies), `doctor`, a second idempotent `init`,
`generate`, `test` (generated and example tests pass), `coverage` with a threshold, and `report` for the
example in `examples/`.

## Verified matrix

| Example (`examples/`) | Stack                                                                    | Runner (version)                                   |
| --------------------- | ------------------------------------------------------------------------ | -------------------------------------------------- |
| `node-ts-example`     | TypeScript 5.9, ESM                                                      | Vitest 5.1                                         |
| `node-js-example`     | JavaScript (ESM)                                                         | Vitest 5.1                                         |
| `jest-example`        | TypeScript 5.9, existing Jest setup                                      | Jest 30 + ts-jest 29.4                             |
| `express-example`     | Express 5.1, `@types/express` 5                                          | Vitest 5.1 + supertest 7                           |
| `react-example`       | React 19.2, Vite 8, `@vitejs/plugin-react` 6                             | Vitest 5.1 + Testing Library 16                    |
| `react18-example`     | React 18.3, Vite 8                                                       | Vitest 5.1 + Testing Library 16                    |
| `vue-example`         | Vue 3.5, Pinia 3, Vue Router 4.5, Vite 8, `@vitejs/plugin-vue` 6         | Vitest 5.1 + `@vue/test-utils` 2                   |
| `next-example`        | Next.js 16 (App Router: route handlers, client component, server action) | Vitest 5.1                                         |
| `nest-example`        | NestJS 11 (controller, service, guard, interceptor, pipe)                | Vitest 5.1 + `unplugin-swc` + `@nestjs/testing` 11 |

## Node.js

kuwasafe itself (the CLI and the library) runs on **Node.js 18.19 or newer** (`engines` field, checked by
`doctor`; older releases get a clear error instead of a stack trace). The test runner it scaffolds has to
run on your Node.js too, and the newest runners do not, so the versions `kuwasafe init` installs follow the
Node.js that runs it:

| Node.js running kuwasafe   | Vitest (+ coverage) | Vite plugins                     | jsdom | Other                              |
| -------------------------- | ------------------- | -------------------------------- | ----- | ---------------------------------- |
| 22.22.2+, 24.15+, 26+      | 5.1                 | `plugin-react` 6, `plugin-vue` 6 | 31    | `@nestjs/testing` 11               |
| 22.12 to 22.22.1, 24.0-14  | 5.1                 | `plugin-react` 6, `plugin-vue` 6 | 27    | `@nestjs/testing` 11               |
| 20.19 to 20.x              | 4.1                 | `plugin-react` 5, `plugin-vue` 6 | 27    | `@nestjs/testing` 11, happy-dom 20 |
| 18.19 to 20.18, 22.0-22.11 | 2.1                 | `plugin-react` 4, `plugin-vue` 5 | 26    | `@nestjs/testing` 10, happy-dom 15 |

Jest 30 and ts-jest 29 support Node.js 18.14 and newer, so Jest setups are the same on every release.
`kuwasafe doctor` also reads the installed runner's own `engines.node` and fails when it does not support
the Node.js you are on (for example Vitest 5 on Node 20), with a hint.

Frameworks have their own floor: Next.js 16 needs Node.js 20.9 and NestJS 11 needs Node.js 20, so on
Node.js 18 use Next.js 15 or older and NestJS 10 (not verified, see below).

What was run, with `node scripts/run-e2e.mjs --node <node>` (the CLI and the test runner execute on the
given Node.js; npm runs on the current one) against the real example projects:

| Node.js               | Examples verified end to end                                                       |
| --------------------- | ---------------------------------------------------------------------------------- |
| 18.19.0 (the minimum) | node-ts, node-js, express, react, react18, vue, jest (Next.js and NestJS need 20+) |
| 20.19.0               | all 9                                                                              |
| 22.12.0               | node-ts, react, react18, vue                                                       |
| 24.17.0               | all 9                                                                              |
| 26.15.0               | all 9                                                                              |

The repository's unit and integration suite (321 tests) passes on Node.js 24.17 and 26.15. On Node 18 and
20 the CLI is verified through the example projects above rather than the unit suite, because this
repository's own tooling (Vitest 5, tsup) needs Node.js 22. The 18.19 and 20.19 runs used the Windows
builds of those releases; the CI workflow repeats them on Linux (`older-node` job) and runs the suite on
Node 22, 24 and 26 on Ubuntu, Windows and macOS. Consult the workflow runs for the current status.

## Not verified

These may work but have not been exercised end to end, so they are not claimed as supported:

- NestJS 12 (the examples and recommended `@nestjs/testing` range target 11)
- Vue Router 5, Pinia 4, Vue 2, Nuxt
- Next.js Pages Router as a complete project (the `pages/api` generator is unit-tested only), Next.js
  versions other than 16
- Vitest versions other than the ones in the Node.js table above (a project that already has, say,
  Vitest 3 keeps it; `doctor` warns when it is outside the tested range), Jest versions other than 30.x;
  Jest ESM mode
- Node.js 21, 23 and 25 (odd-numbered releases), Node.js 18.0 to 18.18 (`execa` 9 needs 18.19)
- Next.js older than 16 and NestJS 10 (what you would use on Node.js 18); the `@nestjs/testing` 10 and
  Vite 5 ranges for Node.js 18 are scaffolded from their published `engines`, with Nest verified only on
  Node.js 20+
- Vitest's `istanbul` coverage provider and the `happy-dom` environment (covered by unit tests of the
  scaffolding, not by an end-to-end project)
- Playwright (`test --e2e` only forwards to an installed `@playwright/test`)
- pnpm and Yarn as the package manager for dependency installation (detection and command construction are
  unit-tested; the end-to-end suite uses npm)
- Windows is exercised by the maintainers' local runs; macOS and Linux by CI only

## Dependency ranges kuwasafe installs

`kuwasafe init` installs these ranges when the dependency is missing and you are on Node.js 22.22.2 or
newer (`packages/core/src/versions.ts`; older Node.js releases get the ranges listed in the Node.js
section above); `node scripts/check-versions.mjs` compares them with the latest published versions.

| Package                                                      | Range     |     | Package                           | Range               |
| ------------------------------------------------------------ | --------- | --- | --------------------------------- | ------------------- |
| `vitest`, `@vitest/coverage-v8`, `@vitest/coverage-istanbul` | `^5.1.0`  |     | `jest` / `jest-environment-jsdom` | `^30.2.0`           |
| `jsdom`                                                      | `^31.1.0` |     | `ts-jest`                         | `^29.4.0`           |
| `happy-dom`                                                  | `^21.0.4` |     | `@types/jest`                     | `^30.0.0`           |
| `@testing-library/react`                                     | `^16.3.0` |     | `supertest` / `@types/supertest`  | `^7.1.0` / `^7.2.0` |
| `@testing-library/dom`                                       | `^10.4.0` |     | `@nestjs/testing`                 | `^11.1.0`           |
| `@testing-library/jest-dom`                                  | `^8.0.0`  |     | `unplugin-swc`                    | `^2.0.0`            |
| `@testing-library/user-event`                                | `^14.6.0` |     | `@swc/core`                       | `^1.15.0`           |
| `@vitejs/plugin-react`                                       | `^6.3.0`  |     | `@vue/test-utils`                 | `^2.6.0`            |
| `@vitejs/plugin-vue`                                         | `^6.1.0`  |     |                                   |                     |
