import path from 'node:path';
import { nodeFs, type ProjectFileSystem } from './fs.js';
import {
  collectDependencies,
  detectPackageManager,
  readPackageJson,
  resolveInstalledVersion,
  type DependencyInfo,
  type PackageJson,
  type PackageManager,
} from './package-json.js';

export const SOURCE_EXTENSIONS = [
  'js',
  'jsx',
  'ts',
  'tsx',
  'mjs',
  'cjs',
  'mts',
  'cts',
  'vue',
] as const;
export const SOURCE_GLOB = `**/*.{${SOURCE_EXTENSIONS.join(',')}}`;
const TEST_FILE = /(?:\.(?:test|spec)\.[cm]?[jt]sx?$)|(?:(?:^|\/)__tests__\/)/;

export function isTestFile(relPath: string): boolean {
  return TEST_FILE.test(relPath);
}

export interface LanguageInfo {
  typescript: boolean;
  javascript: boolean;
  /** The language used for generated files. */
  primary: 'typescript' | 'javascript';
  evidence: string[];
}

export interface WorkspacePackage {
  name: string;
  /** POSIX path relative to the repository root. */
  dir: string;
}

export interface WorkspaceInfo {
  isMonorepo: boolean;
  tool: 'npm' | 'yarn' | 'pnpm' | 'none';
  patterns: string[];
  packages: WorkspacePackage[];
}

export interface SourceSample {
  path: string;
  content: string;
}

export interface ProjectSnapshot {
  rootDir: string;
  fs: ProjectFileSystem;
  packageJson: PackageJson | undefined;
  dependencies: Map<string, DependencyInfo>;
  /** Names of the files and directories in the project root. */
  rootEntries: string[];
  /** Project-relative POSIX paths of source files (tests included), capped by `maxFiles`. */
  sourceFiles: string[];
  language: LanguageInfo;
  packageManager: PackageManager;
  workspace: WorkspaceInfo;
  hasDependency(name: string): boolean;
  hasRootFile(...names: string[]): boolean;
  /** Reads a project-relative file. */
  readFile(relPath: string): Promise<string | undefined>;
  /** Reads up to `limit` non-test source files (cached). Used for source-based detection hints. */
  sampleSources(limit?: number): Promise<SourceSample[]>;
}

export interface ScanOptions {
  fs?: ProjectFileSystem;
  /** Upper bound on the number of files enumerated, to keep huge repositories fast. */
  maxFiles?: number;
}

function detectLanguage(
  files: string[],
  deps: Map<string, DependencyInfo>,
  rootEntries: string[],
): LanguageInfo {
  const evidence: string[] = [];
  const tsFiles = files.filter((f) => /\.(?:[cm]?ts|tsx)$/.test(f) && !f.endsWith('.d.ts')).length;
  const jsFiles = files.filter((f) => /\.(?:[cm]?js|jsx)$/.test(f)).length;
  const hasTsconfig = rootEntries.some((e) => /^tsconfig(\..+)?\.json$/.test(e));
  if (hasTsconfig) evidence.push('tsconfig.json present');
  if (deps.has('typescript')) evidence.push('typescript dependency');
  if (tsFiles > 0) evidence.push(`${tsFiles} TypeScript file(s)`);
  if (jsFiles > 0) evidence.push(`${jsFiles} JavaScript file(s)`);
  const typescript = hasTsconfig || deps.has('typescript') || tsFiles > 0;
  const javascript = jsFiles > 0 || !typescript;
  return {
    typescript,
    javascript,
    primary: typescript && (hasTsconfig || tsFiles >= jsFiles) ? 'typescript' : 'javascript',
    evidence,
  };
}

function parsePnpmWorkspace(text: string): string[] {
  const patterns: string[] = [];
  let inPackages = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^packages\s*:/.test(line)) {
      inPackages = true;
      continue;
    }
    if (inPackages) {
      const match = /^\s*-\s*['"]?([^'"#]+?)['"]?\s*(?:#.*)?$/.exec(line);
      if (match?.[1]) patterns.push(match[1].trim());
      else if (/^\S/.test(line)) inPackages = false;
    }
  }
  return patterns;
}

async function detectWorkspace(
  fs: ProjectFileSystem,
  rootDir: string,
  pkg: PackageJson | undefined,
): Promise<WorkspaceInfo> {
  let patterns: string[] = [];
  let tool: WorkspaceInfo['tool'] = 'none';
  const declared = pkg?.workspaces;
  if (Array.isArray(declared)) patterns = declared;
  else if (declared && Array.isArray(declared.packages)) patterns = declared.packages;
  if (patterns.length > 0) {
    tool = (await fs.exists(path.join(rootDir, 'yarn.lock'))) ? 'yarn' : 'npm';
  }
  const pnpm = await fs.readFileIfExists(path.join(rootDir, 'pnpm-workspace.yaml'));
  if (pnpm !== undefined) {
    patterns = [...patterns, ...parsePnpmWorkspace(pnpm)];
    tool = 'pnpm';
  }
  const positive = patterns.filter((p) => !p.startsWith('!'));
  if (positive.length === 0) return { isMonorepo: false, tool: 'none', patterns: [], packages: [] };

  const globs = positive.map((p) => `${p.replace(/\/+$/, '')}/package.json`);
  const manifests = await fs.glob(globs, {
    cwd: rootDir,
    ignore: [
      '**/node_modules/**',
      ...patterns
        .filter((p) => p.startsWith('!'))
        .map((p) => `${p.slice(1).replace(/\/+$/, '')}/**`),
    ],
  });
  const packages: WorkspacePackage[] = [];
  for (const manifest of manifests) {
    const dir = path.posix.dirname(manifest);
    const child = await readPackageJson(fs, path.join(rootDir, dir)).catch(() => undefined);
    packages.push({ name: child?.name ?? dir, dir });
  }
  return { isMonorepo: true, tool, patterns, packages };
}

/** Builds an immutable view of the project that adapters use to detect frameworks. */
export async function scanProject(
  rootDir: string,
  options: ScanOptions = {},
): Promise<ProjectSnapshot> {
  const fs = options.fs ?? nodeFs;
  const root = path.resolve(rootDir);
  const maxFiles = options.maxFiles ?? 5000;

  const packageJson = await readPackageJson(fs, root);
  const dependencies = collectDependencies(packageJson);
  await Promise.all(
    [...dependencies.values()].map(async (dep) => {
      const installed = await resolveInstalledVersion(fs, root, dep.name);
      if (installed !== undefined) dep.installedVersion = installed;
    }),
  );
  const rootEntries = await fs.readdir(root);
  const sourceFiles = (await fs.glob(SOURCE_GLOB, { cwd: root })).slice(0, maxFiles);
  const language = detectLanguage(sourceFiles, dependencies, rootEntries);
  const packageManager = await detectPackageManager(fs, root, packageJson);
  const workspace = await detectWorkspace(fs, root, packageJson);

  let sampled: SourceSample[] | undefined;

  return {
    rootDir: root,
    fs,
    packageJson,
    dependencies,
    rootEntries,
    sourceFiles,
    language,
    packageManager,
    workspace,
    hasDependency: (name) => dependencies.has(name),
    hasRootFile: (...names) => names.some((name) => rootEntries.includes(name)),
    readFile: (relPath) => fs.readFileIfExists(path.join(root, relPath)),
    async sampleSources(limit = 80) {
      if (!sampled) {
        const candidates = sourceFiles
          .filter((f) => !isTestFile(f) && !f.endsWith('.d.ts'))
          .slice(0, limit);
        const loaded = await Promise.all(
          candidates.map(async (file) => {
            const content = await fs.readFileIfExists(path.join(root, file));
            // Skip very large files (generated bundles) to keep scanning cheap.
            return content !== undefined && content.length <= 200_000
              ? { path: file, content }
              : undefined;
          }),
        );
        sampled = loaded.filter((entry): entry is SourceSample => entry !== undefined);
      }
      return sampled;
    },
  };
}
