import path from 'node:path';
import { DEFAULT_IGNORES, globToRegExp, isInside, type ProjectFileSystem } from '@kuwasafe/core';
import type { SourceIndex } from './types.js';

const TEXT_EXTENSIONS = new Set([
  'js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'mts', 'cts', 'vue', 'svelte', 'astro',
  'json', 'jsonc', 'yaml', 'yml', 'toml', 'ini', 'env', 'properties', 'conf', 'cfg',
  'sh', 'bash', 'zsh', 'ps1', 'html', 'htm', 'ejs', 'pug', 'hbs', 'handlebars', 'graphql',
  'gql', 'sql', 'pem', 'key', 'xml', 'tf',
]); // prettier-ignore

const TEXT_NAMES = [
  /^\.env(\..+)?$/,
  /^Dockerfile(\..+)?$/,
  /^\.npmrc$/,
  /^\.yarnrc(\.yml)?$/,
  /^id_(rsa|dsa|ecdsa|ed25519)$/,
];

/** Files that are machine generated or hold integrity hashes; scanning them only produces noise. */
const NOISE = [
  '**/package-lock.json',
  '**/npm-shrinkwrap.json',
  '**/yarn.lock',
  '**/pnpm-lock.yaml',
  '**/bun.lock',
  '**/*.min.js',
  '**/*.min.css',
  '**/*.map',
  '**/*.d.ts',
  '**/.vscode/**',
  '**/.idea/**',
  '**/.kuwasafe/**',
  '**/kuwasafe-report/**',
  '**/__snapshots__/**',
];

export function isTextCandidate(relPath: string): boolean {
  const base = path.posix.basename(relPath);
  if (TEXT_NAMES.some((pattern) => pattern.test(base))) return true;
  const ext = path.posix.extname(base).slice(1).toLowerCase();
  return TEXT_EXTENSIONS.has(ext);
}

export interface SourceIndexOptions {
  rootDir: string;
  fs: ProjectFileSystem;
  /** Only these globs are scanned; empty means everything. */
  include?: string[];
  exclusions?: string[];
  maxFileSizeKb?: number;
  maxFiles?: number;
  /** Restricts the index to these project-relative files (incremental scans). */
  only?: string[];
  signal?: AbortSignal;
}

const BINARY_PROBE = 8192;

/**
 * Lists and reads the files a scan may examine. Reads only files that are in the list, so scanners
 * cannot be steered outside the project, and records everything that was skipped instead of dropping it
 * silently.
 */
export async function createSourceIndex(options: SourceIndexOptions): Promise<SourceIndex> {
  const maxBytes = (options.maxFileSizeKb ?? 1024) * 1024;
  const maxFiles = options.maxFiles ?? 20000;
  const skipped: Array<{ path: string; reason: string }> = [];
  const root = path.resolve(options.rootDir);

  const ignore = [...DEFAULT_IGNORES, ...NOISE, ...(options.exclusions ?? [])];
  const patterns = options.include && options.include.length > 0 ? options.include : ['**/*'];
  let candidates = await options.fs.glob(patterns, { cwd: root, ignore, dot: true });
  candidates = candidates.filter(isTextCandidate);

  if (options.only) {
    const wanted = new Set(options.only.map((file) => file.replace(/\\/g, '/')));
    candidates = candidates.filter((file) => wanted.has(file));
  }

  // Symlinks are not followed by the glob, and absolute escapes are impossible by construction, but make
  // the invariant explicit for anything a caller passes in.
  candidates = candidates.filter((file) => isInside(root, path.resolve(root, file)));

  let truncated = false;
  if (candidates.length > maxFiles) {
    for (const file of candidates.slice(maxFiles))
      skipped.push({ path: file, reason: `over the ${maxFiles} file limit (security.maxFiles)` });
    candidates = candidates.slice(0, maxFiles);
    truncated = true;
  }
  const files = candidates;
  const known = new Set(files);
  const cache = new Map<string, string | undefined>();
  const excludedRegexes = (options.exclusions ?? []).map(globToRegExp);

  return {
    list: () => files,
    filter: (predicate) => files.filter(predicate),
    skipped: () => skipped,
    truncated: () => truncated,
    async read(relPath) {
      if (!known.has(relPath)) return undefined;
      if (cache.has(relPath)) return cache.get(relPath);
      if (options.signal?.aborted) return undefined;
      if (excludedRegexes.some((re) => re.test(relPath))) return undefined;
      let text: string | undefined;
      try {
        text = await options.fs.readFileIfExists(path.join(root, relPath));
      } catch (error) {
        skipped.push({ path: relPath, reason: `unreadable: ${(error as Error).message}` });
        cache.set(relPath, undefined);
        return undefined;
      }
      if (text !== undefined) {
        if (Buffer.byteLength(text, 'utf8') > maxBytes) {
          skipped.push({
            path: relPath,
            reason: `larger than ${options.maxFileSizeKb ?? 1024} KB (security.maxFileSizeKb)`,
          });
          text = undefined;
        } else if (text.slice(0, BINARY_PROBE).includes('\0')) {
          skipped.push({ path: relPath, reason: 'binary content' });
          text = undefined;
        } else if (looksMinified(relPath, text)) {
          skipped.push({ path: relPath, reason: 'minified or generated bundle' });
          text = undefined;
        }
      }
      cache.set(relPath, text);
      return text;
    },
  };
}

/** A very long average line means a bundle; scanning it is slow and pointless. */
function looksMinified(relPath: string, text: string): boolean {
  if (!/\.[cm]?[jt]sx?$/.test(relPath) || text.length < 20_000) return false;
  const lines = text.split('\n').length;
  return text.length / lines > 1000;
}
