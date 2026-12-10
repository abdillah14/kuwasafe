import ts from 'typescript';

/**
 * A tiny, side-effect-free evaluator for the `if` conditions found in source code.
 *
 * It exists so the smart generator can *derive* inputs that reach a given `throw` / `return` instead of
 * guessing. Evaluation is three-valued: anything it cannot decide statically yields {@link UNKNOWN},
 * and callers must treat UNKNOWN as "do not claim anything". Nothing here ever executes user code;
 * only a closed set of pure built-ins (string/array/number helpers, `RegExp.test`) is interpreted.
 */

export const UNKNOWN: unique symbol = Symbol('unknown');
export type Unknown = typeof UNKNOWN;

export type Value =
  number | string | boolean | null | undefined | Value[] | { [key: string]: Value };
export type Result = Value | Unknown;
export type Env = Record<string, Result>;

const parseCache = new Map<string, ts.Expression | undefined>();

/** Parses a single expression; returns undefined when the text is not one valid expression. */
export function parseExpression(text: string): ts.Expression | undefined {
  if (parseCache.has(text)) return parseCache.get(text);
  let expression: ts.Expression | undefined;
  const sf = ts.createSourceFile(
    'condition.ts',
    `(${text});`,
    ts.ScriptTarget.ES2022,
    true,
    ts.ScriptKind.TS,
  );
  const diagnostics = (sf as unknown as { parseDiagnostics?: unknown[] }).parseDiagnostics ?? [];
  const [statement] = sf.statements;
  if (
    diagnostics.length === 0 &&
    sf.statements.length === 1 &&
    statement &&
    ts.isExpressionStatement(statement)
  ) {
    expression = statement.expression;
  }
  parseCache.set(text, expression);
  return expression;
}

type Truth = boolean | Unknown;

function truthy(value: Result): Truth {
  return value === UNKNOWN ? UNKNOWN : Boolean(value);
}

function isPlainObject(value: Result): value is { [key: string]: Value } {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPrimitive(value: Result): value is string | number | boolean | null | undefined {
  return value === null || (typeof value !== 'object' && typeof value !== 'function');
}

function hasOwn(target: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(target, key);
}

/** Evaluates an expression's truthiness with three-valued logic for `&&`, `||` and `!`. */
export function evaluateTruth(node: ts.Expression, env: Env): Truth {
  const inner = unwrap(node);
  if (ts.isPrefixUnaryExpression(inner) && inner.operator === ts.SyntaxKind.ExclamationToken) {
    const value = evaluateTruth(inner.operand, env);
    return value === UNKNOWN ? UNKNOWN : !value;
  }
  if (ts.isBinaryExpression(inner)) {
    const op = inner.operatorToken.kind;
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) {
      const left = evaluateTruth(inner.left, env);
      if (left === false) return false;
      const right = evaluateTruth(inner.right, env);
      if (left === true) return right;
      return right === false ? false : UNKNOWN;
    }
    if (op === ts.SyntaxKind.BarBarToken) {
      const left = evaluateTruth(inner.left, env);
      if (left === true) return true;
      const right = evaluateTruth(inner.right, env);
      if (left === false) return right;
      return right === true ? true : UNKNOWN;
    }
  }
  return truthy(evaluate(inner, env));
}

function unwrap(node: ts.Expression): ts.Expression {
  let current = node;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isTypeAssertionExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

function looseEquals(left: Result, right: Result): Result {
  if (left === UNKNOWN || right === UNKNOWN) return UNKNOWN;
  const leftNullish = left === null || left === undefined;
  const rightNullish = right === null || right === undefined;
  if (leftNullish || rightNullish) return leftNullish && rightNullish;
  if (isPrimitive(left) && isPrimitive(right)) return left == right; // eslint-disable-line eqeqeq
  return UNKNOWN;
}

function compare(op: ts.SyntaxKind, left: Result, right: Result): Result {
  if (left === UNKNOWN || right === UNKNOWN) return UNKNOWN;
  if (!isPrimitive(left) || !isPrimitive(right)) return UNKNOWN;
  // Mixed or nullish operands follow JS coercion rules; `any` keeps the comparison honest.
  const a = left as unknown as number;
  const b = right as unknown as number;
  switch (op) {
    case ts.SyntaxKind.LessThanToken:
      return a < b;
    case ts.SyntaxKind.LessThanEqualsToken:
      return a <= b;
    case ts.SyntaxKind.GreaterThanToken:
      return a > b;
    case ts.SyntaxKind.GreaterThanEqualsToken:
      return a >= b;
    default:
      return UNKNOWN;
  }
}

function arithmetic(op: ts.SyntaxKind, left: Result, right: Result): Result {
  if (typeof left === 'number' && typeof right === 'number') {
    switch (op) {
      case ts.SyntaxKind.PlusToken:
        return left + right;
      case ts.SyntaxKind.MinusToken:
        return left - right;
      case ts.SyntaxKind.AsteriskToken:
        return left * right;
      case ts.SyntaxKind.SlashToken:
        return left / right;
      case ts.SyntaxKind.PercentToken:
        return left % right;
      default:
        return UNKNOWN;
    }
  }
  if (
    op === ts.SyntaxKind.PlusToken &&
    (typeof left === 'string' || typeof right === 'string') &&
    left !== UNKNOWN &&
    right !== UNKNOWN &&
    isPrimitive(left) &&
    isPrimitive(right)
  ) {
    return String(left) + String(right);
  }
  return UNKNOWN;
}

function propertyOf(target: Result, name: string, optional: boolean): Result {
  if (target === UNKNOWN) return UNKNOWN;
  if (target === null || target === undefined) return optional ? undefined : UNKNOWN;
  if (name === 'length' && (typeof target === 'string' || Array.isArray(target)))
    return target.length;
  if (isPlainObject(target)) return hasOwn(target, name) ? target[name] : undefined;
  return UNKNOWN;
}

function elementOf(target: Result, key: Result, optional: boolean): Result {
  if (target === UNKNOWN || key === UNKNOWN) return UNKNOWN;
  if (target === null || target === undefined) return optional ? undefined : UNKNOWN;
  if ((typeof target === 'string' || Array.isArray(target)) && typeof key === 'number') {
    return target[key];
  }
  if (isPlainObject(target) && typeof key === 'string') {
    return hasOwn(target, key) ? target[key] : undefined;
  }
  return UNKNOWN;
}

function evaluateArguments(args: readonly ts.Expression[], env: Env): Result[] | undefined {
  const values = args.map((arg) => evaluate(arg, env));
  return values.includes(UNKNOWN) ? undefined : values;
}

function toNumber(value: Result): Result {
  if (value === UNKNOWN || !isPrimitive(value)) return UNKNOWN;
  return Number(value);
}

function evaluateCall(node: ts.CallExpression, env: Env): Result {
  const callee = unwrap(node.expression);
  const args = evaluateArguments(node.arguments, env);
  if (ts.isIdentifier(callee)) {
    if (!args) return UNKNOWN;
    const [first] = args;
    switch (callee.text) {
      case 'Boolean':
        return Boolean(first);
      case 'Number':
        return toNumber(first);
      case 'String':
        return isPrimitive(first) ? String(first) : UNKNOWN;
      case 'isNaN': {
        const n = toNumber(first);
        return typeof n === 'number' ? Number.isNaN(n) : UNKNOWN;
      }
      case 'isFinite': {
        const n = toNumber(first);
        return typeof n === 'number' ? Number.isFinite(n) : UNKNOWN;
      }
      case 'parseInt':
        return typeof first === 'string' ? Number.parseInt(first, 10) : UNKNOWN;
      case 'parseFloat':
        return typeof first === 'string' ? Number.parseFloat(first) : UNKNOWN;
      default:
        return UNKNOWN;
    }
  }
  if (!ts.isPropertyAccessExpression(callee)) return UNKNOWN;
  const method = callee.name.text;
  const receiverNode = unwrap(callee.expression);

  if (ts.isIdentifier(receiverNode) && !hasOwn(env, receiverNode.text)) {
    if (!args) return UNKNOWN;
    const [first] = args;
    if (receiverNode.text === 'Math') {
      const numbers = args.filter((arg): arg is number => typeof arg === 'number');
      if (numbers.length !== args.length) return UNKNOWN;
      switch (method) {
        case 'abs':
          return Math.abs(numbers[0] as number);
        case 'floor':
          return Math.floor(numbers[0] as number);
        case 'ceil':
          return Math.ceil(numbers[0] as number);
        case 'round':
          return Math.round(numbers[0] as number);
        case 'trunc':
          return Math.trunc(numbers[0] as number);
        case 'sign':
          return Math.sign(numbers[0] as number);
        case 'sqrt':
          return Math.sqrt(numbers[0] as number);
        case 'min':
          return Math.min(...numbers);
        case 'max':
          return Math.max(...numbers);
        case 'pow':
          return Math.pow(numbers[0] as number, numbers[1] as number);
        default:
          return UNKNOWN;
      }
    }
    const namespace = `${receiverNode.text}.${method}`;
    switch (namespace) {
      case 'Array.isArray':
        return Array.isArray(first);
      case 'Number.isNaN':
        return typeof first === 'number' && Number.isNaN(first);
      case 'Number.isFinite':
        return typeof first === 'number' && Number.isFinite(first);
      case 'Number.isInteger':
        return typeof first === 'number' && Number.isInteger(first);
      case 'Number.isSafeInteger':
        return typeof first === 'number' && Number.isSafeInteger(first);
      case 'Object.keys':
        return isPlainObject(first) ? Object.keys(first) : UNKNOWN;
      default:
        return UNKNOWN;
    }
  }

  if (ts.isRegularExpressionLiteral(receiverNode)) {
    if (method !== 'test' || !args || typeof args[0] !== 'string') return UNKNOWN;
    try {
      const match = /^\/(.*)\/([a-z]*)$/s.exec(receiverNode.text);
      if (!match) return UNKNOWN;
      // Drop stateful flags: `test` on a /g or /y regex depends on lastIndex.
      const flags = (match[2] ?? '').replace(/[gy]/g, '');
      return new RegExp(match[1] ?? '', flags).test(args[0]);
    } catch {
      return UNKNOWN;
    }
  }

  const receiver = evaluate(receiverNode, env);
  if (receiver === UNKNOWN || !args) return UNKNOWN;
  if (typeof receiver === 'string') {
    const [a, b] = args;
    switch (method) {
      case 'trim':
        return receiver.trim();
      case 'toLowerCase':
        return receiver.toLowerCase();
      case 'toUpperCase':
        return receiver.toUpperCase();
      case 'includes':
        return typeof a === 'string' ? receiver.includes(a) : UNKNOWN;
      case 'startsWith':
        return typeof a === 'string' ? receiver.startsWith(a) : UNKNOWN;
      case 'endsWith':
        return typeof a === 'string' ? receiver.endsWith(a) : UNKNOWN;
      case 'indexOf':
        return typeof a === 'string' ? receiver.indexOf(a) : UNKNOWN;
      case 'split':
        return typeof a === 'string' ? receiver.split(a) : UNKNOWN;
      case 'slice':
        return typeof a === 'number' && (b === undefined || typeof b === 'number')
          ? receiver.slice(a, b)
          : UNKNOWN;
      default:
        return UNKNOWN;
    }
  }
  if (Array.isArray(receiver)) {
    const [a] = args;
    if (method === 'includes' && isPrimitive(a)) return receiver.includes(a);
    if (method === 'indexOf' && isPrimitive(a)) return receiver.indexOf(a);
    if (method === 'join' && typeof a === 'string') {
      return receiver.every(isPrimitive) ? receiver.join(a) : UNKNOWN;
    }
  }
  return UNKNOWN;
}

/** Evaluates an expression against known parameter values. */
export function evaluate(node: ts.Expression, env: Env): Result {
  const inner = unwrap(node);
  switch (inner.kind) {
    case ts.SyntaxKind.NumericLiteral:
      return Number((inner as ts.NumericLiteral).text.replace(/_/g, ''));
    case ts.SyntaxKind.StringLiteral:
    case ts.SyntaxKind.NoSubstitutionTemplateLiteral:
      return (inner as ts.StringLiteral).text;
    case ts.SyntaxKind.TrueKeyword:
      return true;
    case ts.SyntaxKind.FalseKeyword:
      return false;
    case ts.SyntaxKind.NullKeyword:
      return null;
    default:
      break;
  }
  if (ts.isIdentifier(inner)) {
    if (hasOwn(env, inner.text)) return env[inner.text];
    if (inner.text === 'undefined') return undefined;
    if (inner.text === 'NaN') return Number.NaN;
    if (inner.text === 'Infinity') return Number.POSITIVE_INFINITY;
    return UNKNOWN;
  }
  if (ts.isPrefixUnaryExpression(inner)) {
    if (inner.operator === ts.SyntaxKind.ExclamationToken) {
      const value = evaluateTruth(inner.operand, env);
      return value === UNKNOWN ? UNKNOWN : !value;
    }
    const operand = evaluate(inner.operand, env);
    if (typeof operand !== 'number') return UNKNOWN;
    if (inner.operator === ts.SyntaxKind.MinusToken) return -operand;
    if (inner.operator === ts.SyntaxKind.PlusToken) return operand;
    return UNKNOWN;
  }
  if (ts.isTypeOfExpression(inner)) {
    const value = evaluate(inner.expression, env);
    return value === UNKNOWN ? UNKNOWN : typeof value;
  }
  if (ts.isArrayLiteralExpression(inner)) {
    const items: Value[] = [];
    for (const element of inner.elements) {
      if (ts.isSpreadElement(element) || ts.isOmittedExpression(element)) return UNKNOWN;
      const value = evaluate(element, env);
      if (value === UNKNOWN) return UNKNOWN;
      items.push(value);
    }
    return items;
  }
  if (ts.isObjectLiteralExpression(inner)) {
    const object: { [key: string]: Value } = {};
    for (const property of inner.properties) {
      if (!ts.isPropertyAssignment(property)) return UNKNOWN;
      const key = property.name;
      if (!ts.isIdentifier(key) && !ts.isStringLiteral(key)) return UNKNOWN;
      const value = evaluate(property.initializer, env);
      if (value === UNKNOWN) return UNKNOWN;
      object[key.text] = value;
    }
    return object;
  }
  if (ts.isTemplateExpression(inner)) {
    let text = inner.head.text;
    for (const span of inner.templateSpans) {
      const value = evaluate(span.expression, env);
      if (value === UNKNOWN || !isPrimitive(value)) return UNKNOWN;
      text += String(value) + span.literal.text;
    }
    return text;
  }
  if (ts.isConditionalExpression(inner)) {
    const condition = evaluateTruth(inner.condition, env);
    if (condition === UNKNOWN) return UNKNOWN;
    return evaluate(condition ? inner.whenTrue : inner.whenFalse, env);
  }
  if (ts.isPropertyAccessExpression(inner)) {
    const target = evaluate(inner.expression, env);
    return propertyOf(target, inner.name.text, inner.questionDotToken !== undefined);
  }
  if (ts.isElementAccessExpression(inner)) {
    return elementOf(
      evaluate(inner.expression, env),
      evaluate(inner.argumentExpression, env),
      inner.questionDotToken !== undefined,
    );
  }
  if (ts.isCallExpression(inner)) return evaluateCall(inner, env);
  if (ts.isBinaryExpression(inner)) {
    const op = inner.operatorToken.kind;
    if (op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.BarBarToken) {
      const truth = evaluateTruth(inner, env);
      if (truth === UNKNOWN) return UNKNOWN;
      const left = evaluate(inner.left, env);
      if (left === UNKNOWN) return UNKNOWN;
      const leftTruthy = Boolean(left);
      const takesRight = op === ts.SyntaxKind.AmpersandAmpersandToken ? leftTruthy : !leftTruthy;
      return takesRight ? evaluate(inner.right, env) : left;
    }
    if (op === ts.SyntaxKind.QuestionQuestionToken) {
      const left = evaluate(inner.left, env);
      if (left === UNKNOWN) return UNKNOWN;
      return left === null || left === undefined ? evaluate(inner.right, env) : left;
    }
    const left = evaluate(inner.left, env);
    const right = evaluate(inner.right, env);
    switch (op) {
      case ts.SyntaxKind.EqualsEqualsEqualsToken:
        if (left === UNKNOWN || right === UNKNOWN) return UNKNOWN;
        return isPrimitive(left) && isPrimitive(right) ? left === right : UNKNOWN;
      case ts.SyntaxKind.ExclamationEqualsEqualsToken:
        if (left === UNKNOWN || right === UNKNOWN) return UNKNOWN;
        return isPrimitive(left) && isPrimitive(right) ? left !== right : UNKNOWN;
      case ts.SyntaxKind.EqualsEqualsToken:
        return looseEquals(left, right);
      case ts.SyntaxKind.ExclamationEqualsToken: {
        const equal = looseEquals(left, right);
        return equal === UNKNOWN ? UNKNOWN : !equal;
      }
      case ts.SyntaxKind.LessThanToken:
      case ts.SyntaxKind.LessThanEqualsToken:
      case ts.SyntaxKind.GreaterThanToken:
      case ts.SyntaxKind.GreaterThanEqualsToken:
        return compare(op, left, right);
      default:
        return arithmetic(op, left, right);
    }
  }
  return UNKNOWN;
}

/** Names of identifiers an expression reads (property names after `.` are excluded). */
export function identifiersIn(node: ts.Node): Set<string> {
  const names = new Set<string>();
  const visit = (current: ts.Node): void => {
    if (ts.isIdentifier(current)) {
      const parent = current.parent;
      const isPropertyName =
        (ts.isPropertyAccessExpression(parent) && parent.name === current) ||
        (ts.isPropertyAssignment(parent) && parent.name === current);
      if (!isPropertyName) names.add(current.text);
    }
    ts.forEachChild(current, visit);
  };
  visit(node);
  return names;
}

/** Literal numbers and strings appearing in an expression; useful as boundary candidates. */
export function literalsIn(node: ts.Node): { numbers: number[]; strings: string[] } {
  const numbers: number[] = [];
  const strings: string[] = [];
  const visit = (current: ts.Node): void => {
    if (ts.isNumericLiteral(current)) numbers.push(Number(current.text.replace(/_/g, '')));
    else if (ts.isStringLiteral(current) || ts.isNoSubstitutionTemplateLiteral(current))
      strings.push(current.text);
    ts.forEachChild(current, visit);
  };
  visit(node);
  return { numbers, strings };
}

export function valueKey(value: Result): string {
  if (value === UNKNOWN) return 'unknown';
  if (typeof value === 'number') return Object.is(value, -0) ? 'n:-0' : `n:${value}`;
  if (value === undefined) return 'undefined';
  return `${typeof value}:${JSON.stringify(value)}`;
}

const IDENTIFIER_KEY = /^[A-Za-z_$][\w$]*$/;

/** Renders a value as TypeScript/JavaScript source. */
export function renderValue(value: Value): string {
  if (value === undefined) return 'undefined';
  if (value === null) return 'null';
  if (typeof value === 'number') {
    if (Object.is(value, -0)) return '-0';
    if (Number.isNaN(value)) return 'Number.NaN';
    if (value === Number.POSITIVE_INFINITY) return 'Number.POSITIVE_INFINITY';
    if (value === Number.NEGATIVE_INFINITY) return 'Number.NEGATIVE_INFINITY';
    return String(value);
  }
  if (typeof value === 'boolean') return String(value);
  if (typeof value === 'string') {
    return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r')}'`;
  }
  if (Array.isArray(value)) return `[${value.map(renderValue).join(', ')}]`;
  const entries = Object.entries(value).map(
    ([key, item]) => `${IDENTIFIER_KEY.test(key) ? key : renderValue(key)}: ${renderValue(item)}`,
  );
  return entries.length === 0 ? '{}' : `{ ${entries.join(', ')} }`;
}

export interface ParamModel {
  name: string;
  kind: string;
  /** Value of the ordinary (sample) argument, or UNKNOWN if it could not be parsed. */
  base: Result;
  /** Candidate values to try, base first. */
  candidates: Result[];
  /** Keys ({@link valueKey}) of candidates that satisfy the declared parameter type. */
  fitting: Set<string>;
}

export interface Solution {
  /** Values by parameter index (UNKNOWN where no model exists). */
  values: Result[];
  /** Indices whose value differs from the ordinary sample. */
  changed: number[];
}

const MAX_COMBINATIONS = 4000;

/**
 * Searches the cartesian product of candidate values (for parameters mentioned in the conditions) for an
 * assignment satisfying `requirements`. Returns the first one found, preferring to keep sample values.
 */
export function search(
  params: readonly (ParamModel | undefined)[],
  involved: readonly number[],
  requirements: (env: Env) => boolean,
): Solution | undefined {
  const names = params.map((param) => param?.name);
  const baseEnv: Env = {};
  params.forEach((param) => {
    if (param) baseEnv[param.name] = param.base;
  });
  const lists = involved.map((index) => params[index]?.candidates ?? []);
  if (lists.some((list) => list.length === 0)) return undefined;

  let tried = 0;
  const chosen: Result[] = [];
  const walk = (depth: number): Solution | undefined => {
    if (depth === involved.length) {
      tried += 1;
      const env: Env = { ...baseEnv };
      involved.forEach((paramIndex, position) => {
        const name = names[paramIndex];
        if (name) env[name] = chosen[position];
      });
      if (!requirements(env)) return undefined;
      const values = params.map((param) => (param ? env[param.name] : UNKNOWN));
      const changed = involved.filter((paramIndex, position) => {
        const param = params[paramIndex];
        return param !== undefined && valueKey(chosen[position]) !== valueKey(param.base);
      });
      return { values, changed };
    }
    for (const candidate of lists[depth] ?? []) {
      if (tried >= MAX_COMBINATIONS) return undefined;
      chosen[depth] = candidate;
      const found = walk(depth + 1);
      if (found) return found;
    }
    return undefined;
  };
  return walk(0);
}
