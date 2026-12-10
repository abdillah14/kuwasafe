import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { z } from 'zod';
import { configSchema, type KuwasafeConfig, type KuwasafeUserConfig } from './schema.js';

/** Config file names, in lookup priority order. */
export const CONFIG_FILE_NAMES = [
  'kuwasafe.config.ts',
  'kuwasafe.config.mts',
  'kuwasafe.config.js',
  'kuwasafe.config.mjs',
  'kuwasafe.config.cjs',
  'kuwasafe.config.json',
] as const;

export interface ConfigIssue {
  path: string;
  message: string;
}

/** Thrown when a configuration file cannot be loaded or fails validation. */
export class ConfigError extends Error {
  readonly code = 'CONFIG_INVALID';
  readonly exitCode = 2;
  readonly issues: ConfigIssue[];
  readonly hint?: string;
  readonly filePath?: string;

  constructor(
    message: string,
    options: { issues?: ConfigIssue[]; hint?: string; filePath?: string; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'ConfigError';
    this.issues = options.issues ?? [];
    if (options.hint !== undefined) this.hint = options.hint;
    if (options.filePath !== undefined) this.filePath = options.filePath;
  }
}

export type ConfigSource = 'file' | 'package.json' | 'defaults';

export interface LoadedConfig {
  config: KuwasafeConfig;
  /** Absolute path of the file the configuration was read from, when there is one. */
  filePath?: string;
  source: ConfigSource;
  /** The unvalidated user-provided object (empty when the defaults were used). */
  raw: KuwasafeUserConfig;
}

export { defineConfig } from './define.js';

function formatIssues(error: z.ZodError): ConfigIssue[] {
  return error.issues.map((issue) => ({
    path: issue.path.map(String).join('.') || '(root)',
    message: issue.message,
  }));
}

/** Validates an arbitrary value and applies every default. */
export function parseConfig(input: unknown, origin = 'configuration'): KuwasafeConfig {
  const result = configSchema.safeParse(input ?? {});
  if (result.success) return result.data;
  const issues = formatIssues(result.error);
  const details = issues.map((issue) => `  - ${issue.path}: ${issue.message}`).join('\n');
  throw new ConfigError(`Invalid ${origin}:\n${details}`, {
    issues,
    hint: 'Run "kuwasafe config --schema" for the list of supported options.',
  });
}

/** Finds the first supported config file in `rootDir`. */
export function findConfigFile(rootDir: string): string | undefined {
  for (const name of CONFIG_FILE_NAMES) {
    const candidate = path.join(rootDir, name);
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return undefined;
}

async function importConfigModule(
  filePath: string,
  aliases: Record<string, string>,
): Promise<unknown> {
  const { createJiti } = await import('jiti');
  const jiti = createJiti(pathToFileURL(filePath).href, {
    interopDefault: true,
    moduleCache: false,
    fsCache: false,
    alias: aliases,
  });
  const loaded: unknown = await jiti.import(filePath, { default: true });
  return loaded;
}

async function readConfigFile(filePath: string, aliases: Record<string, string>): Promise<unknown> {
  if (filePath.endsWith('.json')) {
    try {
      return JSON.parse(readFileSync(filePath, 'utf8')) as unknown;
    } catch (error) {
      throw new ConfigError(
        `Could not parse ${path.basename(filePath)} as JSON: ${(error as Error).message}`,
        {
          filePath,
          cause: error,
        },
      );
    }
  }
  try {
    const loaded = await importConfigModule(filePath, aliases);
    // Support `export default () => config` as well as plain objects.
    return typeof loaded === 'function' ? (loaded as () => unknown)() : loaded;
  } catch (error) {
    throw new ConfigError(
      `Failed to load ${path.basename(filePath)}: ${(error as Error).message}`,
      {
        filePath,
        hint: 'Check the file for syntax errors and make sure its imports can be resolved.',
        cause: error,
      },
    );
  }
}

function readPackageJsonConfig(rootDir: string): unknown {
  const file = path.join(rootDir, 'package.json');
  if (!existsSync(file)) return undefined;
  try {
    const pkg = JSON.parse(readFileSync(file, 'utf8')) as { kuwasafe?: unknown };
    return pkg.kuwasafe;
  } catch {
    return undefined;
  }
}

export interface LoadConfigOptions {
  /** Explicit config file path (absolute or relative to `rootDir`). */
  configPath?: string;
  /** Values that take precedence over the file (e.g. CLI flags). */
  overrides?: KuwasafeUserConfig;
  /** Module aliases applied while loading TS/JS config files (e.g. `kuwasafe-js` → the running module). */
  aliases?: Record<string, string>;
}

/** Recursively merges plain objects; arrays and primitives in `override` replace `base`. */
export function deepMerge<T extends Record<string, unknown>>(
  base: T,
  override: Record<string, unknown>,
): T {
  const result: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(override)) {
    if (value === undefined) continue;
    const existing = result[key];
    if (isPlainObject(existing) && isPlainObject(value)) {
      result[key] = deepMerge(existing, value);
    } else {
      result[key] = value;
    }
  }
  return result as T;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Loads, merges and validates the configuration for the project in `rootDir`.
 * Missing configuration is not an error: defaults are returned.
 */
export async function loadConfig(
  rootDir: string,
  options: LoadConfigOptions = {},
): Promise<LoadedConfig> {
  let filePath: string | undefined;
  let source: ConfigSource = 'defaults';
  let raw: unknown = {};

  if (options.configPath) {
    filePath = path.resolve(rootDir, options.configPath);
    if (!existsSync(filePath)) {
      throw new ConfigError(`Config file not found: ${filePath}`, { filePath });
    }
    raw = await readConfigFile(filePath, options.aliases ?? {});
    source = 'file';
  } else {
    filePath = findConfigFile(rootDir);
    if (filePath) {
      raw = await readConfigFile(filePath, options.aliases ?? {});
      source = 'file';
    } else {
      const fromPackageJson = readPackageJsonConfig(rootDir);
      if (fromPackageJson !== undefined) {
        raw = fromPackageJson;
        source = 'package.json';
      }
    }
  }

  if (!isPlainObject(raw)) {
    throw new ConfigError(
      `${filePath ? path.basename(filePath) : 'The configuration'} must export an object (use defineConfig({ ... })).`,
      filePath === undefined ? {} : { filePath },
    );
  }

  const merged = options.overrides
    ? deepMerge(raw, options.overrides as Record<string, unknown>)
    : raw;
  const config = parseConfig(merged, filePath ? path.basename(filePath) : 'configuration');
  const loaded: LoadedConfig = { config, source, raw: raw as KuwasafeUserConfig };
  if (filePath !== undefined && source === 'file') loaded.filePath = filePath;
  return loaded;
}

/** Serialises a (partial) user config into the source text of a config file. */
export function renderConfigFile(config: KuwasafeUserConfig): string {
  return `import { defineConfig } from 'kuwasafe-js';\n\nexport default defineConfig(${toSource(config, 0)});\n`;
}

function quote(value: string): string {
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`;
}

function toSource(value: unknown, depth: number): string {
  const pad = '  '.repeat(depth + 1);
  const closePad = '  '.repeat(depth);
  if (typeof value === 'string') return quote(value);
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    const items = value.map((item) => toSource(item, depth + 1));
    const inline = `[${items.join(', ')}]`;
    if (inline.length <= 80 && !inline.includes('\n')) return inline;
    return `[\n${items.map((item) => `${pad}${item}`).join(',\n')},\n${closePad}]`;
  }
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    if (entries.length === 0) return '{}';
    const lines = entries.map(([key, v]) => {
      const name = /^[A-Za-z_$][\w$]*$/.test(key) ? key : quote(key);
      return `${pad}${name}: ${toSource(v, depth + 1)}`;
    });
    return `{\n${lines.join(',\n')},\n${closePad}}`;
  }
  return String(value);
}

export function configToJson(config: KuwasafeConfig): string {
  return JSON.stringify(config, null, 2);
}
