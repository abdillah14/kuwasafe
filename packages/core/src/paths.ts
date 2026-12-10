import path from 'node:path';
import { SecurityError } from './errors.js';

/** Converts a path to forward slashes so output is identical on every platform. */
export function toPosix(value: string): string {
  return value.split(path.sep).join('/').replace(/\\/g, '/');
}

/** True when `target` is `root` itself or located below it (lexical check). */
export function isInside(root: string, target: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  if (relative === '') return true;
  return !relative.startsWith('..') && !path.isAbsolute(relative);
}

/**
 * Resolves `candidate` against `root` and guarantees the result stays inside `root`.
 * Absolute candidates are accepted only if they already point inside `root`.
 */
export function resolveInside(root: string, candidate: string, label = 'path'): string {
  if (candidate.includes('\0')) {
    throw new SecurityError(`Refusing to use ${label} containing a NUL character.`);
  }
  const resolved = path.resolve(root, candidate);
  if (!isInside(root, resolved)) {
    throw new SecurityError(
      `Refusing to use ${label} "${candidate}": it resolves outside of the project directory.`,
      {
        hint: `Project root: ${path.resolve(root)}`,
      },
    );
  }
  return resolved;
}

/** Returns a project-relative POSIX path for an absolute path inside `root`. */
export function relativeTo(root: string, absolute: string): string {
  return toPosix(path.relative(root, absolute));
}

/** Escapes a string for safe use inside a RegExp. */
export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
