import ts from 'typescript';

export type SqlDialect = 'pg' | 'mysql' | 'unknown';

export function detectSqlDialect(text: string): SqlDialect {
  if (/(?:from\s+['"]pg['"]|require\(\s*['"]pg['"]\s*\)|\bpostgres(?:ql)?\b)/i.test(text)) {
    return 'pg';
  }
  if (
    /(?:from\s+['"]mysql2?['"]|require\(\s*['"]mysql2?['"]\s*\)|\b(?:mariadb|better-sqlite3|sqlite3)\b)/i.test(
      text,
    )
  ) {
    return 'mysql';
  }
  return 'unknown';
}

function placeholder(dialect: SqlDialect, index: number): string {
  return dialect === 'pg' ? `$${index}` : '?';
}

function isQueryCall(name: string): boolean {
  return (
    /\.(?:query|execute|raw|queryRawUnsafe|\$queryRawUnsafe|\$executeRawUnsafe)$/.test(name) ||
    name === 'query' ||
    name === 'execute'
  );
}

function callName(node: ts.CallExpression, source: ts.SourceFile): string {
  if (ts.isIdentifier(node.expression)) return node.expression.text;
  if (ts.isPropertyAccessExpression(node.expression)) {
    return `${node.expression.expression.getText(source)}.${node.expression.name.text}`;
  }
  return node.expression.getText(source);
}

function flattenConcat(node: ts.Expression): ts.Expression[] | undefined {
  if (ts.isParenthesizedExpression(node)) return flattenConcat(node.expression);
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = flattenConcat(node.left);
    const right = flattenConcat(node.right);
    if (!left || !right) return undefined;
    return [...left, ...right];
  }
  return [node];
}

/**
 * Rewrites concatenated/template SQL into bound parameters when every dynamic part is an expression
 * we can pass in an argument array. Returns undefined when the rewrite would be unsafe or incomplete.
 */
export function parameterizeSql(
  file: string,
  text: string,
  dialect: SqlDialect,
): string | undefined {
  if (dialect === 'unknown') return undefined;
  const kind = file.endsWith('tsx') || file.endsWith('jsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const replacements: Array<{ start: number; end: number; next: string }> = [];

  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && isQueryCall(callName(node, source))) {
      const first = node.arguments[0];
      if (first && node.arguments.length === 1) {
        if (ts.isTemplateExpression(first)) {
          const values: string[] = [];
          let sql = first.head.text;
          let ok = true;
          let index = 1;
          for (const span of first.templateSpans) {
            if (
              !ts.isIdentifier(span.expression) &&
              !ts.isPropertyAccessExpression(span.expression) &&
              !ts.isElementAccessExpression(span.expression)
            ) {
              ok = false;
              break;
            }
            sql += placeholder(dialect, index);
            values.push(span.expression.getText(source));
            sql += span.literal.text;
            index += 1;
          }
          if (ok && values.length > 0) {
            const quote = sql.includes("'") && !sql.includes('"') ? '"' : "'";
            const escaped = sql.replaceAll('\\', '\\\\').replaceAll(quote, `\\${quote}`);
            replacements.push({
              start: node.getStart(source),
              end: node.getEnd(),
              next: `${node.expression.getText(source)}(${quote}${escaped}${quote}, [${values.join(', ')}])`,
            });
          }
        } else if (
          ts.isBinaryExpression(first) &&
          first.operatorToken.kind === ts.SyntaxKind.PlusToken
        ) {
          const parts = flattenConcat(first);
          if (parts) {
            const values: string[] = [];
            let sql = '';
            let ok = true;
            let index = 1;
            for (const part of parts) {
              if (ts.isStringLiteral(part) || ts.isNoSubstitutionTemplateLiteral(part)) {
                sql += part.text;
                continue;
              }
              if (
                ts.isIdentifier(part) ||
                ts.isPropertyAccessExpression(part) ||
                ts.isElementAccessExpression(part)
              ) {
                sql += placeholder(dialect, index);
                values.push(part.getText(source));
                index += 1;
                continue;
              }
              ok = false;
              break;
            }
            if (ok && values.length > 0) {
              const quote = sql.includes("'") && !sql.includes('"') ? '"' : "'";
              const escaped = sql.replaceAll('\\', '\\\\').replaceAll(quote, `\\${quote}`);
              replacements.push({
                start: node.getStart(source),
                end: node.getEnd(),
                next: `${node.expression.getText(source)}(${quote}${escaped}${quote}, [${values.join(', ')}])`,
              });
            }
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  if (replacements.length === 0) return undefined;
  let next = text;
  for (const item of replacements.sort((a, b) => b.start - a.start)) {
    next = `${next.slice(0, item.start)}${item.next}${next.slice(item.end)}`;
  }
  return next === text ? undefined : next;
}
