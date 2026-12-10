import { describe, expect, it } from 'vitest';
import { nodeAdapter } from '@kuwasafe/adapter-node';
import { planFor } from '../helpers/plan.js';

const RULES = `
export function divide(a: number, b: number): number {
  if (b === 0) throw new Error('division by zero');
  return a / b;
}
export function classify(age: number): string {
  if (age < 0) throw new RangeError('age must be >= 0');
  if (age < 18) return 'minor';
  return 'adult';
}
export function label(user: { name: string; age: number }): string {
  if (user.age >= 65) return 'senior ' + user.name;
  return user.name;
}
export function mode(kind: 'fast' | 'slow' | 'auto', n: number): string {
  if (kind === 'fast') return 'F' + n;
  if (kind === 'slow') return 'S' + n;
  return 'A';
}
export async function load(id: string): Promise<string> {
  if (id.length === 0) throw new TypeError('id required');
  return 'x' + id;
}
export function upper(user: { name: string }) { return user.name.toUpperCase(); }
export function mutate(n: number): number {
  n = n + 1;
  if (n > 5) return 1;
  return 2;
}
export function viaLocal(n: number): string {
  const doubled = n * 2;
  if (doubled > 10) return 'big';
  return 'small';
}
export class Calc {
  half(n: number): number {
    if (n < 0) throw new Error('negative');
    return n / 2;
  }
}
`;

function generate(source = RULES, options: Parameters<typeof planFor>[3] = {}) {
  return planFor(nodeAdapter, 'src/rules.ts', source, options).code;
}

describe('smart test generator: exceptions', () => {
  const code = generate();

  it('derives an input that reaches each throw and asserts type and message', () => {
    expect(code).toContain(`it('divide() throws Error ("division by zero") when b === 0', () => {`);
    expect(code).toContain('expect(() => divide(2, 0)).toThrow(Error);');
    expect(code).toContain("expect(() => divide(2, 0)).toThrow('division by zero');");
    expect(code).toContain('expect(() => classify(-1)).toThrow(RangeError);');
    expect(code).toContain("toThrow('age must be >= 0')");
  });

  it('no longer emits a to-do for throws it could cover', () => {
    expect(code).not.toContain("it.todo('divide() throws");
    expect(code).not.toContain("it.todo('classify() throws");
  });

  it('handles async rejections and class methods', () => {
    expect(code).toContain("await expect(load('')).rejects.toThrow(TypeError);");
    expect(code).toContain("await expect(load('')).rejects.toThrow('id required');");
    expect(code).toContain('const instance = new Calc();');
    expect(code).toContain("expect(() => instance.half(-1)).toThrow('negative');");
  });
});

describe('smart test generator: branches and boundaries', () => {
  const code = generate();

  it('computes exact expected values for each reachable return', () => {
    expect(code).toContain(`it("classify() returns 'minor' when age < 18"`);
    expect(code).toContain("expect(result).toBe('minor');");
    expect(code).toContain("expect(result).toBe('adult');");
    expect(code).toContain("expect(result).toBe('senior sample');");
    expect(code).toContain("it(\"mode() returns 'F3' when kind === 'fast'\"");
    expect(code).toContain("it(\"mode() returns 'S3' when kind === 'slow'\"");
  });

  it('varies the object fields a condition reads', () => {
    expect(code).toContain("label({ name: 'sample', age: 65 })");
  });

  it('adds boundary and invalid-input cases that it can decide, flagged for review', () => {
    expect(code).toContain("it('divide() returns 0 for a = 0'");
    expect(code).toContain('it("classify() returns \'minor\' for age = 0"');
    expect(code).toMatch(/classify\(\) returns 'adult' for invalid input age = Number\.NaN/);
    expect(code).toContain('classify(null as never)');
    expect(code).toContain('REVIEW: Documents current behaviour for invalid input');
  });

  it('replaces the shape-only smoke test when an exact result is known', () => {
    expect(code).not.toContain("it('classify() returns a string for sample input'");
    expect(code).toContain(`it("classify() returns 'adult' for sample input"`);
  });
});

describe('smart test generator: null values', () => {
  const code = generate();

  it('proposes a TypeError test for unguarded dereferences, with a review note', () => {
    expect(code).toContain("it('upper() throws a TypeError when user is null'");
    expect(code).toContain('expect(() => upper(null as never)).toThrow(TypeError);');
    expect(code).toMatch(/REVIEW: `user` is dereferenced \(line \d+\) without a null check/);
  });

  it('does not cast in plain JavaScript', () => {
    const js = planFor(
      nodeAdapter,
      'src/rules.js',
      `export function upper(user) { return user.name.toUpperCase(); }\nexport function pick(user) { return user.name; }\n`,
    ).code;
    expect(js).toContain('expect(() => upper(null)).toThrow(TypeError);');
    expect(js).not.toContain('as never');
  });
});

describe('smart test generator: restraint', () => {
  const code = generate();

  it('never trusts parameters that the body reassigns', () => {
    expect(code).not.toMatch(/mutate\(\) returns 1/);
    expect(code).not.toMatch(/mutate\(\) returns 2 for/);
  });

  it('does not guess when a condition depends on a local variable', () => {
    expect(code).not.toMatch(/viaLocal\(\) returns '(?:big|small)'/);
    // it still has the original smoke test and the proposal to-do
    expect(code).toContain("it('viaLocal() returns a string for sample input'");
  });

  it('keeps functions with side effects uncalled', () => {
    const io = generate(
      `import { readFileSync } from 'node:fs';
export function read(path: string): string {
  if (!path) throw new Error('path required');
  return readFileSync(path, 'utf8');
}
`,
    );
    expect(io).not.toMatch(/read\([^)]/);
    expect(io).toContain('mocked filesystem dependency');
  });

  it('falls back to a determinism check when no exact result can be computed', () => {
    const det = generate(
      `export function make(n: number): string[] { return Array.from({ length: n }, (_, i) => String(i)); }\n`,
    );
    expect(det).toContain('make() is deterministic for the same input');
    const rnd = generate(
      `export function roll(n: number): number { return Math.floor(Math.random() * n); }\n`,
    );
    expect(rnd).not.toContain('is deterministic');
  });

  it('emits a to-do with proposed inputs for parameters it cannot analyse', () => {
    expect(code).toContain("it.todo('label() with edge-case inputs');");
    expect(code).toContain('REVIEW: Proposed inputs to try');
  });

  it('is switched off by generator.edgeCases: false', () => {
    const off = generate(RULES, { config: { generator: { edgeCases: false } } });
    expect(off).toContain(`it.todo("divide() throws new Error('division by zero') when b === 0");`);
    expect(off).toContain("it('classify() returns a string for sample input'");
    expect(off).not.toMatch(/\.toThrow\((?:'|Error|RangeError|TypeError)/);
    expect(off).not.toContain("toBe('minor')");
    expect(off).not.toContain('with edge-case inputs');
  });
});
