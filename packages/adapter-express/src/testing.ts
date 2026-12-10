import type { Application, NextFunction } from 'express';
import {
  createFn,
  createMockRequest,
  createMockResponse,
  type MockFunction,
  type MockRequest,
  type MockResponse,
} from '@kuwasafe/mocking';

export {
  createMockRequest,
  createMockResponse,
  createAutoMock,
  mockEnv,
  withEnv,
  mockTimers,
  mockFetch,
} from '@kuwasafe/mocking';
export type { MockRequest, MockRequestInit, MockResponse } from '@kuwasafe/mocking';

export interface MiddlewareRun {
  req: MockRequest;
  res: MockResponse;
  next: MockFunction;
  /** True when `next()` was called (with or without an error). */
  calledNext: boolean;
  /** The argument passed to `next(error)`, if any. */
  error: unknown;
}

type AnyMiddleware = (req: never, res: never, next: NextFunction) => unknown;

/**
 * Runs a middleware against a mocked request and response and reports what happened.
 * Works with sync and async middleware.
 */
export async function runMiddleware(
  middleware: AnyMiddleware,
  init: Parameters<typeof createMockRequest>[0] = {},
): Promise<MiddlewareRun> {
  const req = createMockRequest(init);
  const res = createMockResponse();
  const next = createFn();
  await middleware(req as never, res as never, next as unknown as NextFunction);
  const call = next.mock.calls[0];
  return { req, res, next, calledNext: next.mock.calls.length > 0, error: call?.[0] };
}

/** Compile-time helper: type of a value that `supertest` accepts. */
export type TestableApp = Application | ((req: never, res: never) => void);
