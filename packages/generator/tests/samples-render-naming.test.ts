import { describe, expect, it } from 'vitest';
import type { ParamInfo, TestPlan, TypeDeclaration } from '@kuwasafe/core';
import {
  camelCase,
  importPathBetween,
  pascalCase,
  rebaseSpecifier,
  testFilePathFor,
} from '../src/naming.js';
import { GENERATED_MARKER, isGeneratedContent, renderTestPlan } from '../src/render.js';
import { sampleArguments, sampleForType, splitTopLevel } from '../src/samples.js';

const types: TypeDeclaration[] = [
  {
    name: 'User',
    complete: true,
    members: [
      { name: 'id', type: 'number', optional: false, typeKind: 'number' },
      { name: 'email', type: 'string', optional: false, typeKind: 'string' },
      { name: 'nick', type: 'string', optional: true, typeKind: 'string' },
    ],
  },
  { name: 'Role', complete: true, members: [], aliasText: "'admin' | 'user'" },
];
const sc = { types, fn: 'vi.fn' };

function param(name: string, type: string | undefined, extra: Partial<ParamInfo> = {}): ParamInfo {
  return {
    name,
    ...(type ? { type } : {}),
    typeKind: 'unknown',
    optional: false,
    rest: false,
    decorators: [],
    ...extra,
  };
}

describe('splitTopLevel', () => {
  it('ignores separators inside brackets, generics and strings', () => {
    expect(splitTopLevel("a: Map<string, number>, b: [1, 2], c: 'x,y'", [','])).toEqual([
      'a: Map<string, number>',
      'b: [1, 2]',
      "c: 'x,y'",
    ]);
  });
});

describe('sampleForType', () => {
  it('synthesises primitives and containers', () => {
    expect(sampleForType('number', 'n', 0, sc)).toMatch(/^-?\d+(\.\d+)?$/);
    expect(sampleForType('string', 'x', 0, sc)).toMatch(/^'.*'$/);
    expect(sampleForType('boolean', 'x', 0, sc)).toBe('true');
    expect(sampleForType('string[]', 'x', 0, sc)).toMatch(/^\[.*\]$/);
    expect(sampleForType('Date', 'x', 0, sc)).toContain('new Date');
  });

  it('resolves declared interfaces and string-literal unions', () => {
    const user = sampleForType('User', 'user', 0, sc);
    expect(user).toContain('id:');
    expect(user).toContain('email:');
    expect(user).not.toContain('nick');
    expect(sampleForType('Role', 'role', 0, sc)).toBe("'admin'");
    expect(sampleForType("'a' | 'b'", 'x', 0, sc)).toBe("'a'");
  });

  it('returns undefined for types it cannot construct', () => {
    expect(sampleForType('SomeUnknownClass', 'x', 0, sc)).toBeUndefined();
  });

  it('uses spies for function types', () => {
    expect(sampleForType('(a: number) => void', 'cb', 0, sc)).toContain('vi.fn');
  });

  it('guesses from the parameter name when there is no type', () => {
    expect(sampleForType(undefined, 'email', 0, sc)).toMatch(/@/);
    expect(sampleForType(undefined, 'count', 0, sc)).toMatch(/^\d+$/);
  });

  it('uses valid values for strictly validated strings such as currency and locale', () => {
    expect(sampleForType('string', 'currency', 0, sc)).toBe("'USD'");
    expect(sampleForType('string', 'locale', 0, sc)).toBe("'en-US'");
    expect(sampleForType('string', 'timeZone', 0, sc)).toBe("'UTC'");
  });
});

describe('sampleArguments', () => {
  it('builds arguments and flags guessed ones', () => {
    const result = sampleArguments([param('a', 'number'), param('email', undefined)], sc);
    expect(result.complete).toBe(true);
    expect(result.args).toHaveLength(2);
    expect(result.guessed).toBe(true);
  });

  it('reports unresolved required parameters but tolerates optional ones', () => {
    const result = sampleArguments(
      [param('dep', 'Mystery'), param('opt', 'Other', { optional: true })],
      sc,
    );
    expect(result.complete).toBe(false);
    expect(result.unresolved).toEqual(['dep']);
  });
});

describe('naming', () => {
  it('computes test file paths for each placement', () => {
    expect(
      testFilePathFor('src/utils/math.ts', {
        outputDirectory: 'tests',
        placement: 'mirror',
        typescript: true,
      }),
    ).toBe('tests/utils/math.test.ts');
    expect(
      testFilePathFor('src/utils/math.ts', {
        outputDirectory: '__tests__',
        placement: 'adjacent',
        typescript: true,
      }),
    ).toMatch(/math\.test\.ts$/);
    expect(
      testFilePathFor('src/App.tsx', {
        outputDirectory: 'tests',
        placement: 'mirror',
        typescript: true,
      }),
    ).toMatch(/\.tsx$/);
    expect(
      testFilePathFor('src/a.js', {
        outputDirectory: 'tests',
        placement: 'mirror',
        typescript: false,
      }),
    ).toMatch(/\.js$/);
  });

  it('computes import paths between test and source', () => {
    expect(importPathBetween('tests/utils/math.test.ts', 'src/utils/math.ts')).toBe(
      '../../src/utils/math',
    );
    expect(importPathBetween('src/math.test.ts', 'src/math.ts')).toBe('./math');
  });

  it('rebases relative specifiers from the source to the test file', () => {
    expect(rebaseSpecifier('../user.service', './user.entity')).toBe('../user.entity');
    expect(rebaseSpecifier('./user.service', './user.entity')).toBe('./user.entity');
    expect(rebaseSpecifier('../../src/a/b', '../c/d')).toBe('../../src/c/d');
    expect(rebaseSpecifier('../x', '@nestjs/common')).toBe('@nestjs/common');
  });

  it('converts casing', () => {
    expect(pascalCase('user-profile_card')).toBe('UserProfileCard');
    expect(camelCase('UserService')).toBe('userService');
  });
});

describe('renderTestPlan', () => {
  const plan: TestPlan = {
    adapterId: 'node',
    imports: [{ from: '../src/math', named: ['add'] }],
    preamble: [],
    notes: ['Example note'],
    suites: [
      {
        title: 'math',
        cases: [
          { title: "adds numbers (it's fine)", body: ['expect(add(1, 2)).toBe(3);'] },
          {
            title: 'async thing',
            isAsync: true,
            body: ['await Promise.resolve();'],
            review: 'Check this.',
          },
          { title: 'pending', todo: true },
        ],
      },
    ],
  };

  it('renders a BDD vitest file with the marker, review comments and todos', () => {
    const code = renderTestPlan(plan, {
      runner: 'vitest',
      style: 'bdd',
      language: 'ts',
      moduleFormat: 'esm',
      sourcePath: 'src/math.ts',
    });
    expect(code).toContain(GENERATED_MARKER);
    expect(code).toContain('NEEDS HUMAN REVIEW');
    expect(code).toContain("import { describe, it, expect } from 'vitest';");
    expect(code).toContain("import { add } from '../src/math';");
    expect(code).toContain('it("adds numbers (it\'s fine)", () => {');
    expect(code).toContain("it('async thing', async () => {");
    expect(code).toContain('// REVIEW: Check this.');
    expect(code).toContain("it.todo('pending');");
    expect(code).toContain('Example note');
    expect(isGeneratedContent(code)).toBe(true);
  });

  it('renders CommonJS for Jest without importing runner globals', () => {
    const code = renderTestPlan(plan, {
      runner: 'jest',
      style: 'bdd',
      language: 'js',
      moduleFormat: 'cjs',
      sourcePath: 'src/math.js',
    });
    expect(code).toContain("const { add } = require('../src/math');");
    expect(code).not.toContain("from 'vitest'");
  });

  it('renders the flat style with test()', () => {
    const code = renderTestPlan(plan, {
      runner: 'vitest',
      style: 'flat',
      language: 'ts',
      moduleFormat: 'esm',
      sourcePath: 'src/math.ts',
    });
    expect(code).toContain('test("math > adds numbers');
    expect(code).not.toContain("describe('math'");
  });

  it('renders async setup for suites with beforeEach', () => {
    const code = renderTestPlan(
      {
        ...plan,
        suites: [
          {
            title: 's',
            declarations: ['let x;'],
            beforeEach: ['x = await 1;'],
            asyncSetup: true,
            cases: [{ title: 't', body: ['expect(x).toBe(1);'] }],
          },
        ],
      },
      { runner: 'vitest', style: 'bdd', language: 'ts', moduleFormat: 'esm', sourcePath: 'a.ts' },
    );
    expect(code).toContain('beforeEach(async () => {');
  });

  it('emits an environment directive when the plan requires one', () => {
    const code = renderTestPlan(
      { ...plan, environment: 'node' },
      { runner: 'vitest', style: 'bdd', language: 'ts', moduleFormat: 'esm', sourcePath: 'a.ts' },
    );
    expect(code).toContain('@vitest-environment node');
  });
});
