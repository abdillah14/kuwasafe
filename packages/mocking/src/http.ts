import { createFn, type MockFunction } from './runner.js';

export interface MockRequestInit {
  method?: string;
  url?: string;
  path?: string;
  headers?: Record<string, string | string[] | undefined>;
  query?: Record<string, unknown>;
  params?: Record<string, string>;
  body?: unknown;
  cookies?: Record<string, string>;
  /** Any additional properties (e.g. `user`, `session`) copied onto the request. */
  extra?: Record<string, unknown>;
}

export interface MockRequest {
  method: string;
  url: string;
  originalUrl: string;
  path: string;
  headers: Record<string, string | string[] | undefined>;
  query: Record<string, unknown>;
  params: Record<string, string>;
  body: unknown;
  cookies: Record<string, string>;
  get(name: string): string | undefined;
  header(name: string): string | undefined;
  [key: string]: unknown;
}

/** A request shaped like Express' (and Next.js pages API) `req`, enough for middleware and handler tests. */
export function createMockRequest(init: MockRequestInit = {}): MockRequest {
  const url = init.url ?? init.path ?? '/';
  const headers: Record<string, string | string[] | undefined> = {};
  for (const [name, value] of Object.entries(init.headers ?? {}))
    headers[name.toLowerCase()] = value;
  const read = (name: string): string | undefined => {
    const value = headers[name.toLowerCase()];
    return Array.isArray(value) ? value[0] : value;
  };
  const request: MockRequest = {
    method: (init.method ?? 'GET').toUpperCase(),
    url,
    originalUrl: url,
    path: init.path ?? url.split('?')[0] ?? '/',
    headers,
    query: init.query ?? {},
    params: init.params ?? {},
    body: init.body ?? {},
    cookies: init.cookies ?? {},
    get: read,
    header: read,
    ...init.extra,
  };
  return request;
}

export interface MockResponse {
  statusCode: number;
  headersSent: boolean;
  locals: Record<string, unknown>;
  status: MockFunction;
  sendStatus: MockFunction;
  json: MockFunction;
  send: MockFunction;
  end: MockFunction;
  redirect: MockFunction;
  set: MockFunction;
  setHeader: MockFunction;
  header: MockFunction;
  type: MockFunction;
  cookie: MockFunction;
  clearCookie: MockFunction;
  write: MockFunction;
  getHeader(name: string): unknown;
  /** True once `json`, `send`, `end`, `redirect` or `sendStatus` was called. */
  isEnded(): boolean;
  /** The payload passed to `json`/`send`/`end`. */
  getBody(): unknown;
  getHeaders(): Record<string, unknown>;
  [key: string]: unknown;
}

/**
 * A chainable response double compatible with Express and the Next.js pages API. Methods are real
 * spies from the active runner, so `expect(res.status).toHaveBeenCalledWith(404)` works.
 */
export function createMockResponse(): MockResponse {
  const headers: Record<string, unknown> = {};
  let body: unknown;
  let ended = false;

  const res = {} as MockResponse;
  res.statusCode = 200;
  res.headersSent = false;
  res.locals = {};

  const finish = (payload?: unknown): MockResponse => {
    if (payload !== undefined) body = payload;
    ended = true;
    res.headersSent = true;
    return res;
  };
  const setHeader = (name: unknown, value: unknown): MockResponse => {
    if (typeof name === 'object' && name !== null) {
      for (const [key, v] of Object.entries(name)) headers[key.toLowerCase()] = v;
    } else headers[String(name).toLowerCase()] = value;
    return res;
  };

  res.status = createFn().mockImplementation((code: number) => {
    res.statusCode = code;
    return res;
  });
  res.sendStatus = createFn().mockImplementation((code: number) => {
    res.statusCode = code;
    return finish(String(code));
  });
  res.json = createFn().mockImplementation((payload: unknown) => {
    headers['content-type'] ??= 'application/json';
    return finish(payload);
  });
  res.send = createFn().mockImplementation((payload: unknown) => finish(payload));
  res.end = createFn().mockImplementation((payload?: unknown) => finish(payload));
  res.redirect = createFn().mockImplementation((statusOrUrl: unknown, maybeUrl?: unknown) => {
    res.statusCode = typeof statusOrUrl === 'number' ? statusOrUrl : 302;
    headers['location'] = typeof statusOrUrl === 'number' ? maybeUrl : statusOrUrl;
    return finish();
  });
  res.set = createFn().mockImplementation(setHeader);
  res.setHeader = createFn().mockImplementation(setHeader);
  res.header = createFn().mockImplementation(setHeader);
  res.type = createFn().mockImplementation((value: unknown) => setHeader('content-type', value));
  res.cookie = createFn().mockImplementation(() => res);
  res.clearCookie = createFn().mockImplementation(() => res);
  res.write = createFn().mockImplementation(() => true);
  res.getHeader = (name: string) => headers[name.toLowerCase()];
  res.getHeaders = () => ({ ...headers });
  res.isEnded = () => ended;
  res.getBody = () => body;
  return res;
}
