import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureMocking } from '@kuwasafe/mocking';
import {
  createNextHeadersMock,
  createRouteContext,
  nextNavigationMock,
  nextRouter,
  resetNextNavigationMock,
  setMockParams,
  setMockPathname,
  setMockSearchParams,
} from '../src/testing';

beforeAll(() => configureMocking(vi));
beforeEach(() => resetNextNavigationMock());

describe('createRouteContext', () => {
  it('supports both sync and awaited access to params', async () => {
    const { params } = createRouteContext({ id: '42' });
    expect(params.id).toBe('42');
    expect((await params).id).toBe('42');
  });
});

describe('navigation mock', () => {
  it('records router calls and resets them', () => {
    const router = nextNavigationMock.useRouter();
    router.push('/a');
    router.replace('/b');
    expect(nextRouter.push).toHaveBeenCalledWith('/a');
    expect(nextRouter.replace).toHaveBeenCalledWith('/b');
    resetNextNavigationMock();
    expect(nextRouter.push).not.toHaveBeenCalled();
  });

  it('serves pathname, search params and route params', () => {
    setMockPathname('/products/7');
    setMockSearchParams({ sort: 'asc', page: '2' });
    setMockParams({ id: '7', slug: ['a', 'b'] });
    expect(nextNavigationMock.usePathname()).toBe('/products/7');
    expect(nextNavigationMock.useSearchParams().get('sort')).toBe('asc');
    expect(nextNavigationMock.useParams()).toEqual({ id: '7', slug: ['a', 'b'] });
    setMockSearchParams('q=hello');
    expect(nextNavigationMock.useSearchParams().get('q')).toBe('hello');
  });

  it('resets state between tests', () => {
    expect(nextNavigationMock.usePathname()).toBe('/');
    expect(nextNavigationMock.useParams()).toEqual({});
    expect(nextNavigationMock.useSelectedLayoutSegment()).toBeNull();
    expect(nextNavigationMock.useSelectedLayoutSegments()).toEqual([]);
  });

  it('redirect and notFound throw the sentinel errors Next.js uses to unwind', () => {
    expect(() => nextNavigationMock.redirect('/login')).toThrow('NEXT_REDIRECT:/login');
    expect(() => nextNavigationMock.permanentRedirect('/new')).toThrow('NEXT_REDIRECT:/new');
    expect(() => nextNavigationMock.notFound()).toThrow('NEXT_NOT_FOUND');
  });
});

describe('createNextHeadersMock', () => {
  it('provides cookies and headers like next/headers', async () => {
    const mock = createNextHeadersMock({ cookies: { session: 'abc' }, headers: { 'x-test': '1' } });
    const cookies = (await mock.cookies()) as {
      get(name: string): { value: string } | undefined;
      has(name: string): boolean;
      set(n: string, v: string): void;
      delete(n: string): void;
      getAll(): unknown[];
    };
    expect(cookies.get('session')?.value).toBe('abc');
    expect(cookies.get('missing')).toBeUndefined();
    cookies.set('theme', 'dark');
    expect(cookies.has('theme')).toBe(true);
    expect(cookies.getAll()).toHaveLength(2);
    cookies.delete('theme');
    expect(cookies.has('theme')).toBe(false);
    const headers = (await mock.headers()) as Headers;
    expect(headers.get('x-test')).toBe('1');
  });

  it('works with no options', async () => {
    const mock = createNextHeadersMock();
    expect(((await mock.cookies()) as { getAll(): unknown[] }).getAll()).toEqual([]);
  });
});
