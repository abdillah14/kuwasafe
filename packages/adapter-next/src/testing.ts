import { createFn, type MockFunction, type MockRequestInit } from '@kuwasafe/mocking';

export {
  createMockRequest as createMockApiRequest,
  createMockResponse as createMockApiResponse,
  mockEnv,
  withEnv,
  mockFetch,
} from '@kuwasafe/mocking';
export type { MockRequestInit };

/** A thenable that is also a plain object, so it works for Next.js 14 (`params.id`) and 15+ (`await params`). */
export type RouteParams<T extends Record<string, string>> = Promise<T> & T;

/**
 * Builds the second argument of a route handler: `{ params }`.
 * `params` behaves both as an object and as a Promise, matching every supported Next.js version.
 */
export function createRouteContext<T extends Record<string, string>>(
  params: T,
): { params: RouteParams<T> } {
  return { params: Object.assign(Promise.resolve(params), params) as RouteParams<T> };
}

export interface NextRouterMock {
  push: MockFunction;
  replace: MockFunction;
  refresh: MockFunction;
  back: MockFunction;
  forward: MockFunction;
  prefetch: MockFunction;
}

/** The single router instance returned by the mocked `useRouter()`. Assert on it in your tests. */
export const nextRouter: NextRouterMock = {} as NextRouterMock;

// Spies are created on first access so that importing this module does not require the runner API
// (`vi`/`jest`) to be available yet.
const routerSpies = new Map<keyof NextRouterMock, MockFunction>();
for (const name of ['push', 'replace', 'refresh', 'back', 'forward', 'prefetch'] as const) {
  Object.defineProperty(nextRouter, name, {
    enumerable: true,
    get: () => {
      let spy = routerSpies.get(name);
      if (!spy) {
        spy = createFn();
        routerSpies.set(name, spy);
      }
      return spy;
    },
  });
}

const navigationState = {
  pathname: '/',
  search: '',
  params: {} as Record<string, string | string[]>,
};

export function setMockPathname(pathname: string): void {
  navigationState.pathname = pathname;
}

export function setMockSearchParams(search: string | Record<string, string>): void {
  navigationState.search =
    typeof search === 'string' ? search : new URLSearchParams(search).toString();
}

export function setMockParams(params: Record<string, string | string[]>): void {
  navigationState.params = params;
}

/** Module replacement for `next/navigation`. Used by the generated setup file. */
export const nextNavigationMock = {
  useRouter: () => nextRouter,
  usePathname: () => navigationState.pathname,
  useSearchParams: () => new URLSearchParams(navigationState.search),
  useParams: () => navigationState.params,
  useSelectedLayoutSegment: () => null,
  useSelectedLayoutSegments: () => [] as string[],
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
  permanentRedirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
};

/** Clears recorded navigation calls and resets pathname/search/params. Call it in `beforeEach`. */
export function resetNextNavigationMock(): void {
  for (const spy of Object.values(nextRouter)) (spy as MockFunction).mockReset();
  navigationState.pathname = '/';
  navigationState.search = '';
  navigationState.params = {};
}

/** Module replacement for `next/headers` with fixed cookies and headers. */
export function createNextHeadersMock(
  options: { cookies?: Record<string, string>; headers?: Record<string, string> } = {},
): {
  cookies: MockFunction;
  headers: MockFunction;
} {
  const jar = new Map(Object.entries(options.cookies ?? {}));
  const cookieStore = {
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) as string } : undefined),
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    has: (name: string) => jar.has(name),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  };
  return {
    cookies: createFn().mockResolvedValue(cookieStore),
    headers: createFn().mockImplementation(async () => new Headers(options.headers)),
  };
}
