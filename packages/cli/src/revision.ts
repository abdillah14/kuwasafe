import { createHash } from 'node:crypto';
import path from 'node:path';
import type { CommandExecutor, ProjectFileSystem } from '@kuwasafe/core';

/** Largest amount of uncommitted change that is fingerprinted; beyond it the revision is unknown. */
const MAX_UNTRACKED_FILES = 200;
const MAX_UNTRACKED_BYTES = 1024 * 1024;

export interface RevisionOptions {
  exec: CommandExecutor;
  fs: ProjectFileSystem;
  rootDir: string;
  /** Project-relative folders that kuwasafe itself writes to; changes there must not alter the revision. */
  ignore?: readonly string[];
  signal?: AbortSignal;
}

/**
 * A fingerprint of the code under test: the git HEAD commit, plus a hash of everything uncommitted
 * (tracked changes and untracked files). Two runs with the same fingerprint tested identical code, which
 * is what lets kuwasafe call a test that passed once and failed once "flaky" instead of "fixed".
 *
 * Read-only: it runs `git rev-parse`, `git diff` and `git ls-files` (never a shell) and reads files.
 * Returns `undefined` when this is not a git repository, git is missing, or the working tree is too large
 * to fingerprint cheaply; the history then falls back to the weaker "suspected" evidence.
 */
export async function codeRevision(options: RevisionOptions): Promise<string | undefined> {
  const run = async (args: string[]): Promise<string | undefined> => {
    try {
      const result = await options.exec({
        command: 'git',
        args,
        cwd: options.rootDir,
        stdio: 'pipe',
        env: { GIT_OPTIONAL_LOCKS: '0' },
        timeoutMs: 20_000,
        ...(options.signal ? { signal: options.signal } : {}),
      });
      return result.exitCode === 0 ? result.stdout : undefined;
    } catch {
      return undefined;
    }
  };

  const head = (await run(['rev-parse', '--verify', 'HEAD']))?.trim();
  if (!head || !/^[0-9a-f]{7,64}$/.test(head)) return undefined;

  const exclude = (options.ignore ?? [])
    .filter((entry) => entry.length > 0 && !/[\0:*?[\]\\]/.test(entry))
    .map((entry) => `:(exclude)${entry.replace(/\/+$/, '')}`);
  const scope = ['--', '.', ...exclude];

  const diff = await run(['diff', 'HEAD', '--no-color', '--no-ext-diff', '--binary', ...scope]);
  const untrackedList = await run(['ls-files', '--others', '--exclude-standard', '-z', ...scope]);
  if (diff === undefined || untrackedList === undefined) return undefined;

  const untracked = untrackedList.split('\0').filter(Boolean).sort();
  if (untracked.length > MAX_UNTRACKED_FILES) return undefined;

  const hash = createHash('sha256');
  hash.update(diff);
  for (const relative of untracked) {
    const content = await options.fs.readFileIfExists(path.join(options.rootDir, relative));
    if (content === undefined) continue;
    if (content.length > MAX_UNTRACKED_BYTES) return undefined;
    hash.update(`\0${relative}\0`);
    hash.update(content);
  }
  const clean = diff.length === 0 && untracked.length === 0;
  const short = head.slice(0, 12);
  return clean ? short : `${short}+${hash.digest('hex').slice(0, 10)}`;
}
