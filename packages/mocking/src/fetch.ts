export interface MockRoute {
  status?: number;
  headers?: Record<string, string>;
  /** Serialised as JSON with a `content-type: application/json` header. */
  json?: unknown;
  text?: string;
  /** Simulate a network failure. */
  error?: Error | string;
  /** Delay before responding, in milliseconds (real timers only). */
  delayMs?: number;
}

export type RouteHandler = MockRoute | ((request: Request) => MockRoute | Promise<MockRoute>);

export interface RecordedCall {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string | undefined;
}

export interface FetchMock {
  /** Every request received, in order. */
  readonly calls: RecordedCall[];
  /** Adds or replaces a route after creation. */
  on(route: string, handler: RouteHandler): void;
  /** Reinstalls the original `fetch`. */
  restore(): void;
}

function normalise(route: string): { method: string; url: string } {
  const match = /^([A-Za-z]+)\s+(.+)$/.exec(route.trim());
  return match
    ? { method: (match[1] as string).toUpperCase(), url: match[2] as string }
    : { method: 'GET', url: route.trim() };
}

/**
 * Replaces `globalThis.fetch` with a route table. Routes are written as `"METHOD url"` (method defaults
 * to GET). Requests without a matching route reject, so unexpected network access is never silent.
 * For richer scenarios (handlers, passthrough, GraphQL) use MSW, which kuwasafe recommends for
 * browser-like environments.
 */
export function mockFetch(routes: Record<string, RouteHandler> = {}): FetchMock {
  const table = new Map<string, RouteHandler>();
  const register = (route: string, handler: RouteHandler): void => {
    const { method, url } = normalise(route);
    table.set(`${method} ${url}`, handler);
  };
  for (const [route, handler] of Object.entries(routes)) register(route, handler);

  const original = globalThis.fetch;
  const calls: RecordedCall[] = [];

  const mocked = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const request = new Request(input instanceof URL ? input.toString() : input, init);
    const body = request.body ? await request.clone().text() : undefined;
    const headers: Record<string, string> = {};
    request.headers.forEach((value, key) => {
      headers[key] = value;
    });
    calls.push({ method: request.method, url: request.url, headers, body });

    const url = new URL(request.url);
    const candidates = [
      `${request.method} ${request.url}`,
      `${request.method} ${url.origin}${url.pathname}`,
      `${request.method} ${url.pathname}`,
    ];
    const key = candidates.find((candidate) => table.has(candidate));
    if (!key) {
      throw new Error(
        `mockFetch: no mock registered for ${request.method} ${request.url}. Registered: ${[...table.keys()].join(', ') || '(none)'}`,
      );
    }
    const handler = table.get(key) as RouteHandler;
    const route = typeof handler === 'function' ? await handler(request) : handler;
    if (route.delayMs) await new Promise((resolve) => setTimeout(resolve, route.delayMs));
    if (route.error) throw route.error instanceof Error ? route.error : new TypeError(route.error);
    const responseHeaders = new Headers(route.headers);
    let payload: string | null = route.text ?? null;
    if (route.json !== undefined) {
      payload = JSON.stringify(route.json);
      if (!responseHeaders.has('content-type'))
        responseHeaders.set('content-type', 'application/json');
    }
    return new Response(payload, { status: route.status ?? 200, headers: responseHeaders });
  };

  globalThis.fetch = mocked as typeof fetch;
  let restored = false;
  return {
    calls,
    on: register,
    restore() {
      if (restored) return;
      restored = true;
      globalThis.fetch = original;
    },
  };
}
