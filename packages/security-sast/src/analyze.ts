import ts from 'typescript';
import {
  createFinding,
  lineSnippet,
  type Confidence,
  type Finding,
  type FindingKind,
  type TraceStep,
} from '@kuwasafe/security-core';
import { sastRule } from './rules.js';

const REQ_ACCESS = /^(?:req|request)\.(?:params|query|body|headers|cookies|param|get)\b/;
const SEARCH_PARAMS = /searchParams\.(?:get|getAll)\b/;

function loc(source: ts.SourceFile, node: ts.Node): { line: number; column: number } {
  const { line, character } = source.getLineAndCharacterOfPosition(node.getStart(source));
  return { line: line + 1, column: character + 1 };
}

function textOf(source: ts.SourceFile, node: ts.Node): string {
  return node.getText(source);
}

function isReqNode(source: ts.SourceFile, node: ts.Node): boolean {
  const text = textOf(source, node);
  return REQ_ACCESS.test(text) || SEARCH_PARAMS.test(text);
}

function bindingNames(name: ts.BindingName, into: string[]): void {
  if (ts.isIdentifier(name)) {
    into.push(name.text);
    return;
  }
  for (const element of name.elements) {
    if (ts.isOmittedExpression(element)) continue;
    bindingNames(element.name, into);
  }
}

/** Intra-file taint: identifiers assigned from request sources or function parameters named req/request. */
export function collectTaint(
  source: ts.SourceFile,
  seeds: Iterable<string> = [],
): {
  tainted: Set<string>;
  traces: Map<string, TraceStep[]>;
} {
  const tainted = new Set<string>(['req', 'request', ...seeds]);
  const traces = new Map<string, TraceStep[]>();
  const file = source.fileName.replace(/\\/g, '/');

  const mark = (name: string, node: ts.Node, note: string): void => {
    tainted.add(name);
    const { line, column } = loc(source, node);
    traces.set(name, [{ file, line, column, note }]);
  };

  const visit = (node: ts.Node): void => {
    if (ts.isFunctionLike(node)) {
      for (const parameter of node.parameters) {
        if (ts.isIdentifier(parameter.name) && /^(?:req|request)$/i.test(parameter.name.text)) {
          mark(
            parameter.name.text,
            parameter,
            `${parameter.name.text} is a request handler parameter`,
          );
        }
      }
    }
    if (ts.isVariableDeclaration(node) && node.initializer) {
      const names: string[] = [];
      bindingNames(node.name, names);
      if (isReqNode(source, node.initializer) || isTaintedExpr(source, node.initializer, tainted)) {
        for (const name of names) {
          if (!tainted.has(name)) mark(name, node, `${name} is assigned from request input`);
        }
      }
    }
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isIdentifier(node.left) &&
      isTaintedExpr(source, node.right, tainted)
    ) {
      if (!tainted.has(node.left.text)) {
        mark(node.left.text, node, `${node.left.text} is assigned from a tainted value`);
      }
    }
    ts.forEachChild(node, visit);
  };
  let previous = -1;
  let guard = 0;
  while (tainted.size !== previous && guard < 24) {
    previous = tainted.size;
    visit(source);
    guard += 1;
  }
  return { tainted, traces };
}

export function isTaintedExpr(source: ts.SourceFile, node: ts.Node, tainted: Set<string>): boolean {
  if (isReqNode(source, node)) return true;
  if (ts.isIdentifier(node)) return tainted.has(node.text);
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
    return isTaintedExpr(source, node.expression, tainted);
  }
  if (ts.isTemplateExpression(node)) {
    return node.templateSpans.some((span) => isTaintedExpr(source, span.expression, tainted));
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    return isTaintedExpr(source, node.left, tainted) || isTaintedExpr(source, node.right, tainted);
  }
  if (ts.isCallExpression(node)) {
    return (
      isTaintedExpr(source, node.expression, tainted) ||
      node.arguments.some((arg) => isTaintedExpr(source, arg, tainted))
    );
  }
  if (ts.isAwaitExpression(node)) return isTaintedExpr(source, node.expression, tainted);
  if (ts.isConditionalExpression(node)) {
    return (
      isTaintedExpr(source, node.whenTrue, tainted) ||
      isTaintedExpr(source, node.whenFalse, tainted)
    );
  }
  if (ts.isArrayLiteralExpression(node)) {
    return node.elements.some((element) => isTaintedExpr(source, element, tainted));
  }
  if (ts.isObjectLiteralExpression(node)) {
    return node.properties.some((prop) => {
      if (ts.isSpreadAssignment(prop)) return isTaintedExpr(source, prop.expression, tainted);
      if (ts.isPropertyAssignment(prop)) return isTaintedExpr(source, prop.initializer, tainted);
      if (ts.isShorthandPropertyAssignment(prop)) return tainted.has(prop.name.text);
      return false;
    });
  }
  if (ts.isSpreadElement(node)) return isTaintedExpr(source, node.expression, tainted);
  if (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isTypeAssertionExpression(node)
  ) {
    return isTaintedExpr(source, node.expression, tainted);
  }
  return false;
}

function callName(node: ts.CallExpression, source: ts.SourceFile): string {
  if (ts.isIdentifier(node.expression)) return node.expression.text;
  if (ts.isPropertyAccessExpression(node.expression)) {
    return `${node.expression.expression.getText(source)}.${node.expression.name.text}`;
  }
  return node.expression.getText(source);
}

function isStringish(node: ts.Node): boolean {
  return ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node);
}

function isDynamicString(node: ts.Node): boolean {
  return (
    ts.isTemplateExpression(node) ||
    (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken)
  );
}

function objectHas(node: ts.Node, key: string): boolean {
  if (!ts.isObjectLiteralExpression(node)) return false;
  return node.properties.some(
    (prop) =>
      ts.isPropertyAssignment(prop) &&
      ((ts.isIdentifier(prop.name) && prop.name.text === key) ||
        (ts.isStringLiteral(prop.name) && prop.name.text === key)),
  );
}

function push(
  findings: Finding[],
  ruleId: string,
  file: string,
  source: ts.SourceFile,
  node: ts.Node,
  key: string,
  extras: {
    kind?: FindingKind;
    confidence?: Confidence;
    traces?: TraceStep[];
  } = {},
): void {
  const { line, column } = loc(source, node);
  findings.push(
    createFinding({
      rule: sastRule(ruleId),
      location: { file, line, column },
      evidence: {
        snippet: lineSnippet(source.getFullText(), line),
        ...(extras.traces && extras.traces.length > 0 ? { trace: extras.traces } : {}),
      },
      key,
      ...(extras.kind ? { kind: extras.kind } : {}),
      ...(extras.confidence ? { confidence: extras.confidence } : {}),
    }),
  );
}

function taintTrace(
  file: string,
  source: ts.SourceFile,
  node: ts.Node,
  traces: Map<string, TraceStep[]>,
  tainted: Set<string>,
): TraceStep[] {
  const steps: TraceStep[] = [];
  const { line, column } = loc(source, node);
  const collect = (current: ts.Node): void => {
    if (ts.isIdentifier(current) && traces.has(current.text)) {
      steps.push(...(traces.get(current.text) ?? []));
    }
    ts.forEachChild(current, collect);
  };
  collect(node);
  if (isTaintedExpr(source, node, tainted)) {
    steps.push({ file, line, column, note: 'tainted value reaches this sink' });
  }
  return steps;
}

export function analyzeTypeScript(
  file: string,
  text: string,
  extraTainted: Iterable<string> = [],
): Finding[] {
  const kind = file.endsWith('tsx') || file.endsWith('jsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const { tainted, traces } = collectTaint(source, extraTainted);
  const findings: Finding[] = [];
  const posix = file.replace(/\\/g, '/');

  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const name = callName(node, source);
      const args = node.arguments;

      if (
        /\b(?:exec|execSync|spawn|spawnSync|execFile|execFileSync)$/.test(name) ||
        name.endsWith('.exec') ||
        name.endsWith('.execSync')
      ) {
        const first = args[0];
        const shellOpt = args.find(
          (arg) =>
            ts.isObjectLiteralExpression(arg) &&
            arg.properties.some(
              (prop) =>
                ts.isPropertyAssignment(prop) &&
                ts.isIdentifier(prop.name) &&
                prop.name.text === 'shell' &&
                prop.initializer.kind === ts.SyntaxKind.TrueKeyword,
            ),
        );
        if ((first && !isStringish(first)) || shellOpt) {
          const taintedArg = Boolean(first && isTaintedExpr(source, first, tainted));
          push(
            findings,
            'sast.command-injection',
            posix,
            source,
            node,
            `${posix}:${name}:${loc(source, node).line}`,
            {
              kind: taintedArg ? 'potential' : 'suspicious',
              confidence: taintedArg ? 'high' : 'medium',
              traces: first ? taintTrace(posix, source, first, traces, tainted) : [],
            },
          );
        }
      }

      if (name === 'eval' || name.endsWith('.eval')) {
        const first = args[0];
        const taintedArg = Boolean(first && isTaintedExpr(source, first, tainted));
        push(
          findings,
          'sast.eval',
          posix,
          source,
          node,
          `${posix}:eval:${loc(source, node).line}`,
          {
            kind: taintedArg ? 'potential' : 'suspicious',
            confidence: taintedArg ? 'high' : 'medium',
            traces: first ? taintTrace(posix, source, first, traces, tainted) : [],
          },
        );
      }
      if (
        (name === 'setTimeout' || name === 'setInterval') &&
        args[0] &&
        (isStringish(args[0]) || ts.isTemplateExpression(args[0]))
      ) {
        push(
          findings,
          'sast.eval',
          posix,
          source,
          node,
          `${posix}:timer:${loc(source, node).line}`,
        );
      }
      if (/\b(?:runInNewContext|runInThisContext|runInContext)$/.test(name)) {
        push(findings, 'sast.eval', posix, source, node, `${posix}:vm:${loc(source, node).line}`);
      }

      if (
        /\.(?:query|execute|raw|queryRawUnsafe|\$queryRawUnsafe|\$executeRawUnsafe)$/.test(name) ||
        name === 'query' ||
        name === 'execute'
      ) {
        const first = args[0];
        if (first && isDynamicString(first)) {
          const taintedArg = isTaintedExpr(source, first, tainted);
          push(
            findings,
            'sast.sql-concat',
            posix,
            source,
            node,
            `${posix}:sql:${loc(source, node).line}`,
            {
              kind: 'potential',
              confidence: taintedArg ? 'high' : 'medium',
              traces: taintTrace(posix, source, first, traces, tainted),
            },
          );
        }
      }

      if (
        /\.(?:find|findOne|findMany|updateOne|updateMany|deleteOne|deleteMany|aggregate)$/.test(
          name,
        ) &&
        args[0] &&
        isTaintedExpr(source, args[0], tainted)
      ) {
        push(
          findings,
          'sast.nosql-injection',
          posix,
          source,
          node,
          `${posix}:nosql:${loc(source, node).line}`,
          {
            traces: taintTrace(posix, source, args[0], traces, tainted),
          },
        );
      }

      if (
        /\.(?:search|searchAsync)$/.test(name) &&
        args.some((arg) => isTaintedExpr(source, arg, tainted) || isDynamicString(arg))
      ) {
        const taintedArg = args.find((arg) => isTaintedExpr(source, arg, tainted));
        if (taintedArg || /ldap/i.test(text)) {
          push(
            findings,
            'sast.ldap-injection',
            posix,
            source,
            node,
            `${posix}:ldap:${loc(source, node).line}`,
          );
        }
      }

      if (
        /\.(?:compile|render|renderFile)$/.test(name) &&
        args[0] &&
        isTaintedExpr(source, args[0], tainted) &&
        /ejs|pug|handlebars|mustache|nunjucks|eta/i.test(text)
      ) {
        push(
          findings,
          'sast.template-injection',
          posix,
          source,
          node,
          `${posix}:tpl:${loc(source, node).line}`,
          {
            traces: taintTrace(posix, source, args[0], traces, tainted),
          },
        );
      }

      if (
        (/\.redirect$/.test(name) || name === 'redirect') &&
        args[0] &&
        isTaintedExpr(source, args[0], tainted)
      ) {
        push(
          findings,
          'sast.open-redirect',
          posix,
          source,
          node,
          `${posix}:redirect:${loc(source, node).line}`,
          {
            traces: taintTrace(posix, source, args[0], traces, tainted),
          },
        );
      }

      const httpClient =
        /^(?:fetch|axios|got)$/.test(name) ||
        /^(?:axios|got)\.(?:get|post|put|patch|delete|request|head)$/.test(name) ||
        /^(?:http|https)\.(?:get|request|post)$/.test(name);
      if (httpClient && args[0] && isTaintedExpr(source, args[0], tainted)) {
        push(
          findings,
          'sast.ssrf',
          posix,
          source,
          node,
          `${posix}:ssrf:${loc(source, node).line}`,
          {
            traces: taintTrace(posix, source, args[0], traces, tainted),
          },
        );
      }

      if (
        (/Object\.assign$/.test(name) ||
          /\.(?:merge|defaultsDeep)$/.test(name) ||
          name === 'merge') &&
        args.some((arg) => isTaintedExpr(source, arg, tainted))
      ) {
        push(
          findings,
          'sast.prototype-pollution',
          posix,
          source,
          node,
          `${posix}:pp:${loc(source, node).line}`,
        );
      }

      if (
        (/\.(?:readFile|readFileSync|writeFile|writeFileSync|createReadStream|createWriteStream|unlink|unlinkSync|open|openSync|sendFile)$/.test(
          name,
        ) ||
          name.endsWith('readFile') ||
          name.endsWith('readFileSync') ||
          name.endsWith('sendFile')) &&
        args[0] &&
        isTaintedExpr(source, args[0], tainted)
      ) {
        push(
          findings,
          'sast.path-traversal',
          posix,
          source,
          node,
          `${posix}:fs:${loc(source, node).line}`,
          {
            traces: taintTrace(posix, source, args[0], traces, tainted),
          },
        );
      }

      if (
        (name === 'createHash' || name.endsWith('.createHash')) &&
        args[0] &&
        ts.isStringLiteral(args[0])
      ) {
        if (args[0].text === 'md5' || args[0].text === 'sha1') {
          push(
            findings,
            'sast.weak-crypto',
            posix,
            source,
            node,
            `${posix}:hash:${loc(source, node).line}`,
          );
          if (/password|passwd|pwd/i.test(text)) {
            push(
              findings,
              'sast.password-compare',
              posix,
              source,
              node,
              `${posix}:pwdhash:${loc(source, node).line}`,
            );
          }
        }
      }

      if (
        (name === 'jwt.sign' ||
          name === 'jwt.verify' ||
          name.endsWith('.sign') ||
          name.endsWith('.verify')) &&
        /jwt/i.test(textOf(source, node.expression))
      ) {
        const secret = args[1];
        if (secret && isStringish(secret)) {
          push(
            findings,
            'sast.hardcoded-jwt-secret',
            posix,
            source,
            node,
            `${posix}:jwt:${loc(source, node).line}`,
          );
        }
      }

      if (
        /(?:unserialize|deserialize)$/.test(name) ||
        name === 'serialize.unserialize' ||
        (/(?:yaml|yml)\.load$/.test(name) && !args.some((arg) => objectHas(arg, 'schema')))
      ) {
        const first = args[0];
        if (!first || isTaintedExpr(source, first, tainted) || !isStringish(first)) {
          push(
            findings,
            'sast.unsafe-deserialization',
            posix,
            source,
            node,
            `${posix}:deser:${loc(source, node).line}`,
          );
        }
      }

      if (/\bmulter$/.test(name) || name === 'multer') {
        const options = args[0];
        if (!options || (!objectHas(options, 'limits') && !objectHas(options, 'fileFilter'))) {
          push(
            findings,
            'sast.file-upload',
            posix,
            source,
            node,
            `${posix}:upload:${loc(source, node).line}`,
          );
        }
      }

      if (
        /(?:express\.json|express\.urlencoded|bodyParser\.json|bodyParser\.urlencoded)$/.test(
          name,
        ) ||
        name === 'json' ||
        name === 'urlencoded'
      ) {
        const looksLikeBodyParser =
          /express|bodyParser|body-parser/i.test(text) ||
          name.includes('json') ||
          name.includes('urlencoded');
        if (looksLikeBodyParser && (!args[0] || !objectHas(args[0], 'limit'))) {
          if (/express|bodyParser|body-parser/i.test(text)) {
            push(
              findings,
              'sast.unbounded-body',
              posix,
              source,
              node,
              `${posix}:body:${loc(source, node).line}`,
            );
          }
        }
      }

      if (
        /^(?:console\.(?:log|info|debug|warn|error)|logger\.(?:log|info|debug|warn|error))$/.test(
          name,
        ) &&
        args.some((arg) =>
          /password|passwd|secret|token|authorization|apiKey/i.test(textOf(source, arg)),
        )
      ) {
        push(
          findings,
          'sast.sensitive-log',
          posix,
          source,
          node,
          `${posix}:log:${loc(source, node).line}`,
        );
      }

      if (
        (/\.(?:send|write|end)$/.test(name) || name === 'send') &&
        args[0] &&
        isDynamicString(args[0]) &&
        isTaintedExpr(source, args[0], tainted) &&
        /<[a-zA-Z]/.test(textOf(source, args[0]))
      ) {
        push(
          findings,
          'sast.unsafe-html-template',
          posix,
          source,
          node,
          `${posix}:html:${loc(source, node).line}`,
        );
      }
    }

    if (ts.isNewExpression(node) && node.expression.getText(source) === 'Function') {
      push(
        findings,
        'sast.eval',
        posix,
        source,
        node,
        `${posix}:Function:${loc(source, node).line}`,
      );
    }

    if (
      ts.isPropertyAccessExpression(node) &&
      node.name.text === 'random' &&
      node.expression.getText(source) === 'Math'
    ) {
      const parent: ts.Node | undefined = node.parent;
      const window = textOf(source, parent ?? node);
      if (/token|secret|password|session|auth|apiKey|apikey/i.test(window)) {
        push(
          findings,
          'sast.weak-crypto',
          posix,
          source,
          node,
          `${posix}:math:${loc(source, node).line}`,
        );
      }
    }

    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const left = node.left;
      if (
        ts.isPropertyAccessExpression(left) &&
        (left.name.text === 'innerHTML' || left.name.text === 'outerHTML') &&
        !isStringish(node.right)
      ) {
        const taintedArg = isTaintedExpr(source, node.right, tainted);
        push(
          findings,
          'sast.xss-innerhtml',
          posix,
          source,
          node,
          `${posix}:inner:${loc(source, node).line}`,
          {
            kind: taintedArg ? 'potential' : 'suspicious',
            confidence: taintedArg ? 'high' : 'medium',
          },
        );
      }
    }

    if (
      ts.isBinaryExpression(node) &&
      (node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken ||
        node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsToken) &&
      /password|passwd|pwd/i.test(textOf(source, node))
    ) {
      push(
        findings,
        'sast.password-compare',
        posix,
        source,
        node,
        `${posix}:pwdcmp:${loc(source, node).line}`,
      );
    }

    if (ts.isRegularExpressionLiteral(node)) {
      const lit = node.text;
      if (/\([^)]*[+*][^)]*\)[+*]/.test(lit) || /\([^)]*[+*][^)]*\)\{/.test(lit)) {
        push(findings, 'sast.redos', posix, source, node, `${posix}:re:${loc(source, node).line}`);
      }
    }

    if (ts.isJsxAttribute(node) && node.name.getText(source) === 'dangerouslySetInnerHTML') {
      push(
        findings,
        'sast.xss-dangerouslySetInnerHTML',
        posix,
        source,
        node,
        `${posix}:dbi:${loc(source, node).line}`,
      );
    }

    ts.forEachChild(node, visit);
  };
  visit(source);
  return findings;
}

export function analyzeVue(file: string, text: string): Finding[] {
  const findings: Finding[] = [];
  const pattern = /\bv-html\s*=/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    const before = text.slice(0, match.index);
    const line = before.split(/\r?\n/).length;
    findings.push(
      createFinding({
        rule: sastRule('sast.xss-vue-v-html'),
        location: { file, line, column: 1 },
        evidence: { snippet: lineSnippet(text, line) },
        key: `${file}:vhtml:${line}`,
      }),
    );
  }
  return findings;
}

export function analyzeFile(
  file: string,
  text: string,
  extraTainted: Iterable<string> = [],
): Finding[] {
  if (file.endsWith('.vue')) return analyzeVue(file, text);
  if (!/\.(?:[cm]?[jt]sx?)$/.test(file)) return [];
  return analyzeTypeScript(file, text, extraTainted);
}
