import type { ImportSpec, TestCase, TestPlan, TestSuite } from '@kuwasafe/core';
import type { RunnerId } from '@kuwasafe/config';

/** Marker written into every generated file so kuwasafe can recognise (and never silently replace) them. */
export const GENERATED_MARKER = '@kuwasafe-generated';

export interface RenderOptions {
  runner: RunnerId;
  style: 'bdd' | 'flat';
  language: 'ts' | 'js';
  moduleFormat: 'esm' | 'cjs';
  /** Project-relative path of the module under test. */
  sourcePath: string;
  /** True when the content came from an AI provider. */
  ai?: boolean;
}

const VITEST_GLOBALS = [
  'describe',
  'it',
  'test',
  'expect',
  'vi',
  'beforeEach',
  'afterEach',
  'beforeAll',
  'afterAll',
];
const INDENT = '  ';

function quote(text: string): string {
  // Prefer double quotes for text that contains apostrophes: it reads better than escaped quotes.
  if (text.includes("'") && !/["\\\r\n]/.test(text)) return `"${text}"`;
  return `'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r?\n/g, ' ')}'`;
}

function indent(lines: string[], level: number): string[] {
  const pad = INDENT.repeat(level);
  return lines.map((line) => (line.length === 0 ? line : `${pad}${line}`));
}

function renderImport(spec: ImportSpec, options: RenderOptions): string[] {
  if (options.moduleFormat === 'cjs') {
    if (spec.sideEffect) return [`require(${quote(spec.from)});`];
    const lines: string[] = [];
    if (spec.namespace) lines.push(`const ${spec.namespace} = require(${quote(spec.from)});`);
    else if (spec.default && spec.named?.length) {
      lines.push(`const ${spec.default} = require(${quote(spec.from)});`);
      lines.push(`const { ${spec.named.join(', ')} } = ${spec.default};`);
    } else if (spec.default) lines.push(`const ${spec.default} = require(${quote(spec.from)});`);
    else if (spec.named?.length)
      lines.push(`const { ${spec.named.join(', ')} } = require(${quote(spec.from)});`);
    return lines;
  }
  if (spec.sideEffect) return [`import ${quote(spec.from)};`];
  if (spec.typeOnly && options.language === 'js') return [];
  const parts: string[] = [];
  if (spec.default) parts.push(spec.default);
  if (spec.namespace) parts.push(`* as ${spec.namespace}`);
  if (spec.named?.length) parts.push(`{ ${spec.named.join(', ')} }`);
  if (parts.length === 0) return [];
  return [`import ${spec.typeOnly ? 'type ' : ''}${parts.join(', ')} from ${quote(spec.from)};`];
}

/** Renders import statements (or `require` calls for CommonJS) for scaffold files. */
export function renderImportStatements(
  specs: ImportSpec[],
  options: { moduleFormat: 'esm' | 'cjs'; language: 'ts' | 'js'; runner: RunnerId },
): string {
  const full: RenderOptions = { ...options, style: 'bdd', sourcePath: '' };
  return specs.flatMap((spec) => renderImport(spec, full)).join('\n');
}

function renderCase(testCase: TestCase, fnName: 'it' | 'test', title: string): string[] {
  const lines: string[] = [];
  if (testCase.review) {
    for (const line of testCase.review.split('\n')) lines.push(`// REVIEW: ${line}`);
  }
  if (testCase.todo || !testCase.body) {
    lines.push(`${fnName}.todo(${quote(title)});`);
    return lines;
  }
  lines.push(`${fnName}(${quote(title)}, ${testCase.isAsync ? 'async ' : ''}() => {`);
  lines.push(...indent(testCase.body, 1));
  lines.push('});');
  return lines;
}

function hasSetup(suite: TestSuite): boolean {
  return Boolean(suite.declarations?.length || suite.beforeEach?.length || suite.afterEach?.length);
}

function renderSuite(suite: TestSuite, style: 'bdd' | 'flat', prefix: string): string[] {
  const lines: string[] = [];
  const asDescribe = style === 'bdd' || hasSetup(suite);
  if (asDescribe) {
    const inner: string[] = [];
    if (suite.declarations?.length) inner.push(...suite.declarations, '');
    if (suite.beforeEach?.length) {
      inner.push(
        `beforeEach(${suite.asyncSetup ? 'async ' : ''}() => {`,
        ...indent(suite.beforeEach, 1),
        '});',
        '',
      );
    }
    if (suite.afterEach?.length)
      inner.push('afterEach(() => {', ...indent(suite.afterEach, 1), '});', '');
    suite.cases.forEach((testCase, index) => {
      if (index > 0) inner.push('');
      inner.push(...renderCase(testCase, style === 'flat' ? 'test' : 'it', testCase.title));
    });
    for (const child of suite.suites ?? []) {
      inner.push('', ...renderSuite(child, style, suite.title));
    }
    lines.push(`describe(${quote(suite.title)}, () => {`, ...indent(inner, 1), '});');
    return lines;
  }
  // flat style, no shared setup: top-level test() calls whose names carry the suite title
  const title = prefix ? `${prefix} > ${suite.title}` : suite.title;
  suite.cases.forEach((testCase, index) => {
    if (index > 0) lines.push('');
    lines.push(...renderCase(testCase, 'test', `${title} > ${testCase.title}`));
  });
  for (const child of suite.suites ?? []) lines.push('', ...renderSuite(child, style, title));
  return lines;
}

function header(plan: TestPlan, options: RenderOptions): string[] {
  const lines = [
    '/**',
    ` * ${GENERATED_MARKER}`,
    ` * NEEDS HUMAN REVIEW: generated by kuwasafe JS from ${options.sourcePath}${options.ai ? ' with AI assistance' : ''}.`,
    ' * Tests marked "todo" could not be derived safely from the source. Check the sample inputs',
    ' * and replace smoke-level assertions with the exact expectations of your business rules.',
  ];
  for (const note of plan.notes) lines.push(` * - ${note}`);
  if (plan.environment) {
    lines.push(
      ` * @${options.runner === 'jest' ? 'jest' : 'vitest'}-environment ${plan.environment}`,
    );
  }
  lines.push(' */');
  return lines;
}

/** Renders a framework-neutral plan to test source code in the requested style. */
export function renderTestPlan(plan: TestPlan, options: RenderOptions): string {
  const body: string[] = [];
  plan.suites.forEach((suite, index) => {
    if (index > 0) body.push('');
    body.push(...renderSuite(suite, options.style, ''));
  });
  const bodyText = [...plan.preamble, ...body].join('\n');

  const imports: ImportSpec[] = [...plan.imports];
  if (options.runner === 'vitest') {
    // Only identifiers used as code count: comments and string literals are ignored.
    const codeText = bodyText
      .replace(/\/\/.*$/gm, '')
      .replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g, "''");
    const used = VITEST_GLOBALS.filter((name) =>
      new RegExp(`(?<![\\w.$])${name}\\b`).test(codeText),
    );
    if (used.length > 0) imports.unshift({ from: 'vitest', named: used });
  }

  const importLines = imports.flatMap((spec) => renderImport(spec, options));
  const out = [...header(plan, options), ''];
  if (importLines.length > 0) out.push(...importLines, '');
  if (plan.preamble.length > 0) out.push(...plan.preamble, '');
  out.push(...body, '');
  return out.join('\n');
}

/** True when `content` was produced by kuwasafe (and therefore may be safely identified as generated). */
export function isGeneratedContent(content: string): boolean {
  return content.slice(0, 600).includes(GENERATED_MARKER);
}
