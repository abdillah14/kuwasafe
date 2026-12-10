import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable, type Writable } from 'node:stream';
import type { EventEmitter } from 'node:events';

export {
  mockEnv,
  withEnv,
  mockTimers,
  createAutoMock,
  createMockRepository,
  createServiceMock,
  mockFetch,
} from '@kuwasafe/mocking';

/** Reads a stream to the end and returns its content as a UTF-8 string. */
export async function collectStream(stream: AsyncIterable<string | Uint8Array>): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream)
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8');
}

/** Creates a readable stream that emits the given chunks, then ends. */
export function createReadable(chunks: Array<string | Uint8Array>): Readable {
  return Readable.from(chunks, { objectMode: false });
}

/** Creates a writable-like sink that records everything written to it (useful for stdout/stderr injection). */
export function createWritableSink(): { stream: Pick<Writable, 'write'>; output(): string } {
  const parts: string[] = [];
  return {
    stream: {
      write(chunk: unknown): boolean {
        parts.push(
          typeof chunk === 'string' ? chunk : Buffer.from(chunk as Uint8Array).toString('utf8'),
        );
        return true;
      },
    },
    output: () => parts.join(''),
  };
}

/** Resolves with the arguments of the next `event`, or rejects after `timeoutMs`. */
export function waitForEvent(
  emitter: EventEmitter,
  event: string | symbol,
  timeoutMs = 1000,
): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      emitter.off(event, onEvent);
      reject(new Error(`Timed out after ${timeoutMs}ms waiting for event "${String(event)}"`));
    }, timeoutMs);
    const onEvent = (...args: unknown[]): void => {
      clearTimeout(timer);
      resolve(args);
    };
    emitter.once(event, onEvent);
  });
}

/** Creates a unique temporary directory, runs `callback` with it, and always removes it afterwards. */
export async function withTempDir<T>(callback: (dir: string) => Promise<T> | T): Promise<T> {
  const dir = await mkdtemp(path.join(tmpdir(), 'kuwasafe-'));
  try {
    return await callback(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Awaits a promise that is expected to reject and returns the error (fails if it resolves). */
export async function captureRejection<E extends Error = Error>(
  promise: Promise<unknown>,
): Promise<E> {
  try {
    await promise;
  } catch (error) {
    return error as E;
  }
  throw new Error('Expected the promise to reject, but it resolved.');
}

/** Calls `callback` and returns the error it throws (fails if it does not throw). */
export function captureError<E extends Error = Error>(callback: () => unknown): E {
  try {
    callback();
  } catch (error) {
    return error as E;
  }
  throw new Error('Expected the function to throw, but it did not.');
}
