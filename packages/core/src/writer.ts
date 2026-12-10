import path from 'node:path';
import { SecurityError } from './errors.js';
import type { ProjectFileSystem } from './fs.js';
import { isInside, relativeTo, resolveInside } from './paths.js';

export type WriteStatus =
  'created' | 'overwritten' | 'skipped-exists' | 'would-create' | 'would-overwrite';

export interface WriteResult {
  /** Absolute path. */
  path: string;
  /** Project-relative POSIX path. */
  relPath: string;
  status: WriteStatus;
}

export interface WriterOptions {
  rootDir: string;
  fs: ProjectFileSystem;
  /** When true nothing is written; results describe what would happen. */
  dryRun?: boolean;
}

/**
 * The only component that writes user files. It guarantees that:
 *  - every target stays inside the project root (including through symlinks),
 *  - existing files are never replaced unless `overwrite` is explicitly requested,
 *  - the outcome of every operation is reported to the caller.
 */
export class SafeWriter {
  readonly rootDir: string;
  private readonly fs: ProjectFileSystem;
  private readonly dryRun: boolean;
  private rootReal: string | undefined;

  constructor(options: WriterOptions) {
    this.rootDir = path.resolve(options.rootDir);
    this.fs = options.fs;
    this.dryRun = options.dryRun ?? false;
  }

  async write(
    target: string,
    content: string,
    options: { overwrite?: boolean } = {},
  ): Promise<WriteResult> {
    const absolute = resolveInside(this.rootDir, target, 'output path');
    await this.assertNoSymlinkEscape(absolute);
    const relPath = relativeTo(this.rootDir, absolute);
    const exists = await this.fs.exists(absolute);

    if (exists && !options.overwrite) {
      return { path: absolute, relPath, status: 'skipped-exists' };
    }
    if (exists && (await this.fs.isDirectory(absolute))) {
      throw new SecurityError(`Refusing to overwrite directory "${relPath}" with a file.`);
    }
    if (this.dryRun) {
      return { path: absolute, relPath, status: exists ? 'would-overwrite' : 'would-create' };
    }
    await this.fs.mkdir(path.dirname(absolute));
    await this.fs.writeFile(absolute, content);
    return { path: absolute, relPath, status: exists ? 'overwritten' : 'created' };
  }

  /** Deletes a path inside the project. Refuses the project root itself. */
  async remove(target: string): Promise<WriteResult> {
    const absolute = resolveInside(this.rootDir, target, 'path to remove');
    if (absolute === this.rootDir) throw new SecurityError('Refusing to remove the project root.');
    await this.assertNoSymlinkEscape(absolute);
    const relPath = relativeTo(this.rootDir, absolute);
    const exists = await this.fs.exists(absolute);
    if (!exists) return { path: absolute, relPath, status: 'skipped-exists' };
    if (this.dryRun) return { path: absolute, relPath, status: 'would-overwrite' };
    await this.fs.remove(absolute);
    return { path: absolute, relPath, status: 'overwritten' };
  }

  private async assertNoSymlinkEscape(absolute: string): Promise<void> {
    this.rootReal ??= await this.fs.realpath(this.rootDir).catch(() => this.rootDir);
    let probe = absolute;
    // Walk up to the closest existing ancestor and make sure its real location is inside the root.
    for (;;) {
      if (await this.fs.exists(probe)) {
        const real = await this.fs.realpath(probe).catch(() => probe);
        if (!isInside(this.rootReal, real)) {
          throw new SecurityError(
            `Refusing to write "${absolute}": it resolves through a symlink outside the project.`,
          );
        }
        return;
      }
      const parent = path.dirname(probe);
      if (parent === probe) return;
      probe = parent;
    }
  }
}
