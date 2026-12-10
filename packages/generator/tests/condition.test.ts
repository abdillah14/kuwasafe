import { describe, expect, it } from 'vitest';
import {
  UNKNOWN,
  evaluate,
  evaluateTruth,
  identifiersIn,
  literalsIn,
  parseExpression,
  renderValue,
  search,
  valueKey,
  type Env,
  type ParamModel,
  type Result,
} from '../src/condition.js';

function expr(text: string) {
  const parsed = parseExpression(text);
  if (!parsed) throw new Error(`cannot parse ${text}`);
  return parsed;
}
const value = (text: string, env: Env = {}): Result => evaluate(expr(text), env);
const truth = (text: string, env: Env = {}) => evaluateTruth(expr(text), env);

describe('parseExpression', () => {
  it('parses one expression and rejects everything else', () => {
    expect(parseExpression('a > 1 && b')).toBeDefined();
    expect(parseExpression('a >')).toBeUndefined();
    expect(parseExpression('a; b')).toBeUndefined();
    expect(parseExpression('a > 1 …')).toBeUndefined();
  });
});

describe('evaluate', () => {
  it('handles literals, operators and known identifiers', () => {
    expect(value('1 + 2 * 3')).toBe(7);
    expect(value("'a' + 'b'")).toBe('ab');
    expect(value("'F' + n", { n: 3 })).toBe('F3');
    expect(value('-x', { x: 4 })).toBe(-4);
    expect(value('a === b', { a: 1, b: 1 })).toBe(true);
    expect(value('a !== b', { a: 1, b: 2 })).toBe(true);
    expect(value('n % 2 === 0', { n: 4 })).toBe(true);
    expect(value('typeof x', { x: 'a' })).toBe('string');
    expect(value('typeof x', { x: null })).toBe('object');
    expect(value('`id-${n}`', { n: 7 })).toBe('id-7');
  });

  it('never claims to know what it cannot determine', () => {
    expect(value('mystery')).toBe(UNKNOWN);
    expect(value('a + 1', { a: UNKNOWN })).toBe(UNKNOWN);
    expect(value('a < 1', { a: {} })).toBe(UNKNOWN);
    expect(value('x instanceof Date', { x: 1 })).toBe(UNKNOWN);
    expect(value('fn(1)', {})).toBe(UNKNOWN);
    expect(value('[...xs]', { xs: [] })).toBe(UNKNOWN);
  });

  it('follows JavaScript semantics for null, undefined, NaN and loose equality', () => {
    expect(value('x == null', { x: undefined })).toBe(true);
    expect(value('x == null', { x: 0 })).toBe(false);
    expect(value('x === undefined', { x: undefined })).toBe(true);
    expect(value('x !== x', { x: Number.NaN })).toBe(true);
    expect(value('x < 0', { x: Number.NaN })).toBe(false);
    expect(value('x < 18', { x: null })).toBe(true);
    expect(value('x == 0', { x: '' })).toBe(true);
    expect(value('x ?? 5', { x: null })).toBe(5);
    expect(value('x || 5', { x: 0 })).toBe(5);
    expect(value('x && 5', { x: 0 })).toBe(0);
  });

  it('reads properties, elements and lengths of known values', () => {
    expect(value('user.age >= 65', { user: { age: 70 } })).toBe(true);
    expect(value('user.missing', { user: {} })).toBe(undefined);
    expect(value('items.length', { items: [1, 2] })).toBe(2);
    expect(value('items[1]', { items: [1, 2] })).toBe(2);
    expect(value('s.length', { s: 'abc' })).toBe(3);
    expect(value('user.name', { user: null })).toBe(UNKNOWN);
    expect(value('user?.name', { user: null })).toBe(undefined);
    expect(value('map[key]', { map: { a: 1 }, key: 'a' })).toBe(1);
  });

  it('interprets only a closed set of pure built-ins', () => {
    expect(value('s.trim().toLowerCase()', { s: '  Hi ' })).toBe('hi');
    expect(value("s.includes('b')", { s: 'abc' })).toBe(true);
    expect(value("s.startsWith('a')", { s: 'abc' })).toBe(true);
    expect(value("s.split('-')", { s: 'a-b' })).toEqual(['a', 'b']);
    expect(value('items.includes(2)', { items: [1, 2] })).toBe(true);
    expect(value("items.join(',')", { items: [1, 2] })).toBe('1,2');
    expect(value('Array.isArray(x)', { x: [] })).toBe(true);
    expect(value('Number.isInteger(x)', { x: 1.5 })).toBe(false);
    expect(value('Number.isNaN(x)', { x: Number.NaN })).toBe(true);
    expect(value('Math.max(a, b)', { a: 1, b: 3 })).toBe(3);
    expect(value('Math.abs(a)', { a: -2 })).toBe(2);
    expect(value('/^a/.test(s)', { s: 'abc' })).toBe(true);
    expect(value('Boolean(x)', { x: '' })).toBe(false);
    expect(value('Object.keys(o)', { o: { a: 1, b: 2 } })).toEqual(['a', 'b']);
    expect(value('parseInt(s)', { s: '42px' })).toBe(42);
    expect(value('isNaN(x)', { x: 'abc' })).toBe(true);
    // a call on an unknown function or an unknown receiver stays unknown
    expect(value('s.replaceAll("a", "b")', { s: 'aa' })).toBe(UNKNOWN);
    expect(value('s.trim()', { s: UNKNOWN })).toBe(UNKNOWN);
  });

  it('supports array/object literals and conditionals', () => {
    expect(value('[1, a]', { a: 2 })).toEqual([1, 2]);
    expect(value('({ k: a })', { a: 2 })).toEqual({ k: 2 });
    expect(value('a ? 1 : 2', { a: true })).toBe(1);
    expect(value('a ? 1 : 2', { a: UNKNOWN })).toBe(UNKNOWN);
  });
});

describe('evaluateTruth', () => {
  it('uses three-valued logic for && / || / !', () => {
    expect(truth('a && b', { a: false, b: UNKNOWN })).toBe(false);
    expect(truth('a && b', { a: true, b: UNKNOWN })).toBe(UNKNOWN);
    expect(truth('a && b', { a: UNKNOWN, b: false })).toBe(false);
    expect(truth('a || b', { a: true, b: UNKNOWN })).toBe(true);
    expect(truth('a || b', { a: UNKNOWN, b: true })).toBe(true);
    expect(truth('a || b', { a: UNKNOWN, b: false })).toBe(UNKNOWN);
    expect(truth('!a', { a: UNKNOWN })).toBe(UNKNOWN);
    expect(truth('!a', { a: 0 })).toBe(true);
    expect(truth('!a && b > 1', { a: 0, b: 2 })).toBe(true);
  });
});

describe('static helpers', () => {
  it('lists identifiers and literals', () => {
    expect([...identifiersIn(expr('user.age > limit && other(1)'))].sort()).toEqual([
      'limit',
      'other',
      'user',
    ]);
    expect(literalsIn(expr("a > 5 && b === 'x'"))).toEqual({ numbers: [5], strings: ['x'] });
  });

  it('renders values as source code', () => {
    expect(renderValue(1)).toBe('1');
    expect(renderValue(-0)).toBe('-0');
    expect(renderValue(Number.NaN)).toBe('Number.NaN');
    expect(renderValue(Number.POSITIVE_INFINITY)).toBe('Number.POSITIVE_INFINITY');
    expect(renderValue("it's")).toBe("'it\\'s'");
    expect(renderValue('a\nb')).toBe("'a\\nb'");
    expect(renderValue(null)).toBe('null');
    expect(renderValue(undefined)).toBe('undefined');
    expect(renderValue([1, 'a'])).toBe("[1, 'a']");
    expect(renderValue({ a: 1, 'b-c': [] })).toBe("{ a: 1, 'b-c': [] }");
    expect(renderValue({})).toBe('{}');
  });

  it('keys distinguish values that share a string form', () => {
    expect(valueKey(1)).not.toBe(valueKey('1'));
    expect(valueKey(0)).not.toBe(valueKey(-0));
    expect(valueKey(undefined)).not.toBe(valueKey(null));
    expect(valueKey([1])).toBe(valueKey([1]));
    expect(valueKey(UNKNOWN)).toBe('unknown');
  });
});

describe('search', () => {
  const model = (name: string, base: Result, candidates: Result[]): ParamModel => ({
    name,
    kind: 'number',
    base,
    candidates: [base, ...candidates],
    fitting: new Set([valueKey(base), ...candidates.map(valueKey)]),
  });

  it('finds an assignment that satisfies the requirement, preferring the sample values', () => {
    const models = [model('a', 1, [0, 5]), model('b', 2, [0, 7])];
    const solution = search(models, [0, 1], (env) => env['b'] === 0);
    expect(solution?.values).toEqual([1, 0]);
    expect(solution?.changed).toEqual([1]);
  });

  it('returns an unchanged solution when the sample already works', () => {
    const solution = search([model('a', 1, [0])], [0], (env) => (env['a'] as number) > 0);
    expect(solution?.changed).toEqual([]);
  });

  it('returns undefined when nothing satisfies the requirement or a parameter has no candidates', () => {
    expect(search([model('a', 1, [0])], [0], () => false)).toBeUndefined();
    expect(search([undefined], [0], () => true)).toBeUndefined();
  });

  it('stops after a bounded number of combinations', () => {
    const many = Array.from({ length: 80 }, (_, i) => i + 10);
    const models = [model('a', 1, many), model('b', 1, many), model('c', 1, many)];
    let calls = 0;
    const result = search(models, [0, 1, 2], () => {
      calls += 1;
      return false;
    });
    expect(result).toBeUndefined();
    expect(calls).toBeLessThanOrEqual(4000);
  });
});
