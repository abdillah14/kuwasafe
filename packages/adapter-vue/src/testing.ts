import { mount, type MountingOptions } from '@vue/test-utils';
import { createApp, defineComponent, h, type App, type Component, type Plugin } from 'vue';
import type { Router, RouteRecordRaw } from 'vue-router';

export * from '@vue/test-utils';
import { createFn } from '@kuwasafe/mocking';

export { createFn as createMockFn };

export interface WithSetupOptions {
  /** Plugins installed on the host app (router, pinia, i18n...). */
  plugins?: Plugin[];
  /** Values made available through `inject()`. */
  provide?: Record<string | symbol, unknown>;
}

/**
 * Runs a composable inside a real component `setup()` so lifecycle hooks (`onMounted`,
 * `onUnmounted`), `inject` and `watch` behave exactly as in an application.
 * Returns the composable's result and the app; call `app.unmount()` to trigger cleanup hooks.
 */
export function withSetup<T>(composable: () => T, options: WithSetupOptions = {}): [T, App] {
  let result!: T;
  const Host = defineComponent({
    setup() {
      result = composable();
      return () => h('div');
    },
  });
  const app = createApp(Host);
  for (const plugin of options.plugins ?? []) app.use(plugin);
  for (const key of Reflect.ownKeys(options.provide ?? {}))
    app.provide(key, (options.provide as Record<string | symbol, unknown>)[key]);
  const dom = (globalThis as unknown as { document?: { createElement(tag: string): unknown } })
    .document;
  if (!dom) throw new Error('withSetup() needs a DOM environment (jsdom or happy-dom).');
  app.mount(dom.createElement('div') as never);
  return [result, app];
}

export interface TestRouterOptions {
  initialRoute?: string;
}

/** Creates a router with in-memory history and waits for the initial navigation. Requires `vue-router`. */
export async function createTestRouter(
  routes: RouteRecordRaw[],
  options: TestRouterOptions = {},
): Promise<Router> {
  const { createRouter, createMemoryHistory } = await import('vue-router');
  const router = createRouter({ history: createMemoryHistory(), routes });
  await router.push(options.initialRoute ?? '/');
  await router.isReady();
  return router;
}

export interface TestPiniaOptions {
  /** Initial state per store id. */
  initialState?: Record<string, unknown>;
  /** Stub actions. Uses `@pinia/testing` when it is installed, otherwise actions run for real. */
  stubActions?: boolean;
}

/** Creates a fresh Pinia and makes it active. Requires `pinia`. */
export async function createTestPinia(
  options: TestPiniaOptions = {},
): Promise<import('pinia').Pinia> {
  const { createPinia, setActivePinia } = await import('pinia');
  let pinia: import('pinia').Pinia;
  if (options.stubActions !== undefined) {
    const specifier = '@pinia/testing';
    try {
      const testing = (await import(/* @vite-ignore */ specifier)) as {
        createTestingPinia: (o: Record<string, unknown>) => import('pinia').Pinia;
      };
      pinia = testing.createTestingPinia({
        stubActions: options.stubActions,
        initialState: options.initialState,
        createSpy: (implementation?: (...args: unknown[]) => unknown) => {
          const spy = createFn();
          return implementation ? spy.mockImplementation(implementation) : spy;
        },
      });
    } catch {
      throw new Error(
        'createTestPinia({ stubActions }) requires the optional dependency @pinia/testing.',
      );
    }
  } else {
    pinia = createPinia();
    if (options.initialState)
      pinia.state.value = { ...options.initialState } as typeof pinia.state.value;
  }
  setActivePinia(pinia);
  return pinia;
}

export interface MountWithPluginsOptions<P> extends Omit<MountingOptions<P>, 'global'> {
  router?: Router;
  pinia?: import('pinia').Pinia;
  global?: MountingOptions<P>['global'];
}

/** `mount` with router and/or Pinia installed as plugins. */
export function mountWithPlugins<P = Record<string, unknown>>(
  component: Component,
  options: MountWithPluginsOptions<P> = {},
): ReturnType<typeof mount> {
  const { router, pinia, global, ...rest } = options;
  const plugins = [
    ...(global?.plugins ?? []),
    ...(router ? [router] : []),
    ...(pinia ? [pinia] : []),
  ];
  return mount(component as never, { ...rest, global: { ...global, plugins } } as never);
}
