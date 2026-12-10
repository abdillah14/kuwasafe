import { promises as fsp, realpath as realpathCallback } from 'node:fs';
import path from 'node:path';
import { escapeRegExp, toPosix } from './paths.js';

export interface GlobOptions {
  cwd: string;
  ignore?: string[];
  dot?: boolean;
}

/** Filesystem abstraction injected into the engine so every module can be tested in isolation. */
export interface ProjectFileSystem {
  readFile(file: string): Promise<string>;
  readFileIfExists(file: string): Promise<string | undefined>;
  writeFile(file: string, content: string): Promise<void>;
  mkdir(dir: string): Promise<void>;
  exists(target: string): Promise<boolean>;
  isDirectory(target: string): Promise<boolean>;
  readdir(dir: string): Promise<string[]>;
  remove(target: string): Promise<void>;
  realpath(target: string): Promise<string>;
  /** Returns POSIX paths relative to `options.cwd`. */
  glob(patterns: string | string[], options: GlobOptions): Promise<string[]>;
}

export const DEFAULT_IGNORES = [
  '**/node_modules/**',
  '**/.git/**',
  '**/dist/**',
  '**/build/**',
  '**/coverage/**',
  '**/.next/**',
  '**/.nuxt/**',
  '**/.kuwasafe/**',
  '**/kuwasafe-report/**',
  '**/.turbo/**',
  '**/.cache/**',
];

function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

/** The real filesystem. */
export const nodeFs: ProjectFileSystem = {
  readFile: (file) => fsp.readFile(file, 'utf8'),
  async readFileIfExists(file) {
    try {
      return await fsp.readFile(file, 'utf8');
    } catch (error) {
      if (isMissing(error)) return undefined;
      throw error;
    }
  },
  async writeFile(file, content) {
    await fsp.writeFile(file, content, 'utf8');
  },
  async mkdir(dir) {
    await fsp.mkdir(dir, { recursive: true });
  },
  async exists(target) {
    try {
      await fsp.access(target);
      return true;
    } catch {
      return false;
    }
  },
  async isDirectory(target) {
    try {
      return (await fsp.stat(target)).isDirectory();
    } catch {
      return false;
    }
  },
  async readdir(dir) {
    try {
      return await fsp.readdir(dir);
    } catch (error) {
      if (isMissing(error)) return [];
      throw error;
    }
  },
  async remove(target) {
    await fsp.rm(target, { recursive: true, force: true });
  },
  // The native implementation also expands Windows 8.3 short names (C:\\Users\\JOHNDO~1). Without it the
  // same directory can be seen under two spellings, which makes module resolution load duplicates.
  realpath: (target) =>
    new Promise((resolve, reject) => {
      realpathCallback.native(target, (error, resolved) =>
        error ? reject(error) : resolve(resolved),
      );
    }),
  async glob(patterns, options) {
    const { default: fg } = await import('fast-glob');
    const entries = await fg(patterns, {
      cwd: options.cwd,
      ignore: options.ignore ?? DEFAULT_IGNORES,
      dot: options.dot ?? false,
      onlyFiles: true,
      followSymbolicLinks: false,
      unique: true,
      suppressErrors: true,
    });
    return entries.sort();
  },
};

/** Converts a glob (supporting `**`, `*`, `?` and `{a,b}`) to a RegExp. */
export function globToRegExp(glob: string): RegExp {
  let source = '';
  let braceDepth = 0;
  for (let i = 0; i < glob.length; i += 1) {
    const char = glob[i] as string;
    if (char === '*') {
      if (glob[i + 1] === '*') {
        const followedBySlash = glob[i + 2] === '/';
        source += followedBySlash ? '(?:.*/)?' : '.*';
        i += followedBySlash ? 2 : 1;
      } else {
        source += '[^/]*';
      }
    } else if (char === '?') {
      source += '[^/]';
    } else if (char === '{') {
      braceDepth += 1;
      source += '(?:';
    } else if (char === '}' && braceDepth > 0) {
      braceDepth -= 1;
      source += ')';
    } else if (char === ',' && braceDepth > 0) {
      source += '|';
    } else {
      source += escapeRegExp(char);
    }
  }
  return new RegExp(`^${source}$`);
}

/** In-memory filesystem for unit tests. Keys are POSIX paths relative to `root`. */
export function createMemoryFs(
  files: Record<string, string>,
  root = '/project',
): ProjectFileSystem & {
  files: Map<string, string>;
} {
  const store = new Map<string, string>();
  const key = (target: string): string =>
    path.posix.normalize(toPosix(target).replace(/^[A-Za-z]:/, ''));
  const rootKey = key(root);
  for (const [name, content] of Object.entries(files))
    store.set(key(path.posix.join(rootKey, name)), content);

  const dirs = (): Set<string> => {
    const result = new Set<string>([rootKey]);
    for (const file of store.keys()) {
      let dir = path.posix.dirname(file);
      while (dir.length > 1 && !result.has(dir)) {
        result.add(dir);
        dir = path.posix.dirname(dir);
      }
    }
    return result;
  };

  return {
    files: store,
    async readFile(file) {
      const content = store.get(key(file));
      if (content === undefined)
        throw Object.assign(new Error(`ENOENT: ${file}`), { code: 'ENOENT' });
      return content;
    },
    async readFileIfExists(file) {
      return store.get(key(file));
    },
    async writeFile(file, content) {
      store.set(key(file), content);
    },
    async mkdir() {},
    async exists(target) {
      const k = key(target);
      return store.has(k) || dirs().has(k);
    },
    async isDirectory(target) {
      return dirs().has(key(target));
    },
    async readdir(dir) {
      const prefix = `${key(dir)}/`;
      const names = new Set<string>();
      for (const file of store.keys()) {
        if (file.startsWith(prefix)) names.add(file.slice(prefix.length).split('/')[0] as string);
      }
      return [...names];
    },
    async remove(target) {
      const k = key(target);
      for (const file of [...store.keys()])
        if (file === k || file.startsWith(`${k}/`)) store.delete(file);
    },
    async realpath(target) {
      return target;
    },
    async glob(patterns, options) {
      const includes = (Array.isArray(patterns) ? patterns : [patterns]).map(globToRegExp);
      const ignores = (options.ignore ?? DEFAULT_IGNORES).map(globToRegExp);
      const base = `${key(options.cwd)}/`;
      const results: string[] = [];
      for (const file of store.keys()) {
        if (!file.startsWith(base)) continue;
        const relative = file.slice(base.length);
        if (ignores.some((re) => re.test(relative))) continue;
        if (includes.some((re) => re.test(relative))) results.push(relative);
      }
      return results.sort();
    },
  };
}
