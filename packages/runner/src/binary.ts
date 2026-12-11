import path from 'node:path';
import type { ProjectFileSystem } from '@kuwasafe/core';
import { DependencyError, nodeFs } from '@kuwasafe/core';

export type RunnerPackage = 'vitest' | 'jest' | '@playwright/test';

export interface RunnerBinary {
  /** Executable to spawn: the current Node.js binary, so no shell or `.cmd` shim is involved. */
  command: string;
  /** The package's JavaScript entry script, followed by nothing else. */
  scriptArgs: string[];
  version: string;
  packageDir: string;
}

const INSTALL_HINT: Record<RunnerPackage, string> = {
  vitest: 'npm install --save-dev vitest',
  jest: 'npm install --save-dev jest',
  '@playwright/test': 'npm install --save-dev @playwright/test',
};

const BIN_NAME: Record<RunnerPackage, string> = {
  vitest: 'vitest',
  jest: 'jest',
  '@playwright/test': 'playwright',
};

interface PackageManifest {
  version?: string;
  bin?: string | Record<string, string>;
  engines?: { node?: string };
}

/** Walks up from `rootDir` looking for `node_modules/<name>`, the same way Node resolves packages. */
export async function findInstalledPackage(
  rootDir: string,
  name: string,
  fs: ProjectFileSystem = nodeFs,
): Promise<{ dir: string; manifest: PackageManifest } | undefined> {
  let current = path.resolve(rootDir);
  for (;;) {
    const dir = path.join(current, 'node_modules', ...name.split('/'));
    const raw = await fs.readFileIfExists(path.join(dir, 'package.json'));
    if (raw !== undefined) {
      try {
        return { dir, manifest: JSON.parse(raw) as PackageManifest };
      } catch {
        return undefined;
      }
    }
    const parent = path.dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}

/** Locates a runner installed in the project and returns how to execute it without a shell. */
export async function resolveRunnerBinary(
  rootDir: string,
  runner: RunnerPackage,
  fs: ProjectFileSystem = nodeFs,
): Promise<RunnerBinary> {
  const found = await findInstalledPackage(rootDir, runner, fs);
  if (!found) {
    throw new DependencyError(`${runner} is not installed in this project.`, {
      hint: `Install it with: ${INSTALL_HINT[runner]}  (or run "kuwasafe init")`,
    });
  }
  const { bin } = found.manifest;
  const relative = typeof bin === 'string' ? bin : bin?.[BIN_NAME[runner]];
  if (!relative) {
    throw new DependencyError(
      `${runner} does not declare an executable (bin) in its package.json.`,
      {
        hint: 'Reinstall the package with npm install.',
      },
    );
  }
  const script = path.resolve(found.dir, relative);
  if (!(await fs.exists(script))) {
    throw new DependencyError(`The ${runner} executable was not found at ${script}.`, {
      hint: 'Reinstall dependencies with npm install.',
    });
  }
  return {
    command: process.execPath,
    scriptArgs: [script],
    version: found.manifest.version ?? 'unknown',
    packageDir: found.dir,
  };
}
