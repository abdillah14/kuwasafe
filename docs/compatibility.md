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

- Required: **22.12 or newer** (`engines` field, checked by `doctor`).
- Verified locally: Node.js 24 (Windows). The CI workflow runs the unit/integration suite and the package
  verification on Node 22 and 24 on Ubuntu, Windows and macOS; consult the workflow runs for the current
  status.

## Not verified

These may work but have not been exercised end to end, so they are not claimed as supported:

- NestJS 12 (the examples and recommended `@nestjs/testing` range target 11)
- Vue Router 5, Pinia 4, Vue 2, Nuxt
- Next.js Pages Router as a complete project (the `pages/api` generator is unit-tested only), Next.js
  versions other than 16
- Vitest versions other than 5.x, Jest versions other than 30.x; Jest ESM mode
- Vitest's `istanbul` coverage provider and the `happy-dom` environment (covered by unit tests of the
  scaffolding, not by an end-to-end project)
- Playwright (`test --e2e` only forwards to an installed `@playwright/test`)
- pnpm and Yarn as the package manager for dependency installation (detection and command construction are
  unit-tested; the end-to-end suite uses npm)
- Windows is exercised by the maintainers' local runs; macOS and Linux by CI only

## Dependency ranges kuwasafe installs

`kuwasafe init` installs these ranges when the dependency is missing (`packages/core/src/versions.ts`);
`node scripts/check-versions.mjs` compares them with the latest published versions.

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
