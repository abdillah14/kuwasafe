import { describe, expect, it } from 'vitest';
import { analyzeSource } from '../src/analyzer.js';

function analyze(source: string, file = 'src/sample.ts') {
  return analyzeSource(`/project/${file}`, file, source);
}

function fn(module: ReturnType<typeof analyze>, name: string) {
  const symbol = module.exports.find((s) => s.kind === 'function' && s.info.name === name);
  if (!symbol || symbol.kind !== 'function') throw new Error(`function ${name} not found`);
  return symbol.info;
}

describe('analyzeSource: functions', () => {
  it('extracts exported functions, params and declared return types', () => {
    const module = analyze(`
      export function add(a: number, b = 2, ...rest: number[]): number { return a + b; }
      export const greet = async (name: string, title?: string): Promise<string> => 'hi ' + name;
      function hidden() {}
    `);
    expect(module.exports.map((e) => e.exportName)).toEqual(['add', 'greet']);
    const add = fn(module, 'add');
    expect(add.params.map((p) => [p.name, p.typeKind, p.optional, p.rest])).toEqual([
      ['a', 'number', false, false],
      ['b', 'unknown', true, false],
      ['rest', 'array', false, true],
    ]);
    expect(add.returnKind).toBe('number');
    const greet = fn(module, 'greet');
    expect(greet.isAsync).toBe(true);
    expect(greet.isArrow).toBe(true);
    expect(greet.params[1]?.optional).toBe(true);
  });

  it('infers return kinds from return statements when no annotation exists', () => {
    const module = analyze(`
      export function name() { return 'x'; }
      export function flag() { return true; }
      export function list() { return [1, 2]; }
      export function nothing() { }
      export function shape() { return { a: 1 }; }
    `);
    expect(fn(module, 'name').returnKind).toBe('string');
    expect(fn(module, 'flag').returnKind).toBe('boolean');
    expect(fn(module, 'list').returnKind).toBe('array');
    expect(fn(module, 'nothing').returnKind).toBe('none');
    expect(fn(module, 'shape').returnKind).toBe('object');
  });

  it('records thrown errors and their guarding conditions', () => {
    const module = analyze(`
      export function parse(input: string) {
        if (input.length === 0) throw new Error('empty');
        return input;
      }
    `);
    const [thrown] = fn(module, 'parse').throws;
    expect(thrown?.expression).toBe("new Error('empty')");
    expect(thrown?.condition).toBe('input.length === 0');
  });

  it('records every throw/return with the conditions that guard it', () => {
    const module = analyze(`
      export function classify(age: number): string {
        if (age < 0) throw new RangeError('negative');
        if (age < 18) { return 'minor'; } else if (age > 120) { return 'invalid'; }
        for (const x of [1]) { if (x) return 'loop'; }
        return 'adult';
      }
      export const double = (n: number) => n * 2;
    `);
    const exits = fn(module, 'classify').exits;
    expect(
      exits.map((e) => [
        e.kind,
        e.expression,
        e.path.map((c) => (c.negate ? '!' : '') + c.expression),
      ]),
    ).toEqual([
      ['throw', "new RangeError('negative')", ['age < 0']],
      ['return', "'minor'", ['age < 18']],
      ['return', "'invalid'", ['!age < 18', 'age > 120']],
      ['return', "'loop'", ['x']],
      ['return', "'adult'", []],
    ]);
    expect(exits[3]?.uncertain).toBe(true);
    expect(exits[0]?.uncertain).toBe(false);
    // an expression-bodied arrow function has a single implicit return
    expect(fn(module, 'double').exits.map((e) => [e.kind, e.expression])).toEqual([
      ['return', 'n * 2'],
    ]);
  });

  it('does not truncate long conditions (they must stay parseable)', () => {
    const condition = Array.from({ length: 12 }, (_, i) => `value${i} > ${i}`).join(' && ');
    const module = analyze(`
      export function long(${Array.from({ length: 12 }, (_, i) => `value${i}: number`).join(', ')}) {
        if (${condition}) throw new Error('x');
      }
    `);
    expect(fn(module, 'long').exits[0]?.path[0]?.expression).toBe(condition);
  });

  it('finds parameters that are dereferenced unconditionally without a null check', () => {
    const module = analyze(`
      export function a(user: { name: string }) { return user.name.length; }
      export function b(user: { name: string } | null) { return user.name; }
      export function c(user: { name: string }) { return user ? user.name : ''; }
      export function d(user: { name: string }) { if (user.name) return 1; return user.name; }
      export function e(user: { name: string }, flag: boolean) { return flag ? user.name : ''; }
      export function f(user?: { name: string }) { return user.name; }
      export function g(user: { name: string }) { return [1].map(() => user.name); }
      export function h(user: { name: string }) { return user?.name; }
    `);
    expect(fn(module, 'a').nullDerefs.map((d) => d.param)).toEqual(['user']);
    expect(fn(module, 'b').nullDerefs).toEqual([]); // declared nullable
    expect(fn(module, 'c').nullDerefs).toEqual([]); // null-checked
    expect(fn(module, 'd').nullDerefs.map((d) => d.param)).toEqual(['user']);
    expect(fn(module, 'e').nullDerefs).toEqual([]); // conditional
    expect(fn(module, 'f').nullDerefs).toEqual([]); // optional
    expect(fn(module, 'g').nullDerefs).toEqual([]); // closure
    expect(fn(module, 'h').nullDerefs).toEqual([]); // optional chaining
  });

  it('flags parameters that are reassigned, mutated or shadowed', () => {
    const module = analyze(`
      export function a(n: number) { n = n + 1; return n; }
      export function b(n: number) { n++; return n; }
      export function c(list: number[]) { list.push(1); return list.length; }
      export function d(o: { x: number }) { o.x = 1; return o; }
      export function e(n: number) { const m = n + 1; return m; }
      export function f(n: number) { { const n = 5; return n; } }
      export function g(n: number) { return [1].map((n) => n); }
    `);
    expect(fn(module, 'a').unstableParams).toEqual(['n']);
    expect(fn(module, 'b').unstableParams).toEqual(['n']);
    expect(fn(module, 'c').unstableParams).toEqual(['list']);
    expect(fn(module, 'd').unstableParams).toEqual(['o']);
    expect(fn(module, 'e').unstableParams).toEqual([]);
    expect(fn(module, 'f').unstableParams).toEqual(['n']);
    expect(fn(module, 'g').unstableParams).toEqual(['n']);
  });

  it('detects non-deterministic functions', () => {
    const module = analyze(`
      export function id() { return Math.random(); }
      export function now() { return new Date(); }
      export function fixed(ts: number) { return new Date(ts); }
      export function stamp() { return Date.now(); }
    `);
    expect(fn(module, 'id').nondeterministic).toBe(true);
    expect(fn(module, 'now').nondeterministic).toBe(true);
    expect(fn(module, 'fixed').nondeterministic).toBe(false);
    expect(fn(module, 'stamp').nondeterministic).toBe(true);
  });

  it('detects direct network, filesystem and process side effects', () => {
    const module = analyze(`
      import { readFileSync } from 'node:fs';
      import fs from 'node:fs/promises';
      export async function load(url: string, fetcher: typeof fetch = fetch) { return (await fetcher(url)).json(); }
      export function readIt(p: string) { return readFileSync(p, 'utf8'); }
      export async function save(p: string) { await fs.writeFile(p, 'x'); }
      export function quit() { process.exit(1); }
      export function pure(a: number) { return a + 1; }
      export function viaProperty(client: { fetch(): void }) { client.fetch(); }
    `);
    expect(fn(module, 'load').sideEffects).toEqual(['network']);
    expect(fn(module, 'readIt').sideEffects).toEqual(['filesystem']);
    expect(fn(module, 'save').sideEffects).toEqual(['filesystem']);
    expect(fn(module, 'quit').sideEffects).toEqual(['process']);
    expect(fn(module, 'pure').sideEffects).toEqual([]);
    expect(fn(module, 'viaProperty').sideEffects).toEqual([]);
  });

  it('records default and named export forms', () => {
    const module = analyze(`
      function helper() { return 1; }
      const other = () => 2;
      export { helper as renamed };
      export default other;
    `);
    expect(module.exports.map((e) => [e.exportName, e.isDefault])).toEqual([
      ['renamed', false],
      ['default', true],
    ]);
  });

  it('reports the use-client directive and type declarations', () => {
    const module = analyze(`
      'use client';
      export interface User { id: number; name: string; email?: string }
      export type Role = 'admin' | 'user';
      export const x = 1;
    `);
    expect(module.directives).toEqual(['use client']);
    const user = module.types.find((t) => t.name === 'User');
    expect(user?.members.map((m) => [m.name, m.optional])).toEqual([
      ['id', false],
      ['name', false],
      ['email', true],
    ]);
    expect(module.types.find((t) => t.name === 'Role')?.aliasText).toBe("'admin' | 'user'");
  });
});

describe('analyzeSource: classes', () => {
  it('extracts constructor parameter properties, methods, visibility and decorators', () => {
    const module = analyze(`
      @Injectable()
      export class UsersService implements Foo {
        constructor(@InjectRepository(User) private readonly repo: Repository<User>, private config: ConfigService) {}
        async find(id: number): Promise<User> { return this.repo.findOne({ id }); }
        private secret() {}
        static create() { return new UsersService(null as never, null as never); }
      }
    `);
    const symbol = module.exports[0];
    if (symbol?.kind !== 'class') throw new Error('expected class');
    const cls = symbol.info;
    expect(cls.decorators.map((d) => d.name)).toEqual(['Injectable']);
    expect(cls.implementsNames).toEqual(['Foo']);
    expect(cls.constructorParams.map((p) => [p.name, p.type, p.parameterProperty])).toEqual([
      ['repo', 'Repository<User>', true],
      ['config', 'ConfigService', true],
    ]);
    expect(cls.constructorParams[0]?.decorators[0]).toMatchObject({
      name: 'InjectRepository',
      args: ['User'],
    });
    expect(cls.methods.map((m) => [m.name, m.visibility, m.isStatic])).toEqual([
      ['find', 'public', false],
      ['secret', 'private', false],
      ['create', 'public', true],
    ]);
    expect(cls.methods[0]?.thisCalls).toEqual([{ target: 'repo', method: 'findOne' }]);
  });
});

describe('analyzeSource: parameter usage', () => {
  it('records property reads and calls on parameters (Express handlers)', () => {
    const module = analyze(
      `
      export function login(req, res) {
        const { email } = req.body;
        if (!req.body.password) return res.status(400).json({});
        res.json({ id: req.params.id });
      }
    `,
      'src/login.js',
    );
    const info = fn(module, 'login');
    expect(info.propertyReads.map((r) => r.path.join('.'))).toEqual(
      expect.arrayContaining(['body.password', 'params.id']),
    );
    expect(info.parameterCalls).toEqual(expect.arrayContaining(['res.status', 'res.json']));
  });

  it('detects JSX and hooks', () => {
    const module = analyze(
      `
      import { useState } from 'react';
      export function Counter({ start }: { start: number }) {
        const [n, setN] = useState(start);
        return <button onClick={() => setN(n + 1)}>{n}</button>;
      }
    `,
      'src/Counter.tsx',
    );
    const info = fn(module, 'Counter');
    expect(info.usesJsx).toBe(true);
    expect(info.hooksCalled).toEqual(['useState']);
    expect(info.params[0]?.destructured).toEqual(['start']);
  });
});

describe('analyzeSource: CommonJS and errors', () => {
  it('recognises module.exports and exports.x', () => {
    const module = analyze(
      `
      function add(a, b) { return a + b; }
      exports.sub = (a, b) => a - b;
      module.exports.add = add;
    `,
      'src/math.js',
    );
    expect(module.exports.map((e) => e.exportName).sort()).toEqual(['add', 'sub']);
  });

  it('survives syntax errors and reports a diagnostic', () => {
    const module = analyze('export function broken( {');
    expect(module.diagnostics.length).toBeGreaterThan(0);
  });
});

describe('analyzeSource: Vue single file components', () => {
  it('reads script setup props, emits and slots', () => {
    const module = analyze(
      `<script setup lang="ts">
const props = defineProps<{ title: string; count?: number }>();
const emit = defineEmits<{ (e: 'save', value: string): void }>();
</script>
<template><div><slot name="footer" /><slot /></div></template>`,
      'src/Card.vue',
    );
    expect(module.vue?.usesScriptSetup).toBe(true);
    expect(module.vue?.props.map((p) => [p.name, p.required])).toEqual([
      ['title', true],
      ['count', false],
    ]);
    expect(module.vue?.emits).toEqual(['save']);
    expect(module.vue?.slots).toEqual(expect.arrayContaining(['footer', 'default']));
  });
});
