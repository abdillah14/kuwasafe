import type {
  ExportedSymbol,
  FunctionInfo,
  GenerationContext,
  ImportSpec,
  MethodInfo,
  ModuleAnalysis,
  ReturnKind,
  SideEffectKind,
  TestCase,
  TestSuite,
} from '@kuwasafe/core';
import { buildEdgeCases, type EdgeCaseInput, type EdgeCaseResult } from './edge-cases.js';
import { localNameFor } from './naming.js';
import { sampleArguments, type SampleArguments, type SampleContext } from './samples.js';

/** `vi` for Vitest, `jest` for Jest. */
export function spyNamespace(ctx: GenerationContext): 'vi' | 'jest' {
  return ctx.runner === 'jest' ? 'jest' : 'vi';
}

export function sampleContext(module: ModuleAnalysis, ctx: GenerationContext): SampleContext {
  return { types: module.types, fn: `${spyNamespace(ctx)}.fn` };
}

/** Import statement for an exported symbol. */
export function importForSymbol(
  symbol: ExportedSymbol,
  module: ModuleAnalysis,
  ctx: GenerationContext,
): ImportSpec {
  const local = localNameFor(symbol, module);
  return symbol.exportName === 'default'
    ? { from: ctx.importPath, default: local }
    : { from: ctx.importPath, named: [local] };
}

/** Merges import specs that point at the same module and kind, removing duplicates. */
export function mergeImports(imports: ImportSpec[]): ImportSpec[] {
  const merged: ImportSpec[] = [];
  for (const spec of imports) {
    const existing = merged.find(
      (m) =>
        m.from === spec.from &&
        Boolean(m.typeOnly) === Boolean(spec.typeOnly) &&
        Boolean(m.sideEffect) === Boolean(spec.sideEffect),
    );
    if (!existing) {
      merged.push({ ...spec, ...(spec.named ? { named: [...spec.named] } : {}) });
      continue;
    }
    if (spec.default && !existing.default) existing.default = spec.default;
    if (spec.namespace && !existing.namespace) existing.namespace = spec.namespace;
    if (spec.named) existing.named = [...new Set([...(existing.named ?? []), ...spec.named])];
  }
  return merged;
}

const PRIMITIVE_ASSERTIONS: Partial<Record<ReturnKind, (target: string) => string[]>> = {
  number: (t) => [`expect(typeof ${t}).toBe('number');`, `expect(Number.isNaN(${t})).toBe(false);`],
  string: (t) => [`expect(typeof ${t}).toBe('string');`],
  boolean: (t) => [`expect(typeof ${t}).toBe('boolean');`],
  bigint: (t) => [`expect(typeof ${t}).toBe('bigint');`],
  array: (t) => [`expect(Array.isArray(${t})).toBe(true);`],
  date: (t) => [`expect(${t}).toBeInstanceOf(Date);`],
  null: (t) => [`expect(${t}).toBeNull();`],
  undefined: (t) => [`expect(${t}).toBeUndefined();`],
  void: (t) => [`expect(${t}).toBeUndefined();`],
  none: (t) => [`expect(${t}).toBeUndefined();`],
  map: (t) => [`expect(${t}).toBeInstanceOf(Map);`],
  set: (t) => [`expect(${t}).toBeInstanceOf(Set);`],
  function: (t) => [`expect(typeof ${t}).toBe('function');`],
};

function objectShapeAssertion(
  returnType: string | undefined,
  module: ModuleAnalysis,
  target: string,
): string | undefined {
  if (!returnType) return undefined;
  const inner = returnType.replace(/^Promise<(.+)>$/, '$1').trim();
  const declared = module.types.find((t) => t.name === inner);
  if (!declared || declared.aliasText !== undefined || declared.members.length === 0)
    return undefined;
  const entries = declared.members
    .filter((m) => !m.optional)
    .map((m) => {
      const matcher =
        {
          string: 'expect.any(String)',
          number: 'expect.any(Number)',
          boolean: 'expect.any(Boolean)',
          array: 'expect.any(Array)',
          date: 'expect.any(Date)',
        }[m.typeKind as string] ?? 'expect.anything()';
      return `${/^[A-Za-z_$][\w$]*$/.test(m.name) ? m.name : `'${m.name}'`}: ${matcher}`;
    });
  if (entries.length === 0) return undefined;
  return `expect(${target}).toEqual(expect.objectContaining({ ${entries.join(', ')} }));`;
}

export interface CallPlan {
  title: string;
  body: string[];
  /** The call cannot be asserted safely: render it as it.todo instead of a test. */
  todo?: boolean;
  review?: string;
  isAsync: boolean;
}

/** Builds a "call it with sample input and check the result's shape" test. */
export function buildCallCase(
  label: string,
  callExpression: (args: string) => string,
  info: FunctionInfo,
  samples: SampleArguments,
  module: ModuleAnalysis,
): CallPlan {
  const args = samples.args.join(', ');
  const call = callExpression(args);
  const reviewNotes: string[] = [];
  if (samples.guessed)
    reviewNotes.push(
      'Inputs were guessed from parameter names because no type information exists; confirm they are valid.',
    );

  if (info.isGenerator) {
    return {
      title: `${label} returns an iterator`,
      body: [`const iterator = ${call};`, "expect(typeof iterator.next).toBe('function');"],
      isAsync: false,
      ...(reviewNotes.length ? { review: reviewNotes.join('\n') } : {}),
    };
  }

  const resultLine = info.isAsync ? `const result = await ${call};` : `const result = ${call};`;
  const shape = objectShapeAssertion(info.returnType, module, 'result');
  const kindAssertions = PRIMITIVE_ASSERTIONS[info.returnKind];
  let assertions: string[];
  let title: string;
  if (shape) {
    assertions = [shape];
    title = `${label} returns the declared shape`;
  } else if (kindAssertions) {
    assertions = kindAssertions('result');
    title = `${label} returns ${info.returnKind === 'none' || info.returnKind === 'void' ? 'nothing' : `a ${info.returnKind === 'null' ? 'null value' : info.returnKind}`} for sample input`;
  } else if (info.returnKind === 'object') {
    assertions = ['expect(result).toEqual(expect.any(Object));', 'expect(result).not.toBeNull();'];
    title = `${label} returns an object for sample input`;
  } else {
    // No reliable information about the result. A function that can throw may well throw for the
    // invented input, so asserting that the call completes would produce a wrong test.
    if (info.throws.length > 0) {
      return {
        title: `${label} with realistic input`,
        body: [],
        todo: true,
        isAsync: info.isAsync,
        review: [
          'The return value could not be inferred and the function can throw for some inputs.',
          'Provide valid arguments and assert the exact result.',
          ...reviewNotes,
        ].join('\n'),
      };
    }
    assertions = [];
    title = `${label} completes without throwing for sample input`;
    reviewNotes.push(
      'The return value could not be inferred. Add an exact expectation for the result.',
    );
  }

  const body =
    assertions.length > 0
      ? [resultLine, ...assertions]
      : info.isAsync
        ? [`await ${call}; // rejects (and fails the test) if the call throws`]
        : [`expect(() => ${call}).not.toThrow();`];
  return {
    title,
    body,
    isAsync: info.isAsync,
    ...(reviewNotes.length ? { review: reviewNotes.join('\n') } : {}),
  };
}

/** Converts the result of {@link buildCallCase} into a test case (or a to-do). */
export function callPlanToCase(plan: CallPlan): TestCase {
  if (plan.todo) {
    return { title: plan.title, todo: true, ...(plan.review ? { review: plan.review } : {}) };
  }
  return {
    title: plan.title,
    body: plan.body,
    isAsync: plan.isAsync,
    ...(plan.review ? { review: plan.review } : {}),
  };
}

const SIDE_EFFECT_ADVICE: Record<SideEffectKind, string> = {
  network:
    'it performs network requests. Mock fetch / the HTTP client first (for example with mockFetch from "kuwasafe-js/mocking").',
  filesystem:
    'it reads or writes files. Run it against a temporary directory (withTempDir from "kuwasafe-js/node") or mock the fs module.',
  process:
    'it spawns or terminates processes. Mock child_process / process.exit before testing it.',
};

/**
 * Functions with direct side effects are never called with invented input: a generated test must not
 * reach the network, change files or kill the test process. They get an explicit to-do instead.
 */
function sideEffectCase(label: string, info: FunctionInfo): TestCase {
  return {
    title: `${label} with realistic input and a mocked ${info.sideEffects.join('/')} dependency`,
    todo: true,
    review: `Not called automatically: ${info.sideEffects.map((kind) => SIDE_EFFECT_ADVICE[kind]).join(' ')}`,
  };
}

function throwCases(
  label: string,
  info: FunctionInfo,
  covered: Set<number> = new Set(),
): TestCase[] {
  return info.throws
    .filter((thrown) => !covered.has(thrown.line))
    .map((thrown) => ({
      title: `${label} throws ${thrown.expression}${thrown.condition ? ` when ${thrown.condition}` : ''}`,
      todo: true,
      review: `Source line ${thrown.line} throws. Arrange an input that triggers it and assert the error type/message.`,
    }));
}

/** Edge-case tests derived from the function's branches (see `edge-cases.ts`); empty when disabled. */
function edgeCasesFor(
  ctx: GenerationContext,
  input: Omit<EdgeCaseInput, 'typescript'>,
): EdgeCaseResult {
  if (!ctx.config.generator.edgeCases)
    return { cases: [], coveredThrowLines: new Set(), coversSampleReturn: false };
  return buildEdgeCases({ ...input, typescript: ctx.language === 'ts' });
}

export interface FunctionSuiteOptions {
  /** Expression used to call the function; defaults to the imported local name. */
  callee?: string;
  /** Overrides the suite title. */
  title?: string;
  skipExportCheck?: boolean;
}

/** Test suite for an exported plain function (utility, service helper, server action...). */
export function buildFunctionSuite(
  symbol: Extract<ExportedSymbol, { kind: 'function' }>,
  module: ModuleAnalysis,
  ctx: GenerationContext,
  options: FunctionSuiteOptions = {},
): TestSuite {
  const local = options.callee ?? localNameFor(symbol, module);
  const info = symbol.info;
  const samples = sampleArguments(info.params, sampleContext(module, ctx));
  const cases: TestCase[] = [];
  if (!options.skipExportCheck) {
    cases.push({
      title: 'is exported as a function',
      body: [`expect(typeof ${local}).toBe('function');`],
    });
  }
  let covered = new Set<number>();
  let edgeCases: TestCase[] = [];
  if (info.sideEffects.length > 0) {
    cases.push(sideEffectCase(`${info.name}()`, info));
  } else if (samples.complete) {
    const call = buildCallCase(
      `${info.name}()`,
      (args) => `${local}(${args})`,
      info,
      samples,
      module,
    );
    const edge = edgeCasesFor(ctx, {
      label: `${info.name}()`,
      info,
      samples,
      call: (args) => `${local}(${args})`,
      prefix: [],
      stateless: true,
    });
    edgeCases = edge.cases;
    covered = edge.coveredThrowLines;
    // An exact-result test for the sample input supersedes the shape-only smoke test.
    if (!(edge.coversSampleReturn && !call.todo)) cases.push(callPlanToCase(call));
    if (info.isAsync && !info.isGenerator && !call.todo) {
      cases.push({
        title: `${info.name}() returns a promise`,
        body: [
          `const pending = ${local}(${samples.args.join(', ')});`,
          'expect(pending).toBeInstanceOf(Promise);',
          'await pending;',
        ],
        isAsync: true,
      });
    }
  } else {
    cases.push({
      title: `${info.name}() with realistic input (${samples.unresolved.join(', ')})`,
      todo: true,
      review: `Could not synthesise values for: ${samples.unresolved.join(', ')}. Provide realistic arguments and assert the result.`,
    });
  }
  cases.push(...edgeCases, ...throwCases(`${info.name}()`, info, covered));
  return { title: options.title ?? info.name, cases };
}

function constructExpression(local: string, samples: SampleArguments): string {
  return `new ${local}(${samples.args.join(', ')})`;
}

/** Test suite for an exported plain class: construction plus each public method. */
export function buildClassSuite(
  symbol: Extract<ExportedSymbol, { kind: 'class' }>,
  module: ModuleAnalysis,
  ctx: GenerationContext,
  options: { title?: string } = {},
): TestSuite {
  const cls = symbol.info;
  const local = localNameFor(symbol, module);
  const sc = sampleContext(module, ctx);
  const ctorSamples = sampleArguments(cls.constructorParams, sc);
  const cases: TestCase[] = [];

  if (cls.isAbstract) {
    cases.push({
      title: 'is an abstract class',
      todo: true,
      review: 'Abstract classes cannot be instantiated; test them through a concrete subclass.',
    });
    return { title: options.title ?? cls.name, cases };
  }

  if (ctorSamples.complete) {
    cases.push({
      title: 'can be constructed',
      body: [
        `const instance = ${constructExpression(local, ctorSamples)};`,
        `expect(instance).toBeInstanceOf(${local});`,
      ],
    });
  } else {
    cases.push({
      title: `can be constructed (${ctorSamples.unresolved.join(', ')})`,
      todo: true,
      review: `Could not synthesise constructor arguments for: ${ctorSamples.unresolved.join(', ')}. Provide fakes or mocks.`,
    });
  }

  const methods = cls.methods.filter(
    (m: MethodInfo) => m.visibility === 'public' && m.kind === 'method',
  );
  for (const method of methods) {
    const label = `${cls.name}${method.isStatic ? '.' : '#'}${method.name}()`;
    const samples = sampleArguments(method.params, sc);
    let covered = new Set<number>();
    if (method.sideEffects.length > 0) {
      cases.push(sideEffectCase(label, method));
    } else if (!samples.complete || (!method.isStatic && !ctorSamples.complete)) {
      const missing = [
        ...(method.isStatic ? [] : ctorSamples.unresolved.map((n) => `constructor ${n}`)),
        ...samples.unresolved,
      ];
      cases.push({
        title: `${label} with realistic input (${missing.join(', ')})`,
        todo: true,
        review: `Could not synthesise: ${missing.join(', ')}.`,
      });
    } else {
      const callee = (args: string): string =>
        method.isStatic ? `${local}.${method.name}(${args})` : `instance.${method.name}(${args})`;
      const call = buildCallCase(label, callee, method, samples, module);
      const body = method.isStatic
        ? call.body
        : [`const instance = ${constructExpression(local, ctorSamples)};`, ...call.body];
      const edge = edgeCasesFor(ctx, {
        label,
        info: method,
        samples,
        call: callee,
        prefix: method.isStatic
          ? []
          : [`const instance = ${constructExpression(local, ctorSamples)};`],
        stateless: false,
      });
      if (!(edge.coversSampleReturn && !call.todo)) cases.push(callPlanToCase({ ...call, body }));
      cases.push(...edge.cases);
      covered = edge.coveredThrowLines;
    }
    cases.push(...throwCases(label, method, covered));
  }
  return { title: options.title ?? cls.name, cases };
}
