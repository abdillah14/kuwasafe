import path from 'node:path';
import ts from 'typescript';
import { createFinding, type Finding, type TraceStep } from '@kuwasafe/security-core';
import { analyzeFile, collectTaint, isTaintedExpr } from './analyze.js';
import { sastRule } from './rules.js';

export interface ProjectAnalyzeOptions {
  workspaces?: Array<{ name: string; dir: string }>;
}

interface ImportBinding {
  local: string;
  imported: string;
  specifier: string;
}

interface ReExport {
  exported: string;
  imported: string;
  specifier: string;
}

interface CallLink {
  calleeName: string;
  argIndex: number;
  paramIndex: number;
}

interface FunctionSummary {
  file: string;
  name: string;
  params: string[];
  sinkParams: Array<{ index: number; ruleId: string; line: number }>;
  returnsParams: number[];
  calls: CallLink[];
}

interface ModuleInfo {
  file: string;
  text: string;
  source: ts.SourceFile;
  imports: ImportBinding[];
  reexports: ReExport[];
  functions: FunctionSummary[];
}

const SINKS: Array<{ ruleId: string; test: (name: string) => boolean }> = [
  {
    ruleId: 'sast.command-injection',
    test: (name) => /\b(?:exec|execSync|spawn|spawnSync)$/.test(name),
  },
  { ruleId: 'sast.eval', test: (name) => name === 'eval' || name.endsWith('.eval') },
  {
    ruleId: 'sast.sql-concat',
    test: (name) => /\.(?:query|execute|raw)$/.test(name) || name === 'query',
  },
  {
    ruleId: 'sast.path-traversal',
    test: (name) => /\.(?:readFile|readFileSync|writeFile|sendFile)$/.test(name),
  },
  {
    ruleId: 'sast.ssrf',
    test: (name) =>
      /^(?:fetch|axios)$/.test(name) ||
      /^(?:axios|got)\.(?:get|post|request)$/.test(name) ||
      /^(?:http|https)\.(?:get|request)$/.test(name),
  },
  { ruleId: 'sast.open-redirect', test: (name) => /\.redirect$/.test(name) || name === 'redirect' },
];

function scriptKind(file: string): ts.ScriptKind {
  return file.endsWith('tsx') || file.endsWith('jsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
}

function callName(node: ts.CallExpression, source: ts.SourceFile): string {
  if (ts.isIdentifier(node.expression)) return node.expression.text;
  if (ts.isPropertyAccessExpression(node.expression)) {
    return `${node.expression.expression.getText(source)}.${node.expression.name.text}`;
  }
  return node.expression.getText(source);
}

function posix(file: string): string {
  return file.replace(/\\/g, '/');
}

function resolveRelative(
  fromFile: string,
  specifier: string,
  known: Set<string>,
): string | undefined {
  const dir = path.posix.dirname(fromFile);
  const base = path.posix.normalize(`${dir}/${specifier}`).replace(/\\/g, '/');
  const bare = base.replace(/\.(?:[cm]?js|jsx|tsx?)$/, '');
  const candidates = [
    base,
    bare,
    `${bare}.ts`,
    `${bare}.tsx`,
    `${bare}.js`,
    `${bare}.jsx`,
    `${bare}.mjs`,
    `${bare}.cjs`,
    `${bare}/index.ts`,
    `${bare}/index.js`,
  ];
  return candidates.find((candidate) => known.has(candidate));
}

function resolveWorkspace(
  specifier: string,
  workspaces: Array<{ name: string; dir: string }>,
  known: Set<string>,
): string | undefined {
  const match = workspaces.find(
    (entry) => specifier === entry.name || specifier.startsWith(`${entry.name}/`),
  );
  if (!match) return undefined;
  const rest = specifier === match.name ? '' : specifier.slice(match.name.length + 1);
  const dir = posix(match.dir).replace(/\/+$/, '');
  const prefixes = rest
    ? [`${dir}/${rest}`, `${dir}/src/${rest}`]
    : [`${dir}/src/index`, `${dir}/index`, `${dir}/src/main`];
  for (const prefix of prefixes) {
    const candidates = [
      prefix,
      `${prefix}.ts`,
      `${prefix}.tsx`,
      `${prefix}.js`,
      `${prefix}/index.ts`,
      `${prefix}/index.js`,
    ];
    const hit = candidates.find((candidate) => known.has(candidate));
    if (hit) return hit;
  }
  return undefined;
}

function resolveSpecifier(
  fromFile: string,
  specifier: string,
  known: Set<string>,
  workspaces: Array<{ name: string; dir: string }>,
): string | undefined {
  if (specifier.startsWith('.')) return resolveRelative(fromFile, specifier, known);
  return resolveWorkspace(specifier, workspaces, known);
}

function collectImports(source: ts.SourceFile): ImportBinding[] {
  const imports: ImportBinding[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const specifier = node.moduleSpecifier.text;
      const clause = node.importClause;
      if (clause?.name) {
        imports.push({ local: clause.name.text, imported: 'default', specifier });
      }
      const named = clause?.namedBindings;
      if (named && ts.isNamedImports(named)) {
        for (const element of named.elements) {
          imports.push({
            local: element.name.text,
            imported: (element.propertyName ?? element.name).text,
            specifier,
          });
        }
      }
      if (named && ts.isNamespaceImport(named)) {
        imports.push({ local: named.name.text, imported: '*', specifier });
      }
    }
    if (
      ts.isVariableDeclaration(node) &&
      node.initializer &&
      ts.isCallExpression(node.initializer) &&
      ts.isIdentifier(node.initializer.expression) &&
      node.initializer.expression.text === 'require' &&
      node.initializer.arguments[0] &&
      ts.isStringLiteral(node.initializer.arguments[0])
    ) {
      const specifier = node.initializer.arguments[0].text;
      if (ts.isIdentifier(node.name)) {
        imports.push({ local: node.name.text, imported: '*', specifier });
      } else if (ts.isObjectBindingPattern(node.name)) {
        for (const element of node.name.elements) {
          if (ts.isIdentifier(element.name)) {
            imports.push({
              local: element.name.text,
              imported:
                element.propertyName && ts.isIdentifier(element.propertyName)
                  ? element.propertyName.text
                  : element.name.text,
              specifier,
            });
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return imports;
}

function collectReexports(source: ts.SourceFile): ReExport[] {
  const reexports: ReExport[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      const specifier = node.moduleSpecifier.text;
      if (!node.exportClause) {
        reexports.push({ exported: '*', imported: '*', specifier });
      } else if (ts.isNamedExports(node.exportClause)) {
        for (const element of node.exportClause.elements) {
          reexports.push({
            exported: element.name.text,
            imported: (element.propertyName ?? element.name).text,
            specifier,
          });
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return reexports;
}

function functionName(node: ts.FunctionLikeDeclaration): string | undefined {
  if (node.name && ts.isIdentifier(node.name)) return node.name.text;
  if (
    ts.isVariableDeclaration(node.parent) &&
    ts.isIdentifier(node.parent.name) &&
    node.parent.initializer === node
  ) {
    return node.parent.name.text;
  }
  if (
    ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Default &&
    (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node))
  ) {
    return 'default';
  }
  return undefined;
}

function localFunctions(module: ModuleInfo): Map<string, FunctionSummary> {
  return new Map(module.functions.map((fn) => [fn.name, fn]));
}

function summarizeFunction(
  file: string,
  source: ts.SourceFile,
  node: ts.FunctionLikeDeclaration,
): FunctionSummary | undefined {
  const name = functionName(node);
  const body = node.body;
  if (!name || !body) return undefined;
  const params = node.parameters
    .map((parameter) => (ts.isIdentifier(parameter.name) ? parameter.name.text : undefined))
    .filter((value): value is string => Boolean(value));
  const sinkParams: FunctionSummary['sinkParams'] = [];
  const returnsParams: number[] = [];
  const calls: CallLink[] = [];
  params.forEach((param, index) => {
    const { tainted } = collectTaint(source, [param]);
    const visit = (child: ts.Node): void => {
      if (ts.isCallExpression(child)) {
        const called = callName(child, source);
        const sink = SINKS.find((entry) => entry.test(called));
        if (
          sink &&
          child.arguments.some(
            (arg) =>
              isTaintedExpr(source, arg, tainted) || (ts.isIdentifier(arg) && arg.text === param),
          )
        ) {
          const { line } = source.getLineAndCharacterOfPosition(child.getStart(source));
          sinkParams.push({ index, ruleId: sink.ruleId, line: line + 1 });
        }
        child.arguments.forEach((arg, argIndex) => {
          if (!(
            isTaintedExpr(source, arg, tainted) ||
            (ts.isIdentifier(arg) && (arg.text === param || tainted.has(arg.text)))
          )) {
            return;
          }
          const callee = ts.isIdentifier(child.expression)
            ? child.expression.text
            : ts.isPropertyAccessExpression(child.expression)
              ? child.expression.name.text
              : undefined;
          if (callee) {
            calls.push({ calleeName: callee, argIndex, paramIndex: index });
          }
        });
      }
      if (
        ts.isReturnStatement(child) &&
        child.expression &&
        isTaintedExpr(source, child.expression, tainted)
      ) {
        if (!returnsParams.includes(index)) returnsParams.push(index);
      }
      ts.forEachChild(child, visit);
    };
    visit(body);
  });
  return { file, name, params, sinkParams, returnsParams, calls };
}

function parseModule(file: string, text: string): ModuleInfo {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(file));
  const functions: FunctionSummary[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isFunctionDeclaration(node) ||
      ts.isFunctionExpression(node) ||
      ts.isArrowFunction(node) ||
      ts.isMethodDeclaration(node)
    ) {
      const summary = summarizeFunction(file, source, node);
      if (summary) functions.push(summary);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return {
    file,
    text,
    source,
    imports: collectImports(source),
    reexports: collectReexports(source),
    functions,
  };
}

function resolveCallee(
  module: ModuleInfo,
  calleeLocal: string,
  modules: Map<string, ModuleInfo>,
  known: Set<string>,
  workspaces: Array<{ name: string; dir: string }>,
  seen = new Set<string>(),
): { file: string; name: string } | undefined {
  const local = module.functions.find((fn) => fn.name === calleeLocal);
  if (local) return { file: module.file, name: local.name };
  const binding = module.imports.find((entry) => entry.local === calleeLocal);
  if (!binding) {
    const reexport = module.reexports.find((entry) => entry.exported === calleeLocal);
    if (reexport) {
      const targetFile = resolveSpecifier(module.file, reexport.specifier, known, workspaces);
      if (!targetFile || seen.has(`${targetFile}|${reexport.imported}`)) return undefined;
      seen.add(`${targetFile}|${reexport.imported}`);
      const target = modules.get(targetFile);
      if (!target) return undefined;
      return (
        resolveCallee(
          target,
          reexport.imported === 'default' ? 'default' : reexport.imported,
          modules,
          known,
          workspaces,
          seen,
        ) ?? {
          file: targetFile,
          name: reexport.imported,
        }
      );
    }
    return undefined;
  }
  const targetFile = resolveSpecifier(module.file, binding.specifier, known, workspaces);
  if (!targetFile) return undefined;
  const imported =
    binding.imported === 'default' || binding.imported === '*' ? calleeLocal : binding.imported;
  const target = modules.get(targetFile);
  if (!target) return { file: targetFile, name: imported };
  const nested = resolveCallee(
    target,
    imported === 'default' ? 'default' : imported,
    modules,
    known,
    workspaces,
    seen,
  );
  return nested ?? { file: targetFile, name: imported };
}

function closeSummaries(
  modules: Map<string, ModuleInfo>,
  known: Set<string>,
  workspaces: Array<{ name: string; dir: string }>,
): Map<string, FunctionSummary[]> {
  const byName = new Map<string, FunctionSummary[]>();
  const index = (): void => {
    byName.clear();
    for (const module of modules.values()) {
      for (const fn of module.functions) {
        const key = `${module.file}#${fn.name}`;
        const list = byName.get(key) ?? [];
        list.push(fn);
        byName.set(key, list);
      }
    }
  };
  index();
  let changed = true;
  let guard = 0;
  while (changed && guard < 12) {
    changed = false;
    guard += 1;
    for (const module of modules.values()) {
      for (const fn of module.functions) {
        for (const call of fn.calls) {
          const resolved = resolveCallee(module, call.calleeName, modules, known, workspaces);
          if (!resolved) continue;
          const callees = byName.get(`${resolved.file}#${resolved.name}`) ?? [];
          for (const callee of callees) {
            const sink = callee.sinkParams.find((entry) => entry.index === call.argIndex);
            if (
              sink &&
              !fn.sinkParams.some(
                (entry) => entry.index === call.paramIndex && entry.ruleId === sink.ruleId,
              )
            ) {
              fn.sinkParams.push({
                index: call.paramIndex,
                ruleId: sink.ruleId,
                line: sink.line,
              });
              changed = true;
            }
            if (
              callee.returnsParams.includes(call.argIndex) &&
              !fn.returnsParams.includes(call.paramIndex)
            ) {
              fn.returnsParams.push(call.paramIndex);
              changed = true;
            }
          }
        }
      }
    }
    index();
  }
  return byName;
}

/**
 * Cross-file and intra-file interprocedural taint. Follows relative imports, barrel re-exports and
 * workspace package names. Does not analyse node_modules, computed dynamic imports or reflection.
 */
export function analyzeProject(
  files: ReadonlyMap<string, string>,
  options: ProjectAnalyzeOptions = {},
): Finding[] {
  const workspaces = options.workspaces ?? [];
  const known = new Set([...files.keys()].map((file) => posix(file)));
  const modules = new Map<string, ModuleInfo>();
  for (const [file, text] of files) {
    if (!/\.(?:[cm]?[jt]sx?)$/.test(file)) continue;
    modules.set(posix(file), parseModule(posix(file), text));
  }

  const byName = closeSummaries(modules, known, workspaces);
  const findings: Finding[] = [];
  const extraTaint = new Map<string, Set<string>>();

  for (const module of modules.values()) {
    const { tainted, traces } = collectTaint(module.source);
    const locals = localFunctions(module);
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node)) {
        let targetFile: string | undefined;
        let targetName: string | undefined;
        if (ts.isIdentifier(node.expression)) {
          const local = locals.get(node.expression.text);
          if (local) {
            targetFile = module.file;
            targetName = local.name;
          } else {
            const resolved = resolveCallee(
              module,
              node.expression.text,
              modules,
              known,
              workspaces,
            );
            if (resolved) {
              targetFile = resolved.file;
              targetName = resolved.name;
            }
          }
        } else if (ts.isPropertyAccessExpression(node.expression)) {
          const access = node.expression;
          if (ts.isIdentifier(access.expression)) {
            const objectName = access.expression.text;
            const resolved = resolveCallee(module, objectName, modules, known, workspaces);
            const binding = module.imports.find((entry) => entry.local === objectName);
            if (binding) {
              targetFile = resolveSpecifier(module.file, binding.specifier, known, workspaces);
              targetName = access.name.text;
            } else if (resolved) {
              targetFile = resolved.file;
              targetName = access.name.text;
            }
          }
        }
        if (targetFile && targetName) {
          const summaries = byName.get(`${targetFile}#${targetName}`) ?? [];
          for (const summary of summaries) {
            node.arguments.forEach((arg, index) => {
              if (
                !isTaintedExpr(module.source, arg, tainted) &&
                !(ts.isIdentifier(arg) && tainted.has(arg.text))
              ) {
                return;
              }
              const sink = summary.sinkParams.find((entry) => entry.index === index);
              if (sink) {
                const { line, character } = module.source.getLineAndCharacterOfPosition(
                  node.getStart(module.source),
                );
                const trace: TraceStep[] = [
                  ...(ts.isIdentifier(arg) ? (traces.get(arg.text) ?? []) : []),
                  {
                    file: module.file,
                    line: line + 1,
                    column: character + 1,
                    note: `tainted argument passed to ${targetName}()`,
                  },
                  {
                    file: targetFile,
                    line: sink.line,
                    column: 1,
                    note: `${targetName}() passes parameter ${summary.params[index] ?? index} into ${sink.ruleId}`,
                  },
                ];
                findings.push(
                  createFinding({
                    rule: sastRule(sink.ruleId),
                    location: { file: module.file, line: line + 1, column: character + 1 },
                    evidence: {
                      snippet: module.text.split(/\r?\n/)[line]?.trim(),
                      trace,
                    },
                    key: `${module.file}|${targetFile}|${targetName}|${index}|${line + 1}`,
                    kind: 'potential',
                    confidence: 'high',
                    limitations: [
                      'Interprocedural taint follows static imports in the scanned project and workspace packages. Dynamic dispatch and node_modules are not analysed.',
                    ],
                  }),
                );
              }
              if (
                summary.returnsParams.includes(index) &&
                ts.isVariableDeclaration(node.parent) &&
                ts.isIdentifier(node.parent.name)
              ) {
                const set = extraTaint.get(module.file) ?? new Set<string>();
                set.add(node.parent.name.text);
                extraTaint.set(module.file, set);
              }
            });
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(module.source);
  }

  for (const [file, names] of extraTaint) {
    const text = files.get(file) ?? modules.get(file)?.text;
    if (!text) continue;
    findings.push(...analyzeFile(file, text, names));
  }

  return findings;
}
