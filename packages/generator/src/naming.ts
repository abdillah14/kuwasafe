import path from 'node:path';
import type { ExportedSymbol, ModuleAnalysis, SourceLanguage } from '@kuwasafe/core';

export function words(text: string): string[] {
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
}

export function pascalCase(text: string): string {
  const result = words(text)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join('');
  return /^[0-9]/.test(result) ? `_${result}` : result;
}

export function camelCase(text: string): string {
  const pascal = pascalCase(text);
  return pascal.charAt(0).toLowerCase() + pascal.slice(1);
}

/** File name without directories or any extensions (`user.service.ts` -> `user.service`; `a.test.ts` -> `a.test`). */
export function baseName(relPath: string): string {
  return path.posix.basename(relPath).replace(/\.(?:[cm]?[jt]sx?|vue)$/, '');
}

export interface TestPathOptions {
  outputDirectory: string;
  placement: 'adjacent' | 'mirror';
  /** Whether new test files should be TypeScript. */
  typescript: boolean;
}

function testExtension(srcRel: string, typescript: boolean): string {
  const ext = path.posix.extname(srcRel);
  if (ext === '.vue') return typescript ? 'ts' : 'js';
  if (ext === '.tsx') return 'tsx';
  if (ext === '.jsx') return typescript ? 'tsx' : 'jsx';
  if (ext === '.mts' || ext === '.cts') return ext.slice(1);
  if (ext === '.mjs' || ext === '.cjs') return ext.slice(1);
  if (ext === '.ts') return 'ts';
  return typescript ? 'ts' : 'js';
}

/** Computes the project-relative POSIX path of the test file for a source file. */
export function testFilePathFor(srcRel: string, options: TestPathOptions): string {
  const base = baseName(srcRel);
  const fileName = `${base}.test.${testExtension(srcRel, options.typescript)}`;
  const dir = path.posix.dirname(srcRel);
  const output = options.outputDirectory
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/\/+$/, '');
  if (options.placement === 'mirror') {
    const mirrored = dir === '.' ? '' : dir.replace(/^src(\/|$)/, '');
    return path.posix.join(output === '' || output === '.' ? 'tests' : output, mirrored, fileName);
  }
  if (output === '' || output === '.') return path.posix.join(dir, fileName);
  return path.posix.join(dir, output, fileName);
}

/** Import specifier from a test file to a source file (extensionless for TS-family sources). */
export function importPathBetween(testRel: string, srcRel: string): string {
  let relative = path.posix.relative(path.posix.dirname(testRel), srcRel);
  if (!relative.startsWith('.')) relative = `./${relative}`;
  return relative.replace(/\.(tsx?|jsx)$/, '');
}

/**
 * Rewrites an import specifier found in a source file so that it resolves from the test file.
 * `importPath` is the specifier from the test file to the source file (e.g. `../user.service`).
 */
export function rebaseSpecifier(importPath: string, specifier: string): string {
  if (!specifier.startsWith('.')) return specifier;
  const joined = path.posix.normalize(path.posix.join(path.posix.dirname(importPath), specifier));
  return joined.startsWith('.') ? joined : `./${joined}`;
}

/** Identifier to use when importing `symbol` from `module`. */
export function localNameFor(symbol: ExportedSymbol, module: ModuleAnalysis): string {
  const declared = symbol.kind === 'variable' ? symbol.name : symbol.info.name;
  if (symbol.exportName !== 'default') return symbol.exportName;
  const base = baseName(module.relPath);
  const fromFile =
    symbol.kind === 'class' || /^[A-Z]/.test(declared) ? pascalCase(base) : camelCase(base);
  const candidate = /^[A-Za-z_$][\w$]*$/.test(declared) && declared !== base ? declared : fromFile;
  return candidate === 'default' || candidate === '' ? 'subject' : candidate;
}

export function isTypeScript(language: SourceLanguage): boolean {
  return language === 'ts' || language === 'tsx';
}
