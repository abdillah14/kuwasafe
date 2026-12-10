import type { ExitPoint, FunctionInfo, ParamInfo, TestCase } from '@kuwasafe/core';
import ts from 'typescript';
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
  type Solution,
  type Value,
} from './condition.js';
import { splitTopLevel, type SampleArguments } from './samples.js';

/**
 * Smart edge-case generation.
 *
 * The generator reads every `throw` / `return` in a function together with the `if` conditions that guard
 * it, then *solves* for arguments that reach each one (see `condition.ts`). Expected results are computed
 * by a small, pure evaluator, never by running the user's code. Whatever cannot be decided statically is
 * left alone (or turned into an `it.todo` proposal) rather than guessed.
 */

export interface EdgeCaseInput {
  /** Display label such as `divide()`. */
  label: string;
  info: FunctionInfo;
  samples: SampleArguments;
  /** Builds the call expression for the given argument text. */
  call: (args: string) => string;
  /** Statements that must run before the call (instance creation). */
  prefix: string[];
  typescript: boolean;
  /** False for methods: instance state may influence the result, so determinism checks are skipped. */
  stateless: boolean;
}

export interface EdgeCaseResult {
  cases: TestCase[];
  /** Lines of `throw` statements covered by a concrete test (no to-do needed). */
  coveredThrowLines: Set<number>;
  /** An exact-result test for the sample arguments exists, so a shape-only smoke test is redundant. */
  coversSampleReturn: boolean;
}

/** Calls that cannot change external state; anything else makes a determinism check unsafe. */
const PURE_CALL =
  /^(?:(?:Math|Number|String|Array|Object|JSON|Boolean)\.\w+|parse(?:Int|Float)|isNaN|isFinite|String|Number|Boolean|[A-Za-z_$][\w$]*\.(?:map|filter|reduce|slice|trim|trimStart|trimEnd|toLowerCase|toUpperCase|join|split|concat|includes|indexOf|replace|padStart|padEnd|repeat|flat|flatMap|toString|toFixed|keys|values|entries|startsWith|endsWith|at))$/;

const MAX_EDGE_TESTS = 10;
const MAX_BOUNDARY_TESTS = 5;
const MAX_INVALID_TESTS = 3;
const MAX_INVOLVED = 4;
const MAX_CANDIDATES = 48;
const BUILTIN_ERRORS = new Set([
  'Error',
  'TypeError',
  'RangeError',
  'SyntaxError',
  'ReferenceError',
  'EvalError',
  'URIError',
]);

interface ParsedCondition {
  expression: ts.Expression | undefined;
  negate: boolean;
}
interface ParsedExit {
  exit: ExitPoint;
  conditions: ParsedCondition[];
}

type PathState = 'true' | 'false' | 'unknown';

function pathState(conditions: ParsedCondition[], env: Env): PathState {
  let unknown = false;
  for (const condition of conditions) {
    if (!condition.expression) {
      unknown = true;
      continue;
    }
    const truth = evaluateTruth(condition.expression, env);
    if (truth === UNKNOWN) unknown = true;
    else if (truth === condition.negate) return 'false';
  }
  return unknown ? 'unknown' : 'true';
}

/** Index of the exit that certainly fires for `env`, or undefined when that cannot be decided. */
function firingExit(exits: ParsedExit[], env: Env): number | undefined {
  for (const [index, parsed] of exits.entries()) {
    const state = pathState(parsed.conditions, env);
    if (state === 'false') continue;
    if (state === 'unknown') return undefined;
    return parsed.exit.uncertain ? undefined : index;
  }
  return undefined;
}

function evaluateText(text: string | undefined): Result {
  if (text === undefined) return undefined;
  const expression = parseExpression(text);
  return expression ? evaluate(expression, {}) : UNKNOWN;
}

// --- candidate generation ----------------------------------------------------------------------------------

interface Mentions {
  numbers: number[];
  strings: string[];
  /** `param.field` accesses by parameter name. */
  fields: Map<string, Set<string>>;
}

function collectMentions(exits: ParsedExit[], paramNames: Set<string>): Mentions {
  const mentions: Mentions = { numbers: [], strings: [], fields: new Map() };
  const visit = (node: ts.Node): void => {
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      paramNames.has(node.expression.text)
    ) {
      const set = mentions.fields.get(node.expression.text) ?? new Set<string>();
      set.add(node.name.text);
      mentions.fields.set(node.expression.text, set);
    }
    ts.forEachChild(node, visit);
  };
  for (const { conditions } of exits) {
    for (const { expression } of conditions) {
      if (!expression) continue;
      const literals = literalsIn(expression);
      mentions.numbers.push(...literals.numbers);
      mentions.strings.push(...literals.strings);
      visit(expression);
    }
  }
  return mentions;
}

function unique(values: Result[]): Result[] {
  const seen = new Set<string>();
  const result: Result[] = [];
  for (const value of values) {
    const key = valueKey(value);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(value);
  }
  return result;
}

function neighbours(numbers: number[]): number[] {
  return numbers.flatMap((n) => (Number.isFinite(n) ? [n, n + 1, n - 1] : [n]));
}

type MemberKind = 'string' | 'number' | 'boolean' | 'array' | 'object' | 'opaque' | 'literal';

interface Member {
  kind: MemberKind;
  literal?: Value;
}

const LITERAL_TEXT =
  /^(?:null|undefined|true|false|-?\d[\d_.]*|'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")$/;

function classifyMember(member: string): Member {
  const text = member.trim();
  if (text === 'string' || text === 'number' || text === 'boolean') return { kind: text };
  if (LITERAL_TEXT.test(text)) {
    const parsed = parseExpression(text);
    const literal = parsed ? evaluate(parsed, {}) : UNKNOWN;
    if (literal !== UNKNOWN) return { kind: 'literal', literal };
  }
  if (/\[\]$/.test(text) || /^(?:readonly\s+)?Array</.test(text) || text.startsWith('['))
    return { kind: 'array' };
  if (text === 'object' || /^Record</.test(text) || text.startsWith('{')) return { kind: 'object' };
  return { kind: 'opaque' };
}

interface ModelContext {
  mentions: Mentions;
}

function buildModel(
  param: ParamInfo,
  index: number,
  samples: SampleArguments,
  unstable: Set<string>,
  context: ModelContext,
): ParamModel | undefined {
  if (param.rest || param.destructured || unstable.has(param.name)) return undefined;
  if (!/^[A-Za-z_$][\w$]*$/.test(param.name)) return undefined;

  const provided = index < samples.args.length;
  let base: Result;
  if (provided) base = evaluateText(samples.args[index]);
  else if (param.defaultText !== undefined) base = evaluateText(param.defaultText);
  else base = undefined;

  if (param.typeKind === 'function') {
    return {
      name: param.name,
      kind: param.typeKind,
      base,
      candidates: [base],
      fitting: new Set([valueKey(base)]),
    };
  }

  const members = param.type
    ? splitTopLevel(param.type, ['|']).map((member) => classifyMember(member))
    : [];
  const anyType =
    members.length === 0 ||
    param.typeKind === 'any' ||
    param.typeKind === 'unknown' ||
    /\b(?:any|unknown)\b/.test(param.type ?? '');
  const kinds = new Set(members.map((member) => member.kind));

  const fit: Result[] = [];
  const numbers = neighbours(context.mentions.numbers);
  const strings = context.mentions.strings;

  if (anyType || kinds.has('number')) {
    fit.push(...numbers, 0, 1, -1, 0.5, 100, Number.MAX_SAFE_INTEGER);
    fit.push(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY);
  }
  if (anyType || kinds.has('string')) {
    fit.push(...strings, '', ' ', 'abc');
    for (const n of context.mentions.numbers) {
      if (Number.isInteger(n) && n > 0 && n <= 64) {
        fit.push('a'.repeat(n), 'a'.repeat(n + 1), 'a'.repeat(Math.max(0, n - 1)));
      }
    }
  }
  if (anyType || kinds.has('boolean')) fit.push(true, false);
  if (anyType || kinds.has('array')) {
    fit.push([]);
    const element = Array.isArray(base) ? base[0] : undefined;
    if (element !== undefined) {
      for (const n of context.mentions.numbers) {
        if (Number.isInteger(n) && n > 0 && n <= 12) {
          fit.push(
            Array.from({ length: n }, () => element),
            Array.from({ length: n + 1 }, () => element),
          );
        }
      }
    }
  }
  if (anyType || kinds.has('object')) fit.push({});
  for (const member of members) {
    if (member.kind === 'literal') fit.push(member.literal);
  }
  if (param.optional && param.defaultText === undefined) fit.push(undefined);
  if (anyType) fit.push(null, undefined);

  // Object-typed parameters: vary the fields the conditions look at, keeping the rest of the sample intact.
  const variants: Result[] = [];
  const fitVariants: Value[] = [];
  const fieldNames = [...(context.mentions.fields.get(param.name) ?? [])].slice(0, 3);
  if (base !== null && typeof base === 'object' && !Array.isArray(base)) {
    const baseObject = base as { [key: string]: Value };
    const fieldValues: Value[] = [
      ...neighbours(context.mentions.numbers),
      ...context.mentions.strings,
      0,
      1,
      -1,
      '',
      true,
      false,
      null,
      undefined,
    ];
    const perField = (name: string): Array<{ name: string; value: Value }> =>
      unique(fieldValues)
        .slice(0, 14)
        .map((value) => ({ name, value: value as Value }));
    const singles = fieldNames.flatMap(perField);
    for (const { name, value } of singles) {
      const variant = { ...baseObject, [name]: value };
      variants.push(variant);
      const original = baseObject[name];
      if (
        original !== undefined &&
        original !== null &&
        typeof original === typeof value &&
        value !== null
      ) {
        fitVariants.push(variant);
      }
    }
    if (fieldNames.length >= 2) {
      const [first, second] = fieldNames as [string, string];
      for (const a of perField(first).slice(0, 6)) {
        for (const b of perField(second).slice(0, 6)) {
          variants.push({ ...baseObject, [a.name]: a.value, [b.name]: b.value });
        }
      }
    }
  }

  // Values that violate the declared type but are common real-world inputs (the "invalid input" cases).
  const invalid: Result[] = [null, undefined, '', 0, Number.NaN, 'abc', {}, [], -1, true];

  const candidates = unique([base, ...fit, ...variants, ...invalid]).slice(0, MAX_CANDIDATES);
  if (param.defaultText !== undefined) {
    // An explicit `undefined` would trigger the default instead of binding undefined.
    const withoutUndefined = candidates.filter((candidate) => candidate !== undefined);
    candidates.length = 0;
    candidates.push(...withoutUndefined);
  }
  const fitting = new Set<string>([
    valueKey(base),
    ...fit.map(valueKey),
    ...fitVariants.map(valueKey),
  ]);
  if (anyType) for (const candidate of candidates) fitting.add(valueKey(candidate));
  return { name: param.name, kind: param.typeKind, base, candidates, fitting };
}

// --- test construction --------------------------------------------------------------------------------------

const CLIP = 90;
function clipText(text: string, max = CLIP): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function describeConditions(exit: ExitPoint): string {
  return clipText(
    exit.path
      .map((condition) => (condition.negate ? `!(${condition.expression})` : condition.expression))
      .join(' && '),
  );
}

function assertionsFor(value: Value): string[] {
  if (value === undefined) return ['expect(result).toBeUndefined();'];
  if (value === null) return ['expect(result).toBeNull();'];
  if (typeof value === 'number') {
    if (Number.isNaN(value)) return ['expect(result).toBeNaN();'];
    if (Number.isFinite(value) && !Number.isInteger(value))
      return [`expect(result).toBeCloseTo(${renderValue(value)});`];
    return [`expect(result).toBe(${renderValue(value)});`];
  }
  if (typeof value === 'string' || typeof value === 'boolean')
    return [`expect(result).toBe(${renderValue(value)});`];
  return [`expect(result).toEqual(${renderValue(value)});`];
}

interface ThrownDescription {
  cls?: string;
  builtin: boolean;
  message?: string;
}

function describeThrown(exit: ExitPoint, env: Env): ThrownDescription {
  const parsed = parseExpression(exit.expression);
  let node = parsed;
  while (node && (ts.isParenthesizedExpression(node) || ts.isAwaitExpression(node)))
    node = node.expression;
  if (
    node &&
    (ts.isNewExpression(node) || ts.isCallExpression(node)) &&
    ts.isIdentifier(node.expression)
  ) {
    const cls = node.expression.text;
    const first = node.arguments?.[0];
    const message = first ? evaluate(first, env) : undefined;
    return {
      cls,
      builtin: BUILTIN_ERRORS.has(cls),
      ...(typeof message === 'string' && message.length > 0 ? { message } : {}),
    };
  }
  return { builtin: false };
}

interface Draft {
  key: string;
  priority: number;
  testCase: TestCase;
  throwLine?: number;
  /** A `return` test that uses exactly the sample arguments (it makes the generic smoke test redundant). */
  sample?: boolean;
}

export function buildEdgeCases(input: EdgeCaseInput): EdgeCaseResult {
  const { info } = input;
  const result: EdgeCaseResult = {
    cases: [],
    coveredThrowLines: new Set(),
    coversSampleReturn: false,
  };
  if (info.isGenerator || info.returnKind === 'jsx') return result;

  const parsedExits: ParsedExit[] = info.exits.map((exit) => ({
    exit,
    conditions: exit.path.map((condition) => ({
      expression: parseExpression(condition.expression),
      negate: condition.negate,
    })),
  }));
  const paramNames = new Set(
    info.params.filter((p) => !p.rest && !p.destructured).map((p) => p.name),
  );
  const mentions = collectMentions(parsedExits, paramNames);
  const unstable = new Set(info.unstableParams);
  const models = info.params.map((param, index) =>
    buildModel(param, index, input.samples, unstable, { mentions }),
  );
  const guessedNote = input.samples.guessed
    ? 'Inputs were guessed from parameter names because no type information exists; confirm they are valid.'
    : undefined;

  const render = (solution: Solution): string => {
    const changed = new Set(solution.changed);
    const lastChanged = Math.max(-1, ...solution.changed);
    const length = Math.max(input.samples.args.length, lastChanged + 1);
    const parts: string[] = [];
    for (let index = 0; index < length; index += 1) {
      const model = models[index];
      if (!changed.has(index)) {
        parts.push(input.samples.args[index] ?? 'undefined');
        continue;
      }
      const value = solution.values[index];
      if (value === UNKNOWN || !model) {
        parts.push('undefined');
        continue;
      }
      const fits = model.fitting.has(valueKey(value));
      parts.push(`${renderValue(value as Value)}${input.typescript && !fits ? ' as never' : ''}`);
    }
    return parts.join(', ');
  };

  const describeChange = (solution: Solution): string =>
    solution.changed
      .map(
        (index) =>
          `${models[index]?.name ?? '?'} = ${clipText(renderValue(solution.values[index] as Value), 30)}`,
      )
      .join(', ');

  const drafts: Draft[] = [];
  const envOf = (solution: Solution): Env => {
    const env: Env = {};
    models.forEach((model, index) => {
      if (model) env[model.name] = solution.values[index] as Result;
    });
    return env;
  };

  const throwBody = (
    args: string,
    thrown: ThrownDescription,
  ): { body: string[]; review?: string } => {
    const call = input.call(args);
    const expectThrow = (matcher: string): string =>
      info.isAsync
        ? `await expect(${call}).rejects.toThrow(${matcher});`
        : `expect(() => ${call}).toThrow(${matcher});`;
    const lines: string[] = [];
    let review: string | undefined;
    if (thrown.builtin && thrown.cls) lines.push(expectThrow(thrown.cls));
    if (thrown.message) lines.push(expectThrow(renderValue(thrown.message)));
    if (lines.length === 0) {
      lines.push(expectThrow(''));
      review = thrown.cls
        ? `Throws ${thrown.cls}: assert its type or message (import it from the module that defines it).`
        : 'The thrown value could not be determined statically; assert its type or message.';
    }
    return { body: [...input.prefix, ...lines], ...(review ? { review } : {}) };
  };

  const outcomeDraft = (
    exitIndex: number,
    solution: Solution,
    reason: { when?: string; boundary?: string },
    priority: number,
  ): Draft | undefined => {
    const parsed = parsedExits[exitIndex];
    if (!parsed) return undefined;
    const env = envOf(solution);
    const args = render(solution);
    const suffix = reason.when
      ? ` when ${reason.when}`
      : reason.boundary
        ? ` for ${reason.boundary}`
        : ' for sample input';
    if (parsed.exit.kind === 'throw') {
      const thrown = describeThrown(parsed.exit, env);
      const { body, review } = throwBody(args, thrown);
      const what = thrown.cls
        ? `${thrown.cls}${thrown.message ? ` ("${clipText(thrown.message, 40)}")` : ''}`
        : 'an error';
      return {
        key: `throw|${args}|${parsed.exit.line}`,
        priority,
        throwLine: parsed.exit.line,
        testCase: {
          title: `${input.label} throws ${what}${suffix}`,
          body,
          isAsync: info.isAsync,
          ...(review || guessedNote
            ? { review: [review, guessedNote].filter(Boolean).join('\n') }
            : {}),
        },
      };
    }
    // return exit
    let value: Result = undefined;
    if (parsed.exit.expression !== '') {
      const expression = parseExpression(parsed.exit.expression);
      value = expression ? evaluate(expression, env) : UNKNOWN;
    }
    if (value === UNKNOWN) return undefined;
    const rendered = renderValue(value);
    if (rendered.length > 160) return undefined;
    const call = input.call(args);
    return {
      key: `return|${args}|${rendered}`,
      priority: solution.changed.length === 0 ? -1 : priority,
      sample: solution.changed.length === 0,
      testCase: {
        title: `${input.label} returns ${clipText(rendered, 40)}${suffix}`,
        body: [
          ...input.prefix,
          `const result = ${info.isAsync ? 'await ' : ''}${call};`,
          ...assertionsFor(value),
        ],
        isAsync: info.isAsync,
        ...(guessedNote ? { review: guessedNote } : {}),
      },
    };
  };

  // 1. One test per reachable exit, solved from the guarding conditions.
  if (info.sideEffects.length === 0 && input.samples.complete && parsedExits.length > 0) {
    parsedExits.forEach((parsed, exitIndex) => {
      if (parsed.exit.uncertain) return;
      const involvedNames = new Set<string>();
      for (const earlier of parsedExits.slice(0, exitIndex + 1)) {
        for (const { expression } of earlier.conditions) {
          if (expression) for (const name of identifiersIn(expression)) involvedNames.add(name);
        }
      }
      const involved = models
        .map((model, index) => (model && involvedNames.has(model.name) ? index : -1))
        .filter((index) => index >= 0);
      if (involved.length > MAX_INVOLVED) return;
      const solution = search(
        models,
        involved,
        (env) => firingExit(parsedExits, env) === exitIndex,
      );
      if (!solution) return;
      const when = parsed.exit.path.length > 0 ? describeConditions(parsed.exit) : undefined;
      const draft = outcomeDraft(
        exitIndex,
        solution,
        when ? { when } : {},
        parsed.exit.kind === 'throw' ? 0 : 1,
      );
      if (draft) drafts.push(draft);
    });

    // 2. Boundary values for each parameter, holding the others at their sample values.
    let boundaryCount = 0;
    models.forEach((model, index) => {
      if (!model || boundaryCount >= MAX_BOUNDARY_TESTS) return;
      const edges: Result[] = [];
      if (typeof model.base === 'number') edges.push(0, -1);
      else if (typeof model.base === 'string') edges.push('', ' ');
      else if (Array.isArray(model.base)) edges.push([]);
      else if (typeof model.base === 'boolean') edges.push(!model.base);
      for (const edge of edges) {
        if (boundaryCount >= MAX_BOUNDARY_TESTS) break;
        if (valueKey(edge) === valueKey(model.base) || !model.fitting.has(valueKey(edge))) continue;
        const values = models.map((m) => (m ? m.base : UNKNOWN));
        values[index] = edge;
        const solution: Solution = { values, changed: [index] };
        const exitIndex = firingExit(parsedExits, envOf(solution));
        if (exitIndex === undefined) continue;
        const draft = outcomeDraft(exitIndex, solution, { boundary: describeChange(solution) }, 2);
        if (draft && !drafts.some((existing) => existing.key === draft.key)) {
          drafts.push(draft);
          boundaryCount += 1;
        }
      }
    });

    // 2b. Invalid input (NaN, null, undefined) where the outcome is still decidable. These document what the
    // code does today; they are flagged for review because the "right" behaviour is a product decision.
    let invalidCount = 0;
    models.forEach((model, index) => {
      if (!model || invalidCount >= MAX_INVALID_TESTS) return;
      const invalid: Result[] = [];
      if (typeof model.base === 'number') invalid.push(Number.NaN, null, undefined);
      else if (typeof model.base === 'string') invalid.push(null, undefined);
      for (const bad of invalid) {
        if (invalidCount >= MAX_INVALID_TESTS) break;
        if (bad === undefined && input.info.params[index]?.defaultText !== undefined) continue;
        const values = models.map((m) => (m ? m.base : UNKNOWN));
        values[index] = bad;
        const solution: Solution = { values, changed: [index] };
        const exitIndex = firingExit(parsedExits, envOf(solution));
        if (exitIndex === undefined) continue;
        const draft = outcomeDraft(
          exitIndex,
          solution,
          { boundary: `invalid input ${describeChange(solution)}` },
          3,
        );
        if (!draft || drafts.some((existing) => existing.key === draft.key)) continue;
        // "NaN in, NaN out" is expected and not worth a test of its own.
        if (draft.key.endsWith('|Number.NaN')) continue;
        const note =
          'Documents current behaviour for invalid input. Decide whether it should be rejected instead, and adjust the code or this test.';
        draft.testCase.review = [draft.testCase.review, note].filter(Boolean).join('\n');
        drafts.push(draft);
        invalidCount += 1;
      }
    });
  }

  // 3. null / undefined arguments that are dereferenced without a guard.
  if (info.sideEffects.length === 0 && input.samples.complete) {
    for (const deref of info.nullDerefs) {
      const index = info.params.findIndex((param) => param.name === deref.param);
      const model = models[index];
      if (!model || index < 0) continue;
      const values = models.map((m) => (m ? m.base : UNKNOWN));
      values[index] = null;
      const solution: Solution = { values, changed: [index] };
      const env = envOf(solution);
      const earlier = parsedExits.filter((parsed) => parsed.exit.line < deref.line);
      if (!earlier.every((parsed) => pathState(parsed.conditions, env) === 'false')) continue;
      const args = render(solution);
      const call = input.call(args);
      const line = info.isAsync
        ? `await expect(${call}).rejects.toThrow(TypeError);`
        : `expect(() => ${call}).toThrow(TypeError);`;
      drafts.push({
        key: `null|${deref.param}`,
        priority: 3,
        testCase: {
          title: `${input.label} throws a TypeError when ${deref.param} is null`,
          body: [...input.prefix, line],
          isAsync: info.isAsync,
          review: `\`${deref.param}\` is dereferenced (line ${deref.line}) without a null check, so null currently raises a TypeError. If null should be handled gracefully, add a guard and replace this test.`,
        },
      });
    }
  }

  // 4. Calling twice with the same input gives the same output (pure-looking functions only).
  if (
    input.stateless &&
    input.samples.complete &&
    info.sideEffects.length === 0 &&
    !info.nondeterministic &&
    !drafts.some((draft) => draft.sample) &&
    !info.isAsync &&
    !['none', 'void', 'undefined', 'function', 'promise'].includes(info.returnKind) &&
    info.calls.every((callee) => PURE_CALL.test(callee)) &&
    info.unstableParams.length === 0
  ) {
    const args = input.samples.args.join(', ');
    drafts.push({
      key: 'deterministic',
      priority: 4,
      testCase: {
        title: `${input.label} is deterministic for the same input`,
        body: [
          `const first = ${input.call(args)};`,
          `const second = ${input.call(args)};`,
          'expect(second).toEqual(first);',
        ],
      },
    });
  }

  const seen = new Set<string>();
  const ordered = drafts
    .sort((a, b) => a.priority - b.priority)
    .filter((draft) => {
      if (seen.has(draft.key)) return false;
      seen.add(draft.key);
      return true;
    })
    .slice(0, MAX_EDGE_TESTS);
  for (const draft of ordered) {
    result.cases.push(draft.testCase);
    if (draft.throwLine !== undefined) result.coveredThrowLines.add(draft.throwLine);
    if (draft.sample) result.coversSampleReturn = true;
  }

  const proposal = proposeInputs(input, models);
  if (proposal) result.cases.push(proposal);
  return result;
}

// --- proposals ----------------------------------------------------------------------------------------------

function proposeInputs(
  input: EdgeCaseInput,
  models: (ParamModel | undefined)[],
): TestCase | undefined {
  const lines: string[] = [];
  for (const [index, param] of input.info.params.entries()) {
    const members = param.type
      ? splitTopLevel(param.type, ['|']).map((m) => classifyMember(m).kind)
      : [];
    const kind = param.typeKind;
    const name = param.destructured ? `{ ${param.destructured.join(', ')} }` : param.name;
    const suggestions: string[] = [];
    if (kind === 'number' || members.includes('number'))
      suggestions.push('0, -1, a fractional value, Number.MAX_SAFE_INTEGER, NaN, Infinity');
    if (kind === 'string' || members.includes('string'))
      suggestions.push("'' (empty), whitespace only, a very long string, unicode / emoji");
    if (kind === 'array' || kind === 'tuple' || members.includes('array'))
      suggestions.push('[] (empty), one item, duplicates, a very large array, null entries');
    if (kind === 'object' || kind === 'reference' || members.includes('object'))
      suggestions.push('{} (missing required fields), unexpected extra fields');
    if (kind === 'union' || kind === 'literal')
      suggestions.push('every member of the union and one value outside it');
    if (kind === 'function')
      suggestions.push('a callback that throws, a callback that returns nothing');
    if (kind === 'boolean') continue;
    // Primitive parameters are already probed with concrete boundary and invalid-input tests.
    if (models[index] && (kind === 'number' || kind === 'string')) continue;
    if (suggestions.length === 0 && kind !== 'any' && kind !== 'unknown') continue;
    if (suggestions.length === 0)
      suggestions.push('values of every primitive type, objects, arrays');
    suggestions.push('null and undefined (document the expected behaviour)');
    lines.push(`${name}${models[index] ? '' : ' (not analysed)'}: ${suggestions.join('; ')}`);
  }
  if (lines.length === 0) return undefined;
  return {
    title: `${input.label} with edge-case inputs`,
    todo: true,
    review: [
      'Proposed inputs to try, then assert the behaviour you want:',
      ...lines.map((l) => `- ${l}`),
    ].join('\n'),
  };
}
