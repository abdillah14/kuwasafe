import path from 'node:path';
import type { ProjectFileSystem } from '@kuwasafe/core';
import type { ProjectFacts } from './types.js';

interface Manifest {
  name?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  workspaces?: string[] | { packages?: string[] };
}

async function readManifest(fs: ProjectFileSystem, file: string): Promise<Manifest | undefined> {
  const text = await fs.readFileIfExists(file);
  if (text === undefined) return undefined;
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null ? (parsed as Manifest) : undefined;
  } catch {
    return undefined;
  }
}

const FRAMEWORK_MARKERS: Array<[string, string[]]> = [
  ['express', ['express']],
  ['nest', ['@nestjs/core', '@nestjs/common']],
  ['next', ['next']],
  ['react', ['react', 'react-dom']],
  ['vue', ['vue', 'nuxt']],
];

/** Reads the root and workspace manifests. Never throws on malformed files; it just knows less. */
export async function collectProjectFacts(
  fs: ProjectFileSystem,
  rootDir: string,
): Promise<ProjectFacts> {
  const root = await readManifest(fs, path.join(rootDir, 'package.json'));
  const dependencies = new Map<string, string>();
  const runtimeDependencies = new Set<string>();
  const workspaces: Array<{ name: string; dir: string }> = [];

  const absorb = (manifest: Manifest): void => {
    for (const section of ['dependencies', 'optionalDependencies', 'peerDependencies'] as const) {
      for (const [name, range] of Object.entries(manifest[section] ?? {})) {
        dependencies.set(name, range);
        if (section !== 'peerDependencies') runtimeDependencies.add(name);
      }
    }
    for (const [name, range] of Object.entries(manifest.devDependencies ?? {})) {
      if (!dependencies.has(name)) dependencies.set(name, range);
    }
  };

  if (root) {
    absorb(root);
    const patterns = Array.isArray(root.workspaces)
      ? root.workspaces
      : (root.workspaces?.packages ?? []);
    const safePatterns = patterns.filter(
      (pattern) =>
        typeof pattern === 'string' && !pattern.startsWith('!') && !pattern.includes('..'),
    );
    if (safePatterns.length > 0) {
      const manifests = await fs.glob(
        safePatterns.map((pattern) => `${pattern.replace(/\/+$/, '')}/package.json`),
        { cwd: rootDir },
      );
      for (const relative of manifests) {
        const manifest = await readManifest(fs, path.join(rootDir, relative));
        if (!manifest) continue;
        absorb(manifest);
        workspaces.push({
          name: manifest.name ?? path.posix.dirname(relative),
          dir: path.posix.dirname(relative),
        });
      }
    }
  }

  const frameworks = ['node'];
  for (const [id, markers] of FRAMEWORK_MARKERS) {
    if (markers.some((marker) => dependencies.has(marker))) frameworks.push(id);
  }
  const packageManager = (await fs.exists(path.join(rootDir, 'pnpm-lock.yaml')))
    ? 'pnpm'
    : (await fs.exists(path.join(rootDir, 'yarn.lock')))
      ? 'yarn'
      : 'npm';
  return { frameworks, dependencies, runtimeDependencies, workspaces, packageManager };
}
