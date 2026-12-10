import type { RunnerId, KuwasafeConfig } from '@kuwasafe/config';
import type { RunnerConfigSpec } from '@kuwasafe/core';

export interface RenderedConfig {
  /** Project-relative file name. */
  fileName: string;
  content: string;
  runner: RunnerId;
}

export interface RenderConfigOptions {
  config: KuwasafeConfig;
  typescript: boolean;
  /** Vitest only: extend an existing Vite config instead of replacing it. */
  viteConfig?: {
    /** File name relative to the config, e.g. `vite.config.ts`. */
    file: string;
    /** Source text(s) of that config, used to avoid registering a plugin twice. */
    pluginSources: string[];
  };
}

/** A fragment of JavaScript emitted verbatim by 	oSource. */
export class RawCode {
  constructor(readonly code: string) {}
}

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

function quote(text: string): string {
  return `'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

/** Serialises JSON-compatible data as readable JavaScript source (single quotes, bare keys). */
export function toSource(value: unknown, level = 0): string {
  const pad = '  '.repeat(level);
  const inner = '  '.repeat(level + 1);
  if (value instanceof RawCode) return value.code;
  if (typeof value === 'string') return quote(value);
  if (typeof value === 'number' || typeof value === 'boolean' || value === null)
    return String(value);
  if (value === undefined) return 'undefined';
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    const items = value.map((item) => toSource(item, level + 1));
    const oneLine = `[${items.join(', ')}]`;
    if (oneLine.length <= 72 && !oneLine.includes('\n')) return oneLine;
    return `[\n${items.map((item) => `${inner}${item},`).join('\n')}\n${pad}]`;
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).filter(
      ([, v]) => v !== undefined,
    );
    if (entries.length === 0) return '{}';
    const lines = entries.map(
      ([key, v]) =>
        `${inner}${IDENTIFIER.test(key) ? key : quote(key)}: ${toSource(v, level + 1)},`,
    );
    return `{\n${lines.join('\n')}\n${pad}}`;
  }
  throw new TypeError(`Cannot serialise value of type ${typeof value}`);
}

function importLine(name: string, from: string): string {
  return `import ${name} from ${quote(from)};`;
}

function withDotSlash(file: string): string {
  return /^(?:\.{1,2}\/|\/)/.test(file) ? file : `./${file}`;
}

/** Renders a `vitest.config.*` for the adapter's needs. The file belongs to the user once written. */
export function renderVitestConfig(
  spec: RunnerConfigSpec,
  options: RenderConfigOptions,
): RenderedConfig {
  const { config, typescript } = options;
  const useDefaults = config.exclude.length > 0;
  const imports = [
    `import { ${useDefaults ? 'configDefaults, ' : ''}defineConfig } from 'vitest/config';`,
  ];
  const seen = new Set<string>();
  for (const plugin of spec.plugins) {
    if (seen.has(plugin.importName)) continue;
    seen.add(plugin.importName);
    imports.push(importLine(plugin.importName, plugin.from));
  }

  const test: Record<string, unknown> = {
    environment: spec.environment,
    globals: spec.globals,
  };
  if (spec.setupFiles.length > 0) test['setupFiles'] = spec.setupFiles.map(withDotSlash);
  if (config.include.length > 0) test['include'] = config.include;
  Object.assign(test, spec.vitestTest ?? {});
  if (useDefaults) {
    test['exclude'] = new RawCode(
      `[...configDefaults.exclude, ${config.exclude.map((glob) => quote(glob)).join(', ')}]`,
    );
  }
  const testSource = toSource(test, 1);

  const vite = options.viteConfig;
  if (vite) {
    // Reuse the project's Vite configuration (aliases, plugins, define) and layer the test options on top.
    const specifier = /\.[cm]?tsx?$/.test(vite.file)
      ? vite.file.replace(/\.[cm]?tsx?$/, '')
      : vite.file;
    const missing = spec.plugins.filter(
      (plugin) => !vite.pluginSources.some((source) => source.includes(plugin.from)),
    );
    const importLines = [
      `import { ${useDefaults ? 'configDefaults, ' : ''}defineConfig, mergeConfig } from 'vitest/config';`,
      ...[...new Map(missing.map((plugin) => [plugin.importName, plugin])).values()].map((plugin) =>
        importLine(plugin.importName, plugin.from),
      ),
    ];
    const plugins =
      missing.length > 0 ? `\n    plugins: [${missing.map((p) => p.call).join(', ')}],` : '';
    const content = `${importLines.join('\n')}
import viteConfig from './${specifier}';

export default defineConfig((env) =>
  mergeConfig(typeof viteConfig === 'function' ? viteConfig(env) : viteConfig, {${plugins}
    test: ${toSource(test, 2)},
  }),
);
`;
    return { fileName: `vitest.config.${typescript ? 'ts' : 'mjs'}`, content, runner: 'vitest' };
  }

  const pluginLine =
    spec.plugins.length > 0 ? `  plugins: [${spec.plugins.map((p) => p.call).join(', ')}],\n` : '';
  const content = `${imports.join('\n')}

export default defineConfig({
${pluginLine}  test: ${testSource},
});
`;
  return { fileName: `vitest.config.${typescript ? 'ts' : 'mjs'}`, content, runner: 'vitest' };
}

/** Renders a CommonJS `jest.config.cjs`. TypeScript projects use ts-jest. */
export function renderJestConfig(
  spec: RunnerConfigSpec,
  options: RenderConfigOptions,
): RenderedConfig {
  const { config, typescript } = options;
  const jest: Record<string, unknown> = {};
  if (typescript) jest['preset'] = 'ts-jest';
  jest['testEnvironment'] = spec.environment === 'jsdom' ? 'jsdom' : 'node';
  if (spec.setupFiles.length > 0)
    jest['setupFilesAfterEnv'] = spec.setupFiles.map(
      (file) => `<rootDir>/${file.replace(/^\.\//, '')}`,
    );
  if (config.include.length > 0)
    jest['testMatch'] = config.include.map((glob) => `<rootDir>/${glob.replace(/^\.\//, '')}`);
  if (config.exclude.length > 0)
    jest['testPathIgnorePatterns'] = [
      '/node_modules/',
      ...config.exclude.map((glob) => `<rootDir>/${glob.replace(/^\.\//, '')}`),
    ];
  const content = `/** @type {import('jest').Config} */
module.exports = ${toSource(jest, 0)};
`;
  return { fileName: 'jest.config.cjs', content, runner: 'jest' };
}

export function renderRunnerConfig(
  runner: RunnerId,
  spec: RunnerConfigSpec,
  options: RenderConfigOptions,
): RenderedConfig {
  return runner === 'vitest' ? renderVitestConfig(spec, options) : renderJestConfig(spec, options);
}
