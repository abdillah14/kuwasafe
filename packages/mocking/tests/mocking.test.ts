import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  configureMocking,
  createAutoMock,
  createFn,
  createMockRepository,
  createMockRequest,
  createMockResponse,
  createServiceMock,
  getRunnerApi,
  mockEnv,
  mockFetch,
  mockTimers,
  resetMockingConfiguration,
  withEnv,
} from '../src/index.js';

beforeEach(() => configureMocking(vi));
afterEach(() => {
  resetMockingConfiguration();
  vi.useRealTimers();
});

describe('runner resolution', () => {
  it('fails with guidance when no runner API is available', () => {
    resetMockingConfiguration();
    expect(() => getRunnerApi()).toThrowError(/configureMocking/);
  });

  it('falls back to the global vi/jest objects', () => {
    resetMockingConfiguration();
    (globalThis as Record<string, unknown>)['vi'] = vi;
    try {
      expect(typeof getRunnerApi().fn).toBe('function');
    } finally {
      delete (globalThis as Record<string, unknown>)['vi'];
    }
  });

  it('accepts a custom spy factory', () => {
    const spy = vi.fn();
    expect(createFn(() => spy as never)).toBe(spy);
  });
});

describe('environment mocking', () => {
  it('sets, deletes and restores variables', () => {
    process.env['TF_A'] = 'original';
    delete process.env['TF_B'];
    const handle = mockEnv({ TF_A: 'changed', TF_B: 'new', TF_GONE: undefined });
    expect(process.env['TF_A']).toBe('changed');
    expect(process.env['TF_B']).toBe('new');
    handle.restore();
    handle.restore();
    expect(process.env['TF_A']).toBe('original');
    expect(process.env['TF_B']).toBeUndefined();
    delete process.env['TF_A'];
  });

  it('withEnv restores even when the callback throws', async () => {
    await expect(
      withEnv({ TF_C: '1' }, () => {
        expect(process.env['TF_C']).toBe('1');
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(process.env['TF_C']).toBeUndefined();
    expect(await withEnv({ TF_C: '2' }, async () => process.env['TF_C'])).toBe('2');
  });
});

describe('timers', () => {
  it('controls time through the runner', () => {
    const timers = mockTimers({ now: new Date('2024-01-01T00:00:00Z') });
    const callback = vi.fn();
    setTimeout(callback, 1000);
    timers.advance(999);
    expect(callback).not.toHaveBeenCalled();
    timers.advance(1);
    expect(callback).toHaveBeenCalledTimes(1);
    expect(new Date().getUTCFullYear()).toBe(2024);
    setTimeout(callback, 10);
    timers.runPending();
    setTimeout(callback, 10);
    timers.runAll();
    timers.setTime(new Date('2030-06-01T00:00:00Z'));
    expect(new Date().getUTCFullYear()).toBe(2030);
    timers.restore();
    expect(callback).toHaveBeenCalledTimes(3);
  });
});

describe('auto mocks and repositories', () => {
  interface Repo {
    findById(id: number): Promise<{ id: number }>;
    name: string;
  }

  it('creates spies lazily and keeps them stable', async () => {
    const repo = createAutoMock<Repo>({ name: 'users' });
    repo.findById.mockResolvedValue({ id: 7 });
    expect(await repo.findById(7)).toEqual({ id: 7 });
    expect(repo.findById).toBe(repo.findById);
    expect(repo.name).toBe('users');
    expect('findById' in repo).toBe(true);
    // not thenable: awaiting the mock itself must not hang
    expect(await Promise.resolve(repo)).toBe(repo);
  });

  it('builds repositories with only the listed methods', async () => {
    const repo = createMockRepository(['find', 'save']);
    repo.find.mockResolvedValue([1]);
    expect(await repo.find()).toEqual([1]);
    repo.resetAll();
    expect(repo.find()).toBeUndefined();
    expect(Object.keys(repo)).toEqual(['find', 'save']);
  });

  it('builds external service doubles with default results', async () => {
    const mailer = createServiceMock({ send: { ok: true } });
    expect(await mailer.send('a')).toEqual({ ok: true });
    expect(mailer.send).toHaveBeenCalledWith('a');
  });
});

describe('fetch mocking', () => {
  it('serves routes, records calls and restores fetch', async () => {
    const original = globalThis.fetch;
    const http = mockFetch({
      'GET https://api.example.com/users': { json: [{ id: 1 }] },
      'POST /submit': (request) => ({ status: 201, text: `got ${request.method}` }),
      'https://api.example.com/plain': { text: 'hello', headers: { 'x-test': '1' } },
    });
    const users = await fetch('https://api.example.com/users');
    expect(users.status).toBe(200);
    expect(users.headers.get('content-type')).toBe('application/json');
    expect(await users.json()).toEqual([{ id: 1 }]);

    const submit = await fetch('https://app.local/submit', {
      method: 'POST',
      body: '{"a":1}',
      headers: { 'content-type': 'application/json' },
    });
    expect(submit.status).toBe(201);
    expect(await submit.text()).toBe('got POST');
    expect(http.calls[1]).toMatchObject({ method: 'POST', body: '{"a":1}' });

    const plain = await fetch(new URL('https://api.example.com/plain'));
    expect(plain.headers.get('x-test')).toBe('1');

    http.on('GET https://api.example.com/fail', { error: 'offline' });
    await expect(fetch('https://api.example.com/fail')).rejects.toThrow('offline');
    http.on('GET https://api.example.com/slow', { error: new Error('custom') });
    await expect(fetch('https://api.example.com/slow')).rejects.toThrow('custom');
    http.on('GET https://api.example.com/delayed', { delayMs: 5, json: { ok: true } });
    expect((await (await fetch('https://api.example.com/delayed')).json()) as unknown).toEqual({
      ok: true,
    });

    await expect(fetch('https://unknown.example.com/')).rejects.toThrow(/no mock registered/);
    http.restore();
    http.restore();
    expect(globalThis.fetch).toBe(original);
  });
});

describe('http doubles', () => {
  it('creates a request with normalised headers', () => {
    const req = createMockRequest({
      method: 'post',
      path: '/users',
      headers: { Authorization: 'Bearer t', 'X-Multi': ['a', 'b'] },
      body: { name: 'a' },
      params: { id: '1' },
      extra: { user: { id: 9 } },
    });
    expect(req.method).toBe('POST');
    expect(req.get('authorization')).toBe('Bearer t');
    expect(req.header('X-Multi')).toBe('a');
    expect(req.user).toEqual({ id: 9 });
    expect(createMockRequest().url).toBe('/');
    expect(createMockRequest({ url: '/a?b=1' }).path).toBe('/a');
  });

  it('creates a chainable response that records state', () => {
    const res = createMockResponse();
    res.status(404).json({ error: 'nope' });
    expect(res.statusCode).toBe(404);
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.getBody()).toEqual({ error: 'nope' });
    expect(res.getHeader('Content-Type')).toBe('application/json');
    expect(res.isEnded()).toBe(true);
    expect(res.headersSent).toBe(true);

    const other = createMockResponse();
    expect(other.isEnded()).toBe(false);
    other.set({ 'X-A': '1' }).type('text/plain').cookie('a', 'b').clearCookie('a');
    other.setHeader('X-B', '2');
    other.header('X-C', '3');
    expect(other.getHeaders()).toMatchObject({
      'x-a': '1',
      'x-b': '2',
      'x-c': '3',
      'content-type': 'text/plain',
    });
    other.send('hi');
    expect(other.getBody()).toBe('hi');
    expect(other.write('x')).toBe(true);

    const redirect = createMockResponse();
    redirect.redirect('/login');
    expect(redirect.statusCode).toBe(302);
    expect(redirect.getHeader('location')).toBe('/login');
    const permanent = createMockResponse();
    permanent.redirect(301, '/new');
    expect(permanent.statusCode).toBe(301);
    const status = createMockResponse();
    status.sendStatus(204);
    expect(status.getBody()).toBe('204');
    const empty = createMockResponse();
    empty.end();
    expect(empty.isEnded()).toBe(true);
  });
});
