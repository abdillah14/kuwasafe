import type {
  CallHandler,
  ExecutionContext,
  INestApplication,
  ModuleMetadata,
  Type,
} from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { of, type Observable } from 'rxjs';
import {
  createAutoMock,
  createFn,
  createMockRequest,
  createMockResponse,
  type MockFunction,
  type MockRequest,
  type MockRequestInit,
  type MockResponse,
} from '@kuwasafe/mocking';

export {
  createAutoMock,
  createMockRequest,
  createMockResponse,
  mockEnv,
  withEnv,
  mockTimers,
} from '@kuwasafe/mocking';
export { Test } from '@nestjs/testing';
export type { TestingModule } from '@nestjs/testing';

export interface MockExecutionContextOptions extends MockRequestInit {
  /** Value returned by `context.getHandler()`; defaults to a no-op function. */
  handler?: (...args: never[]) => unknown;
  /** Value returned by `context.getClass()`. */
  controller?: Type<unknown>;
  /** Existing response mock to reuse. */
  response?: MockResponse;
  /** The authenticated user attached to the request (`request.user`). */
  user?: unknown;
}

export interface MockExecutionContext extends ExecutionContext {
  request: MockRequest & { user?: unknown };
  response: MockResponse;
}

function buildHost(options: MockExecutionContextOptions): MockExecutionContext {
  const request = createMockRequest(options) as MockRequest & { user?: unknown };
  if (options.user !== undefined) request.user = options.user;
  const response = options.response ?? createMockResponse();
  const handler = options.handler ?? function handler(): void {};
  const controller = options.controller ?? (class MockController {} as Type<unknown>);
  const http = {
    getRequest: () => request,
    getResponse: () => response,
    getNext: () => createFn(),
  };
  const unsupported = (kind: string) => () => {
    throw new Error(
      `createMockExecutionContext() only supports HTTP contexts; ${kind} is not available.`,
    );
  };
  const context = {
    request,
    response,
    getType: () => 'http',
    getHandler: () => handler,
    getClass: () => controller,
    getArgs: () => [request, response, http.getNext()],
    getArgByIndex: (index: number) => [request, response, http.getNext()][index],
    switchToHttp: () => http,
    switchToRpc: unsupported('RPC'),
    switchToWs: unsupported('WebSocket'),
  };
  return context as unknown as MockExecutionContext;
}

/**
 * Builds an `ExecutionContext` for guards and interceptors. `request` and `response`
 * are also available on the returned object for assertions.
 */
export function createMockExecutionContext(
  options: MockExecutionContextOptions = {},
): MockExecutionContext {
  return buildHost(options);
}

/** Builds an `ArgumentsHost` for exception filters. */
export function createMockArgumentsHost(options: MockExecutionContextOptions = {}): {
  host: MockExecutionContext;
  request: MockExecutionContext['request'];
  response: MockResponse;
} {
  const host = buildHost(options);
  return { host, request: host.request, response: host.response };
}

export interface MockCallHandler extends CallHandler {
  handle: MockFunction;
}

/** A `CallHandler` whose `handle()` emits `value` (or the result of a factory) once. */
export function createMockCallHandler(value: unknown = undefined): MockCallHandler {
  const handle = createFn().mockImplementation((): Observable<unknown> =>
    of(typeof value === 'function' ? (value as () => unknown)() : value),
  );
  return { handle } as MockCallHandler;
}

export interface ProviderOverride {
  provide: unknown;
  useValue: unknown;
}

/** `{ provide, useValue }` with an auto-mock, optionally pre-filled with the given implementations. */
export function mockProvider(
  token: unknown,
  implementation: Record<string, unknown> = {},
): ProviderOverride {
  return { provide: token, useValue: createAutoMock(implementation) };
}

export interface CreateTestAppOptions {
  /** Providers replaced after compilation (`overrideProvider(token).useValue(value)`). */
  overrides?: ProviderOverride[];
  /** Called before `app.init()` for global pipes, filters, prefixes, etc. */
  configure?: (app: INestApplication) => void | Promise<void>;
}

export interface TestApp {
  app: INestApplication;
  moduleRef: TestingModule;
  /** HTTP server to pass to supertest: `request(testApp.server).get('/')`. */
  server: ReturnType<INestApplication['getHttpServer']>;
  close: () => Promise<void>;
}

/** Compiles a testing module, creates the HTTP application and initialises it. */
export async function createTestApp(
  metadata: ModuleMetadata,
  options: CreateTestAppOptions = {},
): Promise<TestApp> {
  let builder = Test.createTestingModule(metadata);
  for (const override of options.overrides ?? []) {
    builder = builder.overrideProvider(override.provide as never).useValue(override.useValue);
  }
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication();
  await options.configure?.(app);
  await app.init();
  return { app, moduleRef, server: app.getHttpServer(), close: () => app.close() };
}
