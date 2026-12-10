# Frameworks

Each framework is an adapter that implements the same interface (see [architecture](architecture.md)).
`kuwasafe detect` shows what was found; `kuwasafe list adapters` shows the installed adapters. Detection
returns a confidence score (0-1) with the evidence behind it. Several frameworks can be detected in one
project; the adapter with the highest priority wins for scaffolding (Next.js 90, NestJS 80, React and Vue
60, Express 50, Node.js 10), while `generate` tries the detected adapters in order and falls back to the
Node.js adapter.
Override with `framework` in the config or `--framework <id>`.

Only versions listed in [compatibility](compatibility.md) are verified end to end.

## Node.js, JavaScript and TypeScript (`node`)

- Detected from `package.json` (`type`, `engines`, ...) and `tsconfig.json`, and used as the fallback when
  nothing else matches.
- Runners: Vitest (scaffolded) and Jest (scaffolded for CommonJS projects through `ts-jest` for TypeScript).
  An existing `jest.config.*` is kept.
- Generation: exported functions and classes (see [generation](generation.md)).
- Helpers (`kuwasafe-js/node`, plus everything in `kuwasafe-js/mocking`): `withTempDir`, `collectStream`,
  `createReadable`, `createWritableSink`, `waitForEvent`, `captureError`, `captureRejection`, `mockEnv`,
  `withEnv`, `mockTimers`, `mockFetch`, `createAutoMock`, `createMockRepository`, `createServiceMock`.
- Limits: stream, event-emitter and filesystem code needs hand-written tests; Jest ESM mode is not scaffolded.

## React (`react`)

- Detected from the `react`, `react-dom` and `@types/react` dependencies, JSX/TSX files and imports from
  `react`.
- Scaffold: Vitest + `jsdom` + `@vitejs/plugin-react` + Testing Library (`@testing-library/react`,
  `/dom`, `/jest-dom`, `/user-event`), a setup file that registers jest-dom matchers and cleans up.
- Generation: components (render smoke test, prop variations, accessibility roles) and hooks
  (`renderHook`). User flows become `it.todo` items.
- Helpers (`kuwasafe-js/react`): everything commonly used from Testing Library (`render`, `screen`,
  `fireEvent`, `waitFor`, `within`, `renderHook`, `act`, `cleanup`, `userEvent`) plus
  `renderWithProviders`, `renderHookWithProviders`, `composeProviders`, `mockComponent`, `createMockFn`.
- Verified: React 18 and 19.

## Vue (`vue`)

- Detected from the `vue` dependency, `.vue` files and related dependencies (`vue-router`, `pinia`, ...).
- Scaffold: Vitest + `jsdom` + `@vitejs/plugin-vue` + `@vue/test-utils`.
- Generation: single-file components (mount, props, slots) and composables. Components that use Pinia
  stores or Vue Router get the plugins installed in the generated `mount` call (with a review note).
  Emitted events become `it.todo` items.
- Helpers (`kuwasafe-js/vue`): `mountWithPlugins`, `createTestPinia`, `createTestRouter`, `withSetup`,
  `createMockFn`. They load `pinia` / `vue-router` lazily.
- Limits: Vue 3 only; Vue 2 and Nuxt-specific features are not supported.

## Next.js (`next`)

- Detected from `next`, `next.config.*` and files in the `app/` or `pages/` folders.
- Scaffold: Vitest + `jsdom` + the React tooling, a setup file with a default mock of `next/navigation`,
  and an example route handler test that runs in the Node environment.
- Generation: route handlers (`app/**/route.ts`), `pages/api` handlers, client components, utilities.
  Handlers are called directly in a Node environment; async Server Components are awaited and rendered as
  plain elements.
- Helpers (`kuwasafe-js/next`): `nextRouter`, `nextNavigationMock`, `resetNextNavigationMock`,
  `setMockPathname`, `setMockSearchParams`, `setMockParams`, `createNextHeadersMock`, `createRouteContext`,
  `createMockApiRequest`, `createMockApiResponse`, `mockEnv`, `mockFetch`.
- Limits: these are unit/component tests. Routing, middleware, streaming, caching, `next/font`, image
  optimisation and Server Actions invoked through forms are not exercised; use Playwright for those.
- Verified: Next.js 16 App Router.

## NestJS (`nest`)

- Detected from `@nestjs/core` / `@nestjs/common`, `nest-cli.json` and source files using Nest decorators.
- Scaffold: Vitest with `unplugin-swc` and `@swc/core` (esbuild does not emit decorator metadata, which
  Nest's dependency injection needs), `@nestjs/testing`, `supertest`.
- Generation: providers/services, controllers, guards, pipes, interceptors, filters. Dependencies are
  replaced with auto-mocks; business rules become `it.todo` items. Module tests that import databases or
  queues are emitted as `it.todo`.
- Helpers (`kuwasafe-js/nest`): `Test`, `createTestApp`, `mockProvider`, `createMockExecutionContext`,
  `createMockArgumentsHost`, `createMockCallHandler`, `createAutoMock`, `createMockRequest`,
  `createMockResponse`, `mockEnv`, `withEnv`, `mockTimers`.
- Limits: TypeScript only. Verified with NestJS 11.

## Express (`express`)

- Detected from the `express` / `@types/express` dependencies and source that creates an Express app or router.
- Scaffold: Vitest (node environment) + `supertest` + `@types/supertest` for TypeScript.
- Generation: route handlers found as literal `app.get('/path', ...)` / `router.post(...)` calls and
  middleware functions (smoke tests asserting `status < 500`).
- Helpers (`kuwasafe-js/express`): `runMiddleware`, `createMockRequest`, `createMockResponse`, `mockEnv`,
  `mockFetch`, `mockTimers`, `createAutoMock`.
- Limits: dynamically registered routes are not discovered; routers are mounted at `/` in generated tests.
- Verified: Express 5.

## Monorepos

kuwasafe detects npm, pnpm and Yarn workspaces and lists them in `detect` and `doctor`. Run commands per
package with `--cwd <package>`; each package gets its own detection and config.

## Adding a custom adapter

Adapters can be registered programmatically (see [api](api.md#custom-adapters)). They are not discovered
from the configuration file.
