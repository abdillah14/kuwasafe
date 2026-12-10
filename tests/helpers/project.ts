import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCliContext, run, type CliContext } from '@kuwasafe/cli';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * Temp projects live inside the repository so that Node resolution finds the repo's devDependencies
 * (vitest, jest, testing libraries) exactly like a real project with those packages installed.
 */
const SCRATCH_ROOT = path.join(REPO_ROOT, '.tmp-tests');

export interface TempProject {
  dir: string;
  write(relPath: string, content: string | object): void;
  cleanup(): void;
}

export function createTempProject(files: Record<string, string | object> = {}): TempProject {
  mkdirSync(SCRATCH_ROOT, { recursive: true });
  const dir = mkdtempSync(path.join(SCRATCH_ROOT, 'p-'));
  const project: TempProject = {
    dir,
    write(relPath, content) {
      const target = path.join(dir, relPath);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(
        target,
        typeof content === 'string' ? content : `${JSON.stringify(content, null, 2)}\n`,
      );
    },
    cleanup() {
      rmSync(dir, { recursive: true, force: true });
    },
  };
  for (const [file, content] of Object.entries(files)) project.write(file, content);
  return project;
}

export interface CliRun {
  code: number;
  stdout: string;
  stderr: string;
  ctx: CliContext;
}

/** Runs the CLI in-process with captured output and a non-interactive terminal. */
export async function runCli(
  argv: string[],
  cwd: string,
  overrides: Partial<CliContext> = {},
): Promise<CliRun> {
  const out: string[] = [];
  const err: string[] = [];
  const ctx = createCliContext({
    cwd,
    env: { ...process.env, NO_COLOR: '1', CI: '1' },
    interactive: false,
    // In production the bundled `kuwasafe-js` module itself plays this role.
    selfModule: path.join(REPO_ROOT, 'packages', 'config', 'src', 'index.ts'),
    out: (text = '') => void out.push(text),
    err: (text = '') => void err.push(text),
    ...overrides,
  });
  const code = await run(argv, ctx);
  const strip = (text: string): string => text.replace(/\u001B\[[0-9;]*m/g, '');
  return { code, stdout: strip(out.join('\n')), stderr: strip(err.join('\n')), ctx };
}
