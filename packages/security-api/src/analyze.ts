import ts from 'typescript';
import { createFinding, lineSnippet, type Finding } from '@kuwasafe/security-core';
import { apiRule } from './rules.js';

function loc(source: ts.SourceFile, node: ts.Node): { line: number; column: number } {
  const { line, character } = source.getLineAndCharacterOfPosition(node.getStart(source));
  return { line: line + 1, column: character + 1 };
}

function callName(node: ts.CallExpression, source: ts.SourceFile): string {
  if (ts.isIdentifier(node.expression)) return node.expression.text;
  if (ts.isPropertyAccessExpression(node.expression)) {
    return `${node.expression.expression.getText(source)}.${node.expression.name.text}`;
  }
  return node.expression.getText(source);
}

function hasPasswordProp(node: ts.Node): boolean {
  let found = false;
  const visit = (child: ts.Node): void => {
    if (
      ts.isPropertyAssignment(child) &&
      ((ts.isIdentifier(child.name) && /password|passwd|passwordHash/i.test(child.name.text)) ||
        (ts.isStringLiteral(child.name) && /password|passwd|passwordHash/i.test(child.name.text)))
    ) {
      found = true;
    }
    if (
      ts.isShorthandPropertyAssignment(child) &&
      /password|passwd|passwordHash/i.test(child.name.text)
    ) {
      found = true;
    }
    ts.forEachChild(child, visit);
  };
  visit(node);
  return found;
}

function functionHasValidation(fn: ts.Node, source: ts.SourceFile): boolean {
  let found = false;
  const visit = (child: ts.Node): void => {
    if (ts.isCallExpression(child)) {
      const name = callName(child, source);
      if (
        /\.(?:parse|safeParse|validate|validateSync)$/.test(name) ||
        /ValidationPipe/.test(name)
      ) {
        found = true;
      }
    }
    ts.forEachChild(child, visit);
  };
  visit(fn);
  return found;
}

function functionHasOwnerCheck(fn: ts.Node, source: ts.SourceFile): boolean {
  const text = fn.getText(source);
  return /\b(?:userId|ownerId|accountId|req\.user|request\.user|session\.user|currentUser)\b/.test(
    text,
  );
}

function functionHasRoleCheck(fn: ts.Node, source: ts.SourceFile): boolean {
  const text = fn.getText(source);
  return /\b(?:role|isAdmin|admin|UseGuards|Roles|requireAdmin|hasRole)\b/.test(text);
}

function push(
  findings: Finding[],
  ruleId: string,
  file: string,
  text: string,
  source: ts.SourceFile,
  node: ts.Node,
  key: string,
  extras: Partial<Pick<Finding, 'kind' | 'confidence'>> = {},
): void {
  const { line, column } = loc(source, node);
  findings.push(
    createFinding({
      rule: apiRule(ruleId),
      location: { file, line, column },
      evidence: { snippet: lineSnippet(text, line) },
      key,
      ...extras,
    }),
  );
}

/** AST analysis of one API file. Uncertain authorization cases stay manual-review. */
export function analyzeApiFile(file: string, text: string): Finding[] {
  const kind = file.endsWith('tsx') || file.endsWith('jsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const findings: Finding[] = [];
  const cookieSession = /\b(?:express-session|cookie-session|cookieParser|cookie-parser)\b/.test(
    text,
  );
  const csrf = /\b(?:csrf|csurf|csrf-csrf|doubleCsrf)\b/.test(text);

  const visitFn = (fn: ts.FunctionLikeDeclaration): void => {
    const validated = functionHasValidation(fn, source);
    const owner = functionHasOwnerCheck(fn, source);
    const visit = (node: ts.Node): void => {
      if (ts.isReturnStatement(node) && node.expression && hasPasswordProp(node.expression)) {
        push(
          findings,
          'api.password-in-response',
          file,
          text,
          source,
          node,
          `${file}|password-return|${loc(source, node).line}`,
          { kind: 'potential', confidence: 'high' },
        );
      }
      if (ts.isCallExpression(node)) {
        const name = callName(node, source);
        if (
          /\.(?:json|send)$/.test(name) &&
          node.arguments[0] &&
          hasPasswordProp(node.arguments[0])
        ) {
          push(
            findings,
            'api.password-in-response',
            file,
            text,
            source,
            node,
            `${file}|password|${loc(source, node).line}`,
            { kind: 'potential', confidence: 'high' },
          );
        }
        if (
          /\.(?:json|send)$/.test(name) &&
          node.arguments.some((arg) => /\.stack\b/.test(arg.getText(source)))
        ) {
          push(
            findings,
            'api.stack-in-error',
            file,
            text,
            source,
            node,
            `${file}|stack|${loc(source, node).line}`,
          );
        }
        if (
          /\.(?:create|update|save|insert|updateOne|findByIdAndUpdate)$/.test(name) &&
          node.arguments.some(
            (arg) =>
              /^(?:req|request)\.body$/.test(arg.getText(source)) ||
              (ts.isObjectLiteralExpression(arg) &&
                arg.properties.some(
                  (prop) =>
                    ts.isSpreadAssignment(prop) &&
                    /(?:req|request)\.body/.test(prop.expression.getText(source)),
                )),
          )
        ) {
          push(
            findings,
            'api.mass-assignment',
            file,
            text,
            source,
            node,
            `${file}|mass|${loc(source, node).line}`,
            { kind: validated ? 'suspicious' : 'potential' },
          );
        }
        if (
          /\.(?:findById|findUnique|findOne|findByPk)$/.test(name) &&
          node.arguments.some((arg) => /(?:req|request)\.params|params\./.test(arg.getText(source)))
        ) {
          push(
            findings,
            'api.idor-lookup',
            file,
            text,
            source,
            node,
            `${file}|idor|${loc(source, node).line}`,
            {
              kind: owner ? 'suspicious' : 'manual-review',
              confidence: owner ? 'medium' : 'low',
            },
          );
        }
        if (
          !validated &&
          node.arguments.some((arg) => /^(?:req|request)\.body\b/.test(arg.getText(source))) &&
          /\.(?:create|update|query|json)$/.test(name)
        ) {
          push(
            findings,
            'api.unvalidated-body',
            file,
            text,
            source,
            node,
            `${file}|body|${loc(source, node).line}`,
          );
        }
        const method = /^(?:app|router)\.(post|put|patch|delete)$/i.exec(name);
        if (method && cookieSession && !csrf) {
          push(
            findings,
            'api.csrf-mutation',
            file,
            text,
            source,
            node,
            `${file}|csrf|${loc(source, node).line}`,
          );
        }
        if (
          /^(?:app|router)\.(?:get|post|put|patch|delete|all)$/i.test(name) &&
          node.arguments[0] &&
          ts.isStringLiteral(node.arguments[0]) &&
          /\/(?:admin|internal|manage)\b/i.test(node.arguments[0].text) &&
          !functionHasRoleCheck(fn, source)
        ) {
          push(
            findings,
            'api.admin-route',
            file,
            text,
            source,
            node,
            `${file}|admin|${loc(source, node).line}`,
          );
        }
      }
      ts.forEachChild(node, visit);
    };
    if (fn.body) visit(fn.body);
  };

  const walk = (node: ts.Node): void => {
    if (
      ts.isFunctionDeclaration(node) ||
      ts.isFunctionExpression(node) ||
      ts.isArrowFunction(node) ||
      ts.isMethodDeclaration(node)
    ) {
      visitFn(node);
    }
    if (ts.isCallExpression(node)) {
      const name = callName(node, source);
      const method = /^(?:app|router)\.(post|put|patch|delete)$/i.exec(name);
      if (method && cookieSession && !csrf) {
        push(
          findings,
          'api.csrf-mutation',
          file,
          text,
          source,
          node,
          `${file}|csrf-route|${loc(source, node).line}`,
        );
      }
      if (
        /^(?:app|router)\.(?:get|post|put|patch|delete|all)$/i.test(name) &&
        node.arguments[0] &&
        ts.isStringLiteral(node.arguments[0]) &&
        /\/(?:admin|internal|manage)\b/i.test(node.arguments[0].text)
      ) {
        const handler = [...node.arguments].reverse().find((arg) => ts.isFunctionLike(arg));
        if (handler && !functionHasRoleCheck(handler, source)) {
          push(
            findings,
            'api.admin-route',
            file,
            text,
            source,
            node,
            `${file}|admin-route|${loc(source, node).line}`,
          );
        }
      }
    }
    ts.forEachChild(node, walk);
  };
  walk(source);

  const seen = new Set<string>();
  return findings.filter((finding) => {
    if (seen.has(finding.id)) return false;
    seen.add(finding.id);
    return true;
  });
}
