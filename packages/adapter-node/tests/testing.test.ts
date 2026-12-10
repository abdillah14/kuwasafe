import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  captureError,
  captureRejection,
  collectStream,
  createReadable,
  createWritableSink,
  waitForEvent,
  withTempDir,
} from '../src/testing';

describe('streams', () => {
  it('createReadable emits chunks and collectStream reads them back', async () => {
    expect(await collectStream(createReadable(['a', 'b', Buffer.from('c')]))).toBe('abc');
  });

  it('collectStream accepts async iterables of bytes', async () => {
    async function* source(): AsyncGenerator<Uint8Array> {
      yield new TextEncoder().encode('héllo ');
      yield new TextEncoder().encode('wörld');
    }
    expect(await collectStream(source())).toBe('héllo wörld');
  });

  it('createWritableSink records strings and buffers', () => {
    const sink = createWritableSink();
    sink.stream.write('one ');
    sink.stream.write(Buffer.from('two'));
    expect(sink.output()).toBe('one two');
  });
});

describe('waitForEvent', () => {
  it('resolves with the event arguments', async () => {
    const emitter = new EventEmitter();
    const pending = waitForEvent(emitter, 'ready');
    emitter.emit('ready', 1, 'two');
    expect(await pending).toEqual([1, 'two']);
  });

  it('rejects after the timeout and removes its listener', async () => {
    const emitter = new EventEmitter();
    await expect(waitForEvent(emitter, 'never', 20)).rejects.toThrow(/Timed out after 20ms/);
    expect(emitter.listenerCount('never')).toBe(0);
  });
});

describe('withTempDir', () => {
  it('provides a directory and always removes it', async () => {
    let seen = '';
    const result = await withTempDir(async (dir) => {
      seen = dir;
      await writeFile(path.join(dir, 'a.txt'), 'x');
      expect(existsSync(path.join(dir, 'a.txt'))).toBe(true);
      return 42;
    });
    expect(result).toBe(42);
    expect(existsSync(seen)).toBe(false);
  });

  it('removes the directory when the callback throws', async () => {
    let seen = '';
    await expect(
      withTempDir((dir) => {
        seen = dir;
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(existsSync(seen)).toBe(false);
  });
});

describe('error capture', () => {
  it('captureRejection returns the rejection reason', async () => {
    const error = await captureRejection(Promise.reject(new RangeError('bad')));
    expect(error).toBeInstanceOf(RangeError);
  });

  it('captureRejection fails when the promise resolves', async () => {
    await expect(captureRejection(Promise.resolve(1))).rejects.toThrow(
      /expected the promise to reject/i,
    );
  });

  it('captureError returns the thrown error and fails when nothing is thrown', () => {
    expect(
      captureError(() => {
        throw new TypeError('x');
      }),
    ).toBeInstanceOf(TypeError);
    expect(() => captureError(() => 1)).toThrow(/did not/);
  });
});
