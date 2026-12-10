import path from 'node:path';
import type {
  ClassInfo,
  DecoratorInfo,
  ExitPoint,
  ExportedSymbol,
  FunctionInfo,
  ImportInfo,
  MethodInfo,
  ModuleAnalysis,
  NullDeref,
  ParamInfo,
  PathCondition,
  ReturnKind,
  SideEffectKind,
  SourceLanguage,
  ThrowInfo,
  TypeDeclaration,
  TypeKind,
  TypeMember,
} from '@kuwasafe/core';
import ts from 'typescript';
import { identifiersIn } from './condition.js';
import { analyzeVueSource, extractVueScript } from './vue.js';

type FunctionLike =
  | ts.FunctionDeclaration
  | ts.FunctionExpression
  | ts.ArrowFunction
  | ts.MethodDeclaration
  | ts.ConstructorDeclaration
  | ts.GetAccessorDeclaration
  | ts.SetAccessorDeclaration;

const MAX_TEXT = 100;

const NETWORK_IDENTIFIERS = new Set([
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'axios',
  'got',
  'ky',
  'superagent',
  'undici',
]);
const NETWORK_CALLS =
  /^(?:https?|net|tls|dgram)\.(?:request|get|connect|createConnection|createSocket)$/;
const FILESYSTEM_CALLS =
  /^(?:(?:fs|fsp|fsPromises|promises)\.\w+|(?:read|write|append|copy)File(?:Sync)?|unlink(?:Sync)?|mkdir(?:Sync)?|rm(?:dir)?(?:Sync)?|rename(?:Sync)?|readdir(?:Sync)?|createWriteStream|createReadStream)$/;
const PROCESS_CALLS =
  /^(?:process\.(?:exit|kill|abort)|(?:child_process|cp)\.\w+|exec(?:Sync|File|FileSync)?|spawn(?:Sync)?|fork)$/;

/** Collapses whitespace without truncating (conditions must stay parseable). */
function flat(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function clip(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > MAX_TEXT ? `${flat.slice(0, MAX_TEXT - 1)}…` : flat;
}

export function languageOf(filePath: string): SourceLanguage {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.vue') return 'vue';
  if (ext === '.tsx') return 'tsx';
  if (ext === '.jsx') return 'jsx';
  if (ext === '.ts' || ext === '.mts' || ext === '.cts') return 'ts';
  return 'js';
}

function scriptKindFor(language: SourceLanguage, vueLang?: string): ts.ScriptKind {
  if (language === 'vue') {
    return vueLang === 'tsx'
      ? ts.ScriptKind.TSX
      : vueLang === 'ts'
        ? ts.ScriptKind.TS
        : ts.ScriptKind.JS;
  }
  return {
    ts: ts.ScriptKind.TS,
    tsx: ts.ScriptKind.TSX,
    js: ts.ScriptKind.JS,
    jsx: ts.ScriptKind.JSX,
  }[language];
}

export function classifyTypeNode(node: ts.TypeNode | undefined): TypeKind {
  if (!node) return 'unknown';
  switch (node.kind) {
    case ts.SyntaxKind.StringKeyword:
      return 'string';
    case ts.SyntaxKind.NumberKeyword:
      return 'number';
    case ts.SyntaxKind.BooleanKeyword:
      return 'boolean';
    case ts.SyntaxKind.BigIntKeyword:
      return 'bigint';
    case ts.SyntaxKind.UndefinedKeyword:
      return 'undefined';
    case ts.SyntaxKind.VoidKeyword:
      return 'void';
    case ts.SyntaxKind.AnyKeyword:
      return 'any';
    case ts.SyntaxKind.UnknownKeyword:
      return 'unknown';
    case ts.SyntaxKind.NeverKeyword:
      return 'never';
    case ts.SyntaxKind.ObjectKeyword:
    case ts.SyntaxKind.TypeLiteral:
    case ts.SyntaxKind.MappedType:
      return 'object';
    case ts.SyntaxKind.ArrayType:
      return 'array';
    case ts.SyntaxKind.TupleType:
      return 'tuple';
    case ts.SyntaxKind.FunctionType:
    case ts.SyntaxKind.ConstructorType:
      return 'function';
    case ts.SyntaxKind.UnionType:
      return 'union';
    case ts.SyntaxKind.LiteralType: {
      const literal = (node as ts.LiteralTypeNode).literal;
      return literal.kind === ts.SyntaxKind.NullKeyword ? 'null' : 'literal';
    }
    case ts.SyntaxKind.ParenthesizedType:
      return classifyTypeNode((node as ts.ParenthesizedTypeNode).type);
    case ts.SyntaxKind.TypeReference: {
      const name = (node as ts.TypeReferenceNode).typeName.getText();
      if (name === 'Array' || name === 'ReadonlyArray') return 'array';
      if (name === 'Promise') return 'promise';
      if (name === 'Date') return 'date';
      if (name === 'Map' || name === 'WeakMap') return 'map';
      if (name === 'Set' || name === 'WeakSet') return 'set';
      if (name === 'Function') return 'function';
      if (/^(Record|Partial|Required|Readonly|Pick|Omit|Object)$/.test(name)) return 'object';
      return 'reference';
    }
    default:
      return 'unknown';
  }
}

function decoratorsOf(node: ts.Node): DecoratorInfo[] {
  if (!ts.canHaveDecorators(node)) return [];
  return (ts.getDecorators(node) ?? []).map((decorator) => {
    const expression = decorator.expression;
    if (ts.isCallExpression(expression)) {
      return {
        name: expression.expression.getText(),
        args: expression.arguments.map((arg) => clip(arg.getText())),
      };
    }
    return { name: expression.getText(), args: [] };
  });
}

function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  return (
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node) ?? []).some((modifier) => modifier.kind === kind)
  );
}

function paramInfo(param: ts.ParameterDeclaration, index: number, sf: ts.SourceFile): ParamInfo {
  let name = `arg${index}`;
  let destructured: string[] | undefined;
  if (ts.isIdentifier(param.name)) {
    name = param.name.text;
  } else if (ts.isObjectBindingPattern(param.name)) {
    destructured = param.name.elements.map((el) => (el.propertyName ?? el.name).getText(sf));
  }
  const info: ParamInfo = {
    name,
    typeKind: classifyTypeNode(param.type),
    optional: Boolean(param.questionToken) || param.initializer !== undefined,
    rest: Boolean(param.dotDotDotToken),
    decorators: decoratorsOf(param),
  };
  if (param.type) info.type = param.type.getText(sf);
  if (param.initializer) info.defaultText = clip(param.initializer.getText(sf));
  if (destructured) info.destructured = destructured;
  if (ts.isParameterPropertyDeclaration(param, param.parent)) info.parameterProperty = true;
  return info;
}

/** Follows `a.b.c`, `a.b()`, `a[0]`, `await a.b` back to the root identifier and the property path. */
function rootAndPath(expression: ts.Expression): { root: string; path: string[] } | undefined {
  const names: string[] = [];
  let current: ts.Expression = expression;
  for (;;) {
    if (ts.isPropertyAccessExpression(current)) {
      names.unshift(current.name.text);
      current = current.expression;
    } else if (ts.isElementAccessExpression(current)) {
      const arg = current.argumentExpression;
      names.unshift(ts.isStringLiteralLike(arg) ? arg.text : '[]');
      current = current.expression;
    } else if (ts.isCallExpression(current)) {
      current = current.expression;
    } else if (
      ts.isParenthesizedExpression(current) ||
      ts.isNonNullExpression(current) ||
      ts.isAwaitExpression(current)
    ) {
      current = current.expression;
    } else if (ts.isAsExpression(current)) {
      current = current.expression;
    } else {
      break;
    }
  }
  if (ts.isIdentifier(current)) return { root: current.text, path: names };
  if (current.kind === ts.SyntaxKind.ThisKeyword) return { root: 'this', path: names };
  return undefined;
}

function isFunctionBoundary(node: ts.Node): boolean {
  return (
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isConstructorDeclaration(node) ||
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node)
  );
}

function kindOfExpression(expression: ts.Expression): ReturnKind {
  let node: ts.Expression = expression;
  while (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isSatisfiesExpression(node)
  ) {
    node = node.expression;
  }
  if (
    ts.isNumericLiteral(node) ||
    (ts.isPrefixUnaryExpression(node) && ts.isNumericLiteral(node.operand))
  )
    return 'number';
  if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) return 'string';
  if (node.kind === ts.SyntaxKind.TrueKeyword || node.kind === ts.SyntaxKind.FalseKeyword)
    return 'boolean';
  if (node.kind === ts.SyntaxKind.NullKeyword) return 'null';
  if (ts.isIdentifier(node) && node.text === 'undefined') return 'undefined';
  if (ts.isArrayLiteralExpression(node)) return 'array';
  if (ts.isObjectLiteralExpression(node)) return 'object';
  if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node))
    return 'jsx';
  if (ts.isConditionalExpression(node)) {
    const a = kindOfExpression(node.whenTrue);
    const b = kindOfExpression(node.whenFalse);
    return a === b ? a : a === 'null' ? b : b === 'null' ? a : 'mixed';
  }
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
  ) {
    const right = kindOfExpression(node.right);
    return right === 'jsx' ? 'jsx' : 'unknown';
  }
  if (ts.isNewExpression(node) && node.expression.getText() === 'Date') return 'date';
  return 'unknown';
}

function mergeKinds(kinds: ReturnKind[]): ReturnKind {
  if (kinds.length === 0) return 'none';
  const nonNull = kinds.filter((k) => k !== 'null' && k !== 'undefined');
  const unique = [...new Set(nonNull.length > 0 ? nonNull : kinds)];
  if (unique.length === 1) {
    // A function that sometimes returns null/undefined is not guaranteed to return that kind.
    const hasNullish = kinds.some((k) => k === 'null' || k === 'undefined');
    return hasNullish && nonNull.length > 0 && unique[0] !== 'jsx'
      ? 'mixed'
      : (unique[0] as ReturnKind);
  }
  return 'mixed';
}

function unwrapPromiseType(node: ts.TypeNode | undefined): ts.TypeNode | undefined {
  if (
    node &&
    ts.isTypeReferenceNode(node) &&
    node.typeName.getText() === 'Promise' &&
    node.typeArguments?.[0]
  ) {
    return node.typeArguments[0];
  }
  return node;
}

const NONDETERMINISTIC_CALLS =
  /^(?:Math\.random|Date\.now|Date|performance\.now|crypto\.\w+|process\.hrtime(?:\.bigint)?|uuid\w*|nanoid|randomUUID|randomBytes|randomInt)$/;

const MUTATING_METHODS = new Set([
  'push',
  'pop',
  'shift',
  'unshift',
  'splice',
  'sort',
  'reverse',
  'fill',
  'copyWithin',
  'set',
  'add',
  'delete',
  'clear',
  'assign',
]);

function isLoop(node: ts.Node): boolean {
  return (
    ts.isForStatement(node) ||
    ts.isForInStatement(node) ||
    ts.isForOfStatement(node) ||
    ts.isWhileStatement(node) ||
    ts.isDoStatement(node)
  );
}

/**
 * The `if` conditions leading to `statement` (outermost first), and whether reachability is uncertain
 * because the statement sits inside a loop, `switch` or `try`.
 */
function pathTo(
  statement: ts.Node,
  fn: ts.Node,
  sf: ts.SourceFile,
): { path: PathCondition[]; uncertain: boolean } {
  const path: PathCondition[] = [];
  let uncertain = false;
  for (
    let child: ts.Node = statement, parent: ts.Node | undefined = statement.parent;
    parent && parent !== fn;
    child = parent, parent = parent.parent
  ) {
    if (ts.isIfStatement(parent)) {
      if (parent.thenStatement === child)
        path.unshift({ expression: flat(parent.expression.getText(sf)), negate: false });
      else if (parent.elseStatement === child)
        path.unshift({ expression: flat(parent.expression.getText(sf)), negate: true });
    } else if (
      isLoop(parent) ||
      ts.isTryStatement(parent) ||
      ts.isSwitchStatement(parent) ||
      ts.isCaseClause(parent) ||
      ts.isDefaultClause(parent) ||
      ts.isCatchClause(parent) ||
      ts.isLabeledStatement(parent)
    ) {
      uncertain = true;
    }
  }
  return { path, uncertain };
}

/** True when `node` is evaluated on every call (not behind a branch, short-circuit, loop or `try`). */
function isUnconditional(node: ts.Node, fn: ts.Node): boolean {
  for (
    let child: ts.Node = node, parent: ts.Node | undefined = node.parent;
    parent && parent !== fn;
    child = parent, parent = parent.parent
  ) {
    if (ts.isIfStatement(parent) && parent.expression !== child) return false;
    if (ts.isConditionalExpression(parent) && parent.condition !== child) return false;
    if (
      ts.isBinaryExpression(parent) &&
      parent.right === child &&
      (parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
        parent.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
        parent.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)
    )
      return false;
    if (
      isLoop(parent) ||
      ts.isTryStatement(parent) ||
      ts.isSwitchStatement(parent) ||
      ts.isCaseClause(parent) ||
      ts.isDefaultClause(parent) ||
      ts.isCatchClause(parent) ||
      ts.isLabeledStatement(parent)
    )
      return false;
  }
  return true;
}

function extractFunction(
  node: FunctionLike,
  name: string,
  sf: ts.SourceFile,
  isArrow = false,
): FunctionInfo {
  const params = node.parameters.map((param, index) => paramInfo(param, index, sf));
  const paramNames = new Set<string>();
  for (const param of node.parameters) {
    if (ts.isIdentifier(param.name)) paramNames.add(param.name.text);
  }

  const throws: ThrowInfo[] = [];
  const exits: ExitPoint[] = [];
  let nondeterministic = false;
  // Per identifier parameter: every reference, and the unconditional plain dereferences among them.
  const references = new Map<string, { total: number; clean: number; firstLine?: number }>();
  const derefCandidates = new Set(
    node.parameters
      .filter(
        (p) =>
          ts.isIdentifier(p.name) &&
          !p.initializer &&
          !p.questionToken &&
          !p.dotDotDotToken &&
          !/\b(?:null|undefined|any|unknown)\b/.test(p.type?.getText(sf) ?? ''),
      )
      .map((p) => (p.name as ts.Identifier).text),
  );
  const sideEffects = new Set<SideEffectKind>();
  const calls = new Set<string>();
  const thisCalls: Array<{ target: string; method: string }> = [];
  const hooksCalled = new Set<string>();
  const propertyReads: Array<{ param: string; path: string[] }> = [];
  const parameterCalls = new Set<string>();
  const returnKinds: ReturnKind[] = [];
  let awaitsCount = 0;
  let usesJsx = false;

  const addRead = (expression: ts.Expression): void => {
    const rp = rootAndPath(expression);
    if (rp && paramNames.has(rp.root) && rp.path.length > 0)
      propertyReads.push({ param: rp.root, path: rp.path });
  };

  // Parameters whose value may change (or be shadowed) inside the body: static evaluation must not trust them.
  const unstable = new Set<string>();
  const markUnstable = (names: Iterable<string>): void => {
    for (const candidate of names) if (paramNames.has(candidate)) unstable.add(candidate);
  };

  const visit = (current: ts.Node, nested: boolean): void => {
    if (
      ts.isBinaryExpression(current) &&
      current.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      current.operatorToken.kind <= ts.SyntaxKind.LastAssignment
    )
      markUnstable(identifiersIn(current.left));
    if (
      (ts.isPrefixUnaryExpression(current) || ts.isPostfixUnaryExpression(current)) &&
      (current.operator === ts.SyntaxKind.PlusPlusToken ||
        current.operator === ts.SyntaxKind.MinusMinusToken)
    )
      markUnstable(identifiersIn(current.operand));
    if (ts.isDeleteExpression(current)) markUnstable(identifiersIn(current.expression));
    if (
      (ts.isVariableDeclaration(current) || ts.isParameter(current)) &&
      ts.isIdentifier(current.name)
    )
      markUnstable([current.name.text]);
    if (ts.isCallExpression(current) && ts.isPropertyAccessExpression(current.expression)) {
      if (MUTATING_METHODS.has(current.expression.name.text))
        markUnstable(identifiersIn(current.expression.expression));
    }
    if (
      ts.isJsxElement(current) ||
      ts.isJsxSelfClosingElement(current) ||
      ts.isJsxFragment(current)
    )
      usesJsx = true;
    if (!nested) {
      if (ts.isAwaitExpression(current)) awaitsCount += 1;
      if (ts.isReturnStatement(current) && current.expression)
        returnKinds.push(kindOfExpression(current.expression));
      else if (ts.isReturnStatement(current)) returnKinds.push('undefined');
      if (ts.isReturnStatement(current) || ts.isThrowStatement(current)) {
        const reach = pathTo(current, node, sf);
        exits.push({
          kind: ts.isThrowStatement(current) ? 'throw' : 'return',
          expression: current.expression ? flat(current.expression.getText(sf)) : '',
          path: reach.path,
          line: sf.getLineAndCharacterOfPosition(current.getStart(sf)).line + 1,
          uncertain: reach.uncertain,
        });
      }
      if (ts.isIdentifier(current) && derefCandidates.has(current.text)) {
        const parent = current.parent;
        const isNameOfAccess =
          (ts.isPropertyAccessExpression(parent) && parent.name === current) ||
          (ts.isPropertyAssignment(parent) && parent.name === current);
        if (!isNameOfAccess) {
          const entry = references.get(current.text) ?? { total: 0, clean: 0 };
          entry.total += 1;
          const plainAccess =
            (ts.isPropertyAccessExpression(parent) &&
              parent.expression === current &&
              !parent.questionDotToken) ||
            (ts.isElementAccessExpression(parent) &&
              parent.expression === current &&
              !parent.questionDotToken);
          if (plainAccess) {
            entry.clean += 1;
            if (entry.firstLine === undefined && isUnconditional(current, node))
              entry.firstLine = sf.getLineAndCharacterOfPosition(current.getStart(sf)).line + 1;
          }
          references.set(current.text, entry);
        }
      }
      if (ts.isNewExpression(current) && current.expression.getText(sf) === 'Date') {
        if (!current.arguments || current.arguments.length === 0) nondeterministic = true;
      }
      if (ts.isThrowStatement(current)) {
        const info: ThrowInfo = {
          expression: clip(current.expression.getText(sf)),
          line: sf.getLineAndCharacterOfPosition(current.getStart(sf)).line + 1,
        };
        for (
          let parent: ts.Node | undefined = current.parent, child: ts.Node = current;
          parent && parent !== node;
          child = parent, parent = parent.parent
        ) {
          if (ts.isIfStatement(parent) && parent.thenStatement === child) {
            info.condition = clip(parent.expression.getText(sf));
            break;
          }
        }
        throws.push(info);
      }
    }
    if (nested && ts.isIdentifier(current) && derefCandidates.has(current.text)) {
      // References inside closures run lazily; they disqualify the parameter (conservative).
      const parent = current.parent;
      const isNameOfAccess =
        (ts.isPropertyAccessExpression(parent) && parent.name === current) ||
        (ts.isPropertyAssignment(parent) && parent.name === current);
      if (!isNameOfAccess) {
        const entry = references.get(current.text) ?? { total: 0, clean: 0 };
        entry.total += 1;
        references.set(current.text, entry);
      }
    }
    if (
      ts.isIdentifier(current) &&
      NETWORK_IDENTIFIERS.has(current.text) &&
      !(ts.isPropertyAccessExpression(current.parent) && current.parent.name === current) &&
      !(ts.isPropertyAssignment(current.parent) && current.parent.name === current)
    ) {
      sideEffects.add('network');
    }
    if (ts.isCallExpression(current)) {
      const callee = current.expression;
      const text = clip(callee.getText(sf));
      calls.add(text);
      if (NONDETERMINISTIC_CALLS.test(text)) nondeterministic = true;
      if (NETWORK_CALLS.test(text)) sideEffects.add('network');
      if (FILESYSTEM_CALLS.test(text)) sideEffects.add('filesystem');
      if (PROCESS_CALLS.test(text)) sideEffects.add('process');
      if (ts.isIdentifier(callee) && /^use[A-Z0-9]/.test(callee.text)) hooksCalled.add(callee.text);
      if (
        ts.isPropertyAccessExpression(callee) &&
        /^use[A-Z0-9]/.test(callee.name.text) &&
        ts.isIdentifier(callee.expression) &&
        callee.expression.text === 'React'
      ) {
        hooksCalled.add(callee.name.text);
      }
      const rp = rootAndPath(callee);
      if (rp?.root === 'this' && rp.path.length === 2) {
        thisCalls.push({ target: rp.path[0] as string, method: rp.path[1] as string });
      }
      if (rp && paramNames.has(rp.root) && rp.path.length > 0) {
        parameterCalls.add(`${rp.root}.${rp.path.join('.')}`);
      }
    }
    if (ts.isPropertyAccessExpression(current) || ts.isElementAccessExpression(current)) {
      // Only record the outermost expression of a chain to avoid duplicate prefixes.
      if (!(ts.isPropertyAccessExpression(current.parent) && current.parent.expression === current))
        addRead(current);
    }
    if (
      ts.isVariableDeclaration(current) &&
      ts.isObjectBindingPattern(current.name) &&
      current.initializer
    ) {
      const rp = rootAndPath(current.initializer);
      if (rp && paramNames.has(rp.root)) {
        for (const element of current.name.elements) {
          propertyReads.push({
            param: rp.root,
            path: [...rp.path, (element.propertyName ?? element.name).getText(sf)],
          });
        }
      }
    }
    ts.forEachChild(current, (child) =>
      visit(child, nested || (child !== node && isFunctionBoundary(child))),
    );
  };

  const body = node.body;
  let arrowBodyKind: ReturnKind | undefined;
  if (body) {
    if (!ts.isBlock(body)) {
      arrowBodyKind = kindOfExpression(body);
      returnKinds.push(arrowBodyKind);
      exits.push({
        kind: 'return',
        expression: flat(body.getText(sf)),
        path: [],
        line: sf.getLineAndCharacterOfPosition(body.getStart(sf)).line + 1,
        uncertain: false,
      });
    }
    visit(body, false);
  }
  for (const param of node.parameters) {
    if (param.initializer) visit(param.initializer, true);
  }

  const nullDerefs: NullDeref[] = [];
  for (const [param, entry] of references) {
    if (entry.total === entry.clean && entry.firstLine !== undefined)
      nullDerefs.push({ param, line: entry.firstLine });
  }

  const declaredReturn = node.type;
  const isAsync = hasModifier(node, ts.SyntaxKind.AsyncKeyword);
  let returnKind: ReturnKind;
  const effectiveType = isAsync ? unwrapPromiseType(declaredReturn) : declaredReturn;
  if (effectiveType) {
    const declared = classifyTypeNode(effectiveType);
    returnKind =
      declared === 'reference' &&
      /(^|\.)(JSX\.Element|ReactNode|ReactElement)$/.test(effectiveType.getText(sf))
        ? 'jsx'
        : declared;
  } else {
    returnKind = mergeKinds(returnKinds);
  }

  const info: FunctionInfo = {
    name,
    isAsync,
    isGenerator: Boolean((node as ts.FunctionDeclaration).asteriskToken),
    isArrow: isArrow || ts.isArrowFunction(node),
    params,
    returnKind,
    throws,
    exits,
    unstableParams: [...unstable],
    nullDerefs,
    nondeterministic,
    awaitsCount,
    sideEffects: [...sideEffects],
    usesJsx,
    calls: [...calls],
    thisCalls,
    hooksCalled: [...hooksCalled],
    propertyReads,
    parameterCalls: [...parameterCalls],
    line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
  };
  if (declaredReturn) info.returnType = declaredReturn.getText(sf);
  const doc = docCommentOf(node);
  if (doc) info.docComment = doc;
  return info;
}

function docCommentOf(node: ts.Node): string | undefined {
  const docs = ts.getJSDocCommentsAndTags(node).filter(ts.isJSDoc);
  const comment = docs[0]?.comment;
  const text = typeof comment === 'string' ? comment : comment?.map((part) => part.text).join('');
  return text ? clip(text.split('\n')[0] ?? text) : undefined;
}

function extractClass(
  node: ts.ClassDeclaration | ts.ClassExpression,
  name: string,
  sf: ts.SourceFile,
): ClassInfo {
  const info: ClassInfo = {
    name,
    implementsNames: [],
    decorators: decoratorsOf(node),
    constructorParams: [],
    methods: [],
    properties: [],
    isAbstract: hasModifier(node, ts.SyntaxKind.AbstractKeyword),
    line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
  };
  for (const clause of node.heritageClauses ?? []) {
    const names = clause.types.map((type) => type.expression.getText(sf));
    if (clause.token === ts.SyntaxKind.ExtendsKeyword) {
      const first = names[0];
      if (first !== undefined) info.extendsName = first;
    } else info.implementsNames.push(...names);
  }
  const doc = docCommentOf(node);
  if (doc) info.docComment = doc;

  for (const member of node.members) {
    if (ts.isConstructorDeclaration(member)) {
      info.constructorParams = member.parameters.map((param, index) => paramInfo(param, index, sf));
    } else if (
      ts.isMethodDeclaration(member) ||
      ts.isGetAccessorDeclaration(member) ||
      ts.isSetAccessorDeclaration(member)
    ) {
      if (!member.body) continue; // overload signature or abstract
      const methodName = member.name.getText(sf);
      const fn = extractFunction(member, methodName, sf);
      const visibility = hasModifier(member, ts.SyntaxKind.PrivateKeyword)
        ? 'private'
        : hasModifier(member, ts.SyntaxKind.ProtectedKeyword)
          ? 'protected'
          : 'public';
      const method: MethodInfo = {
        ...fn,
        isStatic: hasModifier(member, ts.SyntaxKind.StaticKeyword),
        visibility,
        decorators: decoratorsOf(member),
        kind: ts.isGetAccessorDeclaration(member)
          ? 'getter'
          : ts.isSetAccessorDeclaration(member)
            ? 'setter'
            : 'method',
      };
      info.methods.push(method);
    } else if (ts.isPropertyDeclaration(member)) {
      const property: ClassInfo['properties'][number] = {
        name: member.name.getText(sf),
        decorators: decoratorsOf(member),
      };
      if (member.type) property.type = member.type.getText(sf);
      info.properties.push(property);
      // Arrow-function properties behave like methods.
      if (
        member.initializer &&
        (ts.isArrowFunction(member.initializer) || ts.isFunctionExpression(member.initializer))
      ) {
        const fn = extractFunction(member.initializer, property.name, sf, true);
        info.methods.push({
          ...fn,
          isStatic: hasModifier(member, ts.SyntaxKind.StaticKeyword),
          visibility: hasModifier(member, ts.SyntaxKind.PrivateKeyword)
            ? 'private'
            : hasModifier(member, ts.SyntaxKind.ProtectedKeyword)
              ? 'protected'
              : 'public',
          decorators: decoratorsOf(member),
          kind: 'method',
        });
      }
    }
  }
  return info;
}

function extractTypeDeclaration(
  node: ts.InterfaceDeclaration | ts.TypeAliasDeclaration,
  sf: ts.SourceFile,
): TypeDeclaration | undefined {
  let members: readonly ts.TypeElement[] | undefined;
  let complete = true;
  if (ts.isInterfaceDeclaration(node)) {
    members = node.members;
    if (node.heritageClauses?.length) complete = false;
  } else if (ts.isTypeLiteralNode(node.type)) {
    members = node.type.members;
  }
  if (node.typeParameters?.length) complete = false;
  if (!members) {
    if (ts.isTypeAliasDeclaration(node) && !node.typeParameters?.length) {
      return {
        name: node.name.text,
        members: [],
        complete: false,
        aliasText: node.type.getText(sf),
      };
    }
    return undefined;
  }
  const result: TypeMember[] = [];
  for (const member of members) {
    if (
      ts.isPropertySignature(member) &&
      member.type &&
      (ts.isIdentifier(member.name) || ts.isStringLiteral(member.name))
    ) {
      result.push({
        name: member.name.text,
        type: member.type.getText(sf),
        optional: Boolean(member.questionToken),
        typeKind: classifyTypeNode(member.type),
      });
    } else {
      complete = false;
    }
  }
  return { name: node.name.text, members: result, complete };
}

function importInfo(node: ts.ImportDeclaration): ImportInfo | undefined {
  if (!ts.isStringLiteral(node.moduleSpecifier)) return undefined;
  const info: ImportInfo = { from: node.moduleSpecifier.text, named: [], typeOnly: false };
  const clause = node.importClause;
  if (clause) {
    info.typeOnly = clause.isTypeOnly;
    if (clause.name) info.defaultName = clause.name.text;
    const bindings = clause.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) info.namespaceName = bindings.name.text;
    else if (bindings) {
      for (const element of bindings.elements) {
        const entry: { name: string; alias?: string } = {
          name: (element.propertyName ?? element.name).text,
        };
        if (element.propertyName) entry.alias = element.name.text;
        info.named.push(entry);
      }
    }
  }
  return info;
}

interface Declarations {
  functions: Map<string, { node: FunctionLike; arrow: boolean }>;
  classes: Map<string, ts.ClassDeclaration | ts.ClassExpression>;
  variables: Map<string, { node: ts.VariableDeclaration; line: number }>;
}

function unwrapFunctionInitializer(
  expression: ts.Expression,
): { node: FunctionLike; arrow: boolean } | undefined {
  let current: ts.Expression = expression;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current)
  )
    current = current.expression;
  if (ts.isArrowFunction(current)) return { node: current, arrow: true };
  if (ts.isFunctionExpression(current)) return { node: current, arrow: false };
  // memo(() => ...), forwardRef(function X() {}), asyncHandler(async (req, res) => {})
  if (ts.isCallExpression(current)) {
    for (const arg of current.arguments) {
      const inner = unwrapFunctionInitializer(arg);
      if (inner) return inner;
    }
  }
  return undefined;
}

/** Analyses source text. Exposed separately from file reading to keep it pure and testable. */
export function analyzeSource(filePath: string, relPath: string, source: string): ModuleAnalysis {
  const language = languageOf(filePath);
  let scriptSource = source;
  let vueLang: string | undefined;
  if (language === 'vue') {
    const script = extractVueScript(source);
    scriptSource = script.content;
    vueLang = script.lang;
  }
  const sf = ts.createSourceFile(
    filePath.replace(/\.vue$/, vueLang === 'ts' ? '.ts' : '.js'),
    scriptSource,
    ts.ScriptTarget.Latest,
    true,
    scriptKindFor(language, vueLang),
  );

  const analysis: ModuleAnalysis = {
    filePath,
    relPath,
    language,
    directives: [],
    imports: [],
    exports: [],
    types: [],
    source,
    diagnostics: [],
  };

  const parseDiagnostics =
    (sf as unknown as { parseDiagnostics?: ts.Diagnostic[] }).parseDiagnostics ?? [];
  for (const diagnostic of parseDiagnostics.slice(0, 3)) {
    const { line } = sf.getLineAndCharacterOfPosition(diagnostic.start ?? 0);
    analysis.diagnostics.push(
      `line ${line + 1}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')}`,
    );
  }

  const declarations: Declarations = {
    functions: new Map(),
    classes: new Map(),
    variables: new Map(),
  };
  const exported: Array<{ local: string; exportName: string; isDefault: boolean }> = [];

  const line = (node: ts.Node): number =>
    sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;

  for (const statement of sf.statements) {
    if (
      ts.isExpressionStatement(statement) &&
      ts.isStringLiteral(statement.expression) &&
      analysis.exports.length === 0 &&
      analysis.imports.length === 0
    ) {
      analysis.directives.push(statement.expression.text);
      continue;
    }
    if (ts.isImportDeclaration(statement)) {
      const info = importInfo(statement);
      if (info) analysis.imports.push(info);
      continue;
    }
    if (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) {
      const declaration = extractTypeDeclaration(statement, sf);
      if (declaration) analysis.types.push(declaration);
      continue;
    }

    const isExported = hasModifier(statement, ts.SyntaxKind.ExportKeyword);
    const isDefault = hasModifier(statement, ts.SyntaxKind.DefaultKeyword);

    if (ts.isFunctionDeclaration(statement) && statement.body) {
      const name = statement.name?.text ?? path.basename(filePath).replace(/\..*$/, '');
      declarations.functions.set(name, { node: statement, arrow: false });
      if (isExported)
        exported.push({ local: name, exportName: isDefault ? 'default' : name, isDefault });
    } else if (ts.isClassDeclaration(statement)) {
      const name = statement.name?.text ?? path.basename(filePath).replace(/\..*$/, '');
      declarations.classes.set(name, statement);
      if (isExported)
        exported.push({ local: name, exportName: isDefault ? 'default' : name, isDefault });
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name)) continue;
        const name = declaration.name.text;
        const fn = declaration.initializer
          ? unwrapFunctionInitializer(declaration.initializer)
          : undefined;
        if (fn) declarations.functions.set(name, fn);
        else if (declaration.initializer && ts.isClassExpression(declaration.initializer))
          declarations.classes.set(name, declaration.initializer);
        else declarations.variables.set(name, { node: declaration, line: line(declaration) });
        if (isExported) exported.push({ local: name, exportName: name, isDefault: false });
      }
    } else if (ts.isExportAssignment(statement) && !statement.isExportEquals) {
      const expression = statement.expression;
      if (ts.isIdentifier(expression)) {
        exported.push({ local: expression.text, exportName: 'default', isDefault: true });
      } else {
        const fn = unwrapFunctionInitializer(expression);
        const synthetic = path.basename(filePath).replace(/\..*$/, '');
        if (fn) {
          declarations.functions.set(synthetic, fn);
          exported.push({ local: synthetic, exportName: 'default', isDefault: true });
        } else if (ts.isClassExpression(expression)) {
          declarations.classes.set(synthetic, expression);
          exported.push({ local: synthetic, exportName: 'default', isDefault: true });
        } else {
          analysis.exports.push({
            kind: 'variable',
            exportName: 'default',
            isDefault: true,
            name: synthetic,
            valueText: clip(expression.getText(sf)),
            line: line(statement),
          });
        }
      }
    } else if (
      ts.isExportDeclaration(statement) &&
      !statement.moduleSpecifier &&
      statement.exportClause &&
      ts.isNamedExports(statement.exportClause)
    ) {
      for (const element of statement.exportClause.elements) {
        const local = (element.propertyName ?? element.name).text;
        const exportName = element.name.text;
        exported.push({ local, exportName, isDefault: exportName === 'default' });
      }
    } else if (
      ts.isExpressionStatement(statement) &&
      ts.isBinaryExpression(statement.expression) &&
      statement.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken
    ) {
      collectCommonJsExport(statement.expression, sf, declarations, exported, analysis, filePath);
    }
  }

  const seen = new Set<string>();
  for (const entry of exported) {
    const key = `${entry.exportName}:${entry.local}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const fn = declarations.functions.get(entry.local);
    const cls = declarations.classes.get(entry.local);
    const variable = declarations.variables.get(entry.local);
    if (fn) {
      analysis.exports.push({
        kind: 'function',
        exportName: entry.exportName,
        isDefault: entry.isDefault,
        info: extractFunction(fn.node, entry.local, sf, fn.arrow),
      });
    } else if (cls) {
      analysis.exports.push({
        kind: 'class',
        exportName: entry.exportName,
        isDefault: entry.isDefault,
        info: extractClass(cls, entry.local, sf),
      });
    } else if (variable) {
      const symbol: Extract<ExportedSymbol, { kind: 'variable' }> = {
        kind: 'variable',
        exportName: entry.exportName,
        isDefault: entry.isDefault,
        name: entry.local,
        line: variable.line,
      };
      if (variable.node.initializer) symbol.valueText = clip(variable.node.initializer.getText(sf));
      if (variable.node.type) symbol.type = variable.node.type.getText(sf);
      analysis.exports.push(symbol);
    }
  }

  if (language === 'vue')
    analysis.vue = analyzeVueSource(source, path.basename(filePath), sf, analysis.types);
  return analysis;
}

function collectCommonJsExport(
  assignment: ts.BinaryExpression,
  sf: ts.SourceFile,
  declarations: Declarations,
  exported: Array<{ local: string; exportName: string; isDefault: boolean }>,
  analysis: ModuleAnalysis,
  filePath: string,
): void {
  const left = assignment.left.getText(sf);
  const right = assignment.right;
  const synthetic = path.basename(filePath).replace(/\..*$/, '');

  const register = (exportName: string, isDefault: boolean, value: ts.Expression): void => {
    if (ts.isIdentifier(value)) {
      exported.push({ local: value.text, exportName, isDefault });
      return;
    }
    const fn = unwrapFunctionInitializer(value);
    const local = isDefault ? synthetic : exportName;
    if (fn) {
      declarations.functions.set(local, fn);
      exported.push({ local, exportName, isDefault });
    } else if (ts.isClassExpression(value)) {
      declarations.classes.set(local, value);
      exported.push({ local, exportName, isDefault });
    } else {
      analysis.exports.push({
        kind: 'variable',
        exportName,
        isDefault,
        name: local,
        valueText: clip(value.getText(sf)),
        line: sf.getLineAndCharacterOfPosition(value.getStart(sf)).line + 1,
      });
    }
  };

  if (left === 'module.exports') {
    if (ts.isObjectLiteralExpression(right)) {
      for (const property of right.properties) {
        if (ts.isShorthandPropertyAssignment(property))
          exported.push({
            local: property.name.text,
            exportName: property.name.text,
            isDefault: false,
          });
        else if (ts.isPropertyAssignment(property) && ts.isIdentifier(property.name))
          register(property.name.text, false, property.initializer);
        else if (
          ts.isMethodDeclaration(property) &&
          ts.isIdentifier(property.name) &&
          property.body
        ) {
          declarations.functions.set(property.name.text, { node: property, arrow: false });
          exported.push({
            local: property.name.text,
            exportName: property.name.text,
            isDefault: false,
          });
        }
      }
    } else {
      register('default', true, right);
    }
    return;
  }
  const match = /^(?:module\.)?exports\.([A-Za-z_$][\w$]*)$/.exec(left);
  if (match?.[1]) register(match[1], false, right);
}

export interface AnalyzeFileOptions {
  rootDir: string;
  readFile: (absolutePath: string) => Promise<string>;
}

/** Reads and analyses one source file. */
export async function analyzeFile(
  filePath: string,
  options: AnalyzeFileOptions,
): Promise<ModuleAnalysis> {
  const source = await options.readFile(filePath);
  const relPath = path.relative(options.rootDir, filePath).split(path.sep).join('/');
  return analyzeSource(filePath, relPath, source);
}
