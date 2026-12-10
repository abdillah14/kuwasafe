import path from 'node:path';
import semver from 'semver';
import { UsageError } from './errors.js';
import type { ProjectFileSystem } from './fs.js';

export interface PackageJson {
  name?: string;
  version?: string;
  type?: string;
  main?: string;
  bin?: string | Record<string, string>;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  workspaces?: string[] | { packages?: string[] };
  engines?: Record<string, string>;
  packageManager?: string;
  [key: string]: unknown;
}

export type DependencySection =
  'dependencies' | 'devDependencies' | 'peerDependencies' | 'optionalDependencies';

export interface DependencyInfo {
  name: string;
  /** Declared range, e.g. `^18.2.0`. */
  range: string;
  sections: DependencySection[];
  /** Version found in node_modules, when installed. */
  installedVersion?: string;
}

const SECTIONS: DependencySection[] = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
];

export async function readPackageJson(
  fs: ProjectFileSystem,
  dir: string,
): Promise<PackageJson | undefined> {
  const text = await fs.readFileIfExists(path.join(dir, 'package.json'));
  if (text === undefined) return undefined;
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error('package.json must contain a JSON object');
    }
    return parsed as PackageJson;
  } catch (error) {
    throw new UsageError(
      `Could not parse ${path.join(dir, 'package.json')}: ${(error as Error).message}`,
      {
        hint: 'Fix the JSON syntax in package.json and try again.',
      },
    );
  }
}

/** Merges every dependency section of a package.json into a single lookup. */
export function collectDependencies(pkg: PackageJson | undefined): Map<string, DependencyInfo> {
  const result = new Map<string, DependencyInfo>();
  if (!pkg) return result;
  for (const section of SECTIONS) {
    const entries = pkg[section];
    if (!entries || typeof entries !== 'object') continue;
    for (const [name, range] of Object.entries(entries)) {
      const existing = result.get(name);
      if (existing) existing.sections.push(section);
      else result.set(name, { name, range: String(range), sections: [section] });
    }
  }
  return result;
}

/** Finds installed versions by walking up `node_modules` directories from `dir`. */
export async function resolveInstalledVersion(
  fs: ProjectFileSystem,
  dir: string,
  name: string,
): Promise<string | undefined> {
  let current = path.resolve(dir);
  for (;;) {
    const text = await fs.readFileIfExists(
      path.join(current, 'node_modules', ...name.split('/'), 'package.json'),
    );
    if (text !== undefined) {
      try {
        const version = (JSON.parse(text) as { version?: unknown }).version;
        return typeof version === 'string' ? version : undefined;
      } catch {
        return undefined;
      }
    }
    const parent = path.dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}

export type PackageManager = 'npm' | 'pnpm' | 'yarn' | 'bun';

const LOCKFILES: Array<[string, PackageManager]> = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['bun.lockb', 'bun'],
  ['bun.lock', 'bun'],
  ['package-lock.json', 'npm'],
  ['npm-shrinkwrap.json', 'npm'],
];

export async function detectPackageManager(
  fs: ProjectFileSystem,
  rootDir: string,
  pkg?: PackageJson,
): Promise<PackageManager> {
  const declared = pkg?.packageManager?.split('@')[0];
  if (declared === 'npm' || declared === 'pnpm' || declared === 'yarn' || declared === 'bun')
    return declared;
  let current = path.resolve(rootDir);
  for (;;) {
    for (const [file, manager] of LOCKFILES) {
      if (await fs.exists(path.join(current, file))) return manager;
    }
    const parent = path.dirname(current);
    if (parent === current) return 'npm';
    current = parent;
  }
}

const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/;

/** Validates a package name and range so they can be passed safely to a package manager. */
export function validateDependencySpec(name: string, range: string): void {
  if (!PACKAGE_NAME.test(name) || name.length > 214) {
    throw new UsageError(`Invalid package name "${name}".`);
  }
  if (semver.validRange(range) === null && !/^(latest|next)$/.test(range)) {
    throw new UsageError(`Invalid version range "${range}" for package "${name}".`);
  }
}

export interface InstallCommand {
  command: string;
  args: string[];
}

/** Builds (but does not run) the command that installs `specs` as dev dependencies. */
export function buildInstallCommand(
  manager: PackageManager,
  specs: Array<{ name: string; range: string }>,
): InstallCommand {
  for (const spec of specs) validateDependencySpec(spec.name, spec.range);
  const packages = specs.map((spec) => `${spec.name}@${spec.range}`);
  switch (manager) {
    case 'npm':
      return { command: 'npm', args: ['install', '--save-dev', ...packages] };
    case 'pnpm':
      return { command: 'pnpm', args: ['add', '--save-dev', ...packages] };
    case 'yarn':
      return { command: 'yarn', args: ['add', '--dev', ...packages] };
    case 'bun':
      return { command: 'bun', args: ['add', '--dev', ...packages] };
  }
}

export function formatCommand(command: InstallCommand): string {
  return [
    command.command,
    ...command.args.map((arg) => (/[\s"'<>|&*]/.test(arg) ? JSON.stringify(arg) : arg)),
  ].join(' ');
}

/** Returns the numeric version of a range's minimum (e.g. `^18.2.0` -> `18.2.0`), if any. */
export function minVersionOf(range: string): string | undefined {
  return semver.minVersion(range)?.version;
}
