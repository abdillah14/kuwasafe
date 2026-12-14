import ts from 'typescript';
import { createFinding, lineSnippet, type Finding } from '@kuwasafe/security-core';
import { authRule } from './rules.js';

function loc(source: ts.SourceFile, node: ts.Node): { line: number; column: number } {
  const { line, character } = source.getLineAndCharacterOfPosition(node.getStart(source));
  return { line: line + 1, column: character + 1 };
}

function decoratorNames(node: ts.Node): string[] {
  const decorators = ts.canHaveDecorators(node) ? (ts.getDecorators(node) ?? []) : [];
  return decorators.map((decorator) => {
    const expr = decorator.expression;
    if (ts.isCallExpression(expr)) return expr.expression.getText();
    return expr.getText();
  });
}

function callName(node: ts.CallExpression, source: ts.SourceFile): string {
  if (ts.isIdentifier(node.expression)) return node.expression.text;
  if (ts.isPropertyAccessExpression(node.expression)) {
    return `${node.expression.expression.getText(source)}.${node.expression.name.text}`;
  }
  return node.expression.getText(source);
}

function objectHasKey(node: ts.Node, key: string): boolean {
  if (!ts.isObjectLiteralExpression(node)) return false;
  return node.properties.some(
    (prop) =>
      (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) &&
      ((ts.isIdentifier(prop.name) && prop.name.text === key) ||
        (ts.isStringLiteral(prop.name) && prop.name.text === key)),
  );
}

export function analyzeAuthFile(
  file: string,
  text: string,
  frameworks: readonly string[],
): Finding[] {
  const kind = file.endsWith('tsx') || file.endsWith('jsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const findings: Finding[] = [];

  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const name = callName(node, source);
      if (
        /localStorage\.setItem$/.test(name) &&
        node.arguments[0] &&
        ts.isStringLiteral(node.arguments[0]) &&
        /token|jwt|access/i.test(node.arguments[0].text)
      ) {
        const { line, column } = loc(source, node);
        findings.push(
          createFinding({
            rule: authRule('auth.token-in-localstorage'),
            location: { file, line, column },
            evidence: { snippet: lineSnippet(text, line) },
            key: `${file}|localstorage|${line}`,
          }),
        );
      }
      if (/Math\.random$/.test(name) && /reset|recover/i.test(text)) {
        let current: ts.Node | undefined = node;
        let window = '';
        for (let i = 0; i < 6 && current; i += 1) {
          window += current.getText(source);
          current = current.parent;
        }
        if (/token|code|secret/i.test(window)) {
          const { line, column } = loc(source, node);
          findings.push(
            createFinding({
              rule: authRule('auth.password-reset-token'),
              location: { file, line, column },
              evidence: { snippet: lineSnippet(text, line) },
              key: `${file}|reset|${line}`,
            }),
          );
        }
      }
      if (
        (name === 'jwt.verify' || name.endsWith('.verify')) &&
        /jwt/i.test(text) &&
        !node.arguments.some((arg) => objectHasKey(arg, 'algorithms'))
      ) {
        const { line, column } = loc(source, node);
        findings.push(
          createFinding({
            rule: authRule('auth.jwt-verify-algorithms'),
            location: { file, line, column },
            evidence: { snippet: lineSnippet(text, line) },
            key: `${file}|jwt-algs|${line}`,
          }),
        );
      }
      if (
        /(?:session|cookieSession)$/.test(name) ||
        name.endsWith('.session') ||
        name === 'session'
      ) {
        const options = node.arguments.find((arg) => ts.isObjectLiteralExpression(arg));
        const cookie =
          options && ts.isObjectLiteralExpression(options)
            ? options.properties.find(
                (prop) =>
                  ts.isPropertyAssignment(prop) &&
                  ts.isIdentifier(prop.name) &&
                  prop.name.text === 'cookie' &&
                  ts.isObjectLiteralExpression(prop.initializer),
              )
            : undefined;
        const cookieObj = cookie && ts.isPropertyAssignment(cookie) ? cookie.initializer : options;
        if (cookieObj && !objectHasKey(cookieObj, 'sameSite')) {
          const { line, column } = loc(source, node);
          findings.push(
            createFinding({
              rule: authRule('auth.cookie-samesite'),
              location: { file, line, column },
              evidence: { snippet: lineSnippet(text, line) },
              key: `${file}|samesite|${line}`,
            }),
          );
        }
      }
    }
    if (
      ts.isPropertyAssignment(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === 'secret'
    ) {
      if (
        (ts.isStringLiteral(node.initializer) ||
          ts.isNoSubstitutionTemplateLiteral(node.initializer)) &&
        /(session|jwt)/i.test(text)
      ) {
        const { line, column } = loc(source, node);
        findings.push(
          createFinding({
            rule: authRule('auth.session-secret-literal'),
            location: { file, line, column },
            evidence: { snippet: lineSnippet(text, line) },
            key: `${file}|secret|${line}`,
            confidence: 'high',
          }),
        );
      }
    }
    if ((frameworks.includes('nest') || /@nestjs\//.test(text)) && ts.isMethodDeclaration(node)) {
      const methodDecorators = decoratorNames(node);
      const mutating = methodDecorators.some((name) => /^(?:Post|Put|Patch|Delete)$/.test(name));
      if (mutating) {
        const classNode = node.parent;
        const classGuards =
          ts.isClassDeclaration(classNode) &&
          decoratorNames(classNode).some((name) => name === 'UseGuards' || name === 'Roles');
        const methodGuards = methodDecorators.some(
          (name) => name === 'UseGuards' || name === 'Roles',
        );
        if (!classGuards && !methodGuards) {
          const { line, column } = loc(source, node);
          findings.push(
            createFinding({
              rule: authRule('auth.nest-unguarded-mutation'),
              location: { file, line, column },
              evidence: { snippet: lineSnippet(text, line) },
              key: `${file}|nest|${line}`,
              kind: 'manual-review',
              confidence: 'medium',
            }),
          );
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return findings;
}
