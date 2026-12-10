import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  SafeWriter,
  SecurityError,
  createMemoryFs,
  globToRegExp,
  isInside,
  nodeFs,
  relativeTo,
  resolveInside,
  toPosix,
} from '../src/index.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'tf-core-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('path guards', () => {
  it('detects containment', () => {
    expect(isInside('/a/b', '/a/b/c')).toBe(true);
    expect(isInside('/a/b', '/a/b')).toBe(true);
    expect(isInside('/a/b', '/a/bc')).toBe(false);
    expect(isInside('/a/b', '/a/b/../c')).toBe(false);
  });

  it('resolves inside paths and rejects traversal', () => {
    const root = path.resolve('/proj');
    expect(resolveInside(root, 'src/a.ts')).toBe(path.join(root, 'src', 'a.ts'));
    expect(() => resolveInside(root, '../evil.ts')).toThrowError(SecurityError);
    expect(() => resolveInside(root, path.resolve('/other/file'))).toThrowError(
      /outside of the project/,
    );
    expect(() => resolveInside(root, 'a\0b')).toThrowError(SecurityError);
  });

  it('normalises to posix', () => {
    expect(toPosix(['a', 'b'].join(path.sep))).toBe('a/b');
    expect(relativeTo(path.resolve('/p'), path.resolve('/p/src/x.ts'))).toBe('src/x.ts');
  });
});

describe('SafeWriter', () => {
  it('creates files and parent directories', async () => {
    const writer = new SafeWriter({ rootDir: dir, fs: nodeFs });
    const result = await writer.write('a/b/c.txt', 'hello');
    expect(result.status).toBe('created');
    expect(result.relPath).toBe('a/b/c.txt');
    expect(readFileSync(path.join(dir, 'a', 'b', 'c.txt'), 'utf8')).toBe('hello');
  });

  it('never overwrites unless explicitly allowed', async () => {
    writeFileSync(path.join(dir, 'x.txt'), 'original');
    const writer = new SafeWriter({ rootDir: dir, fs: nodeFs });
    expect((await writer.write('x.txt', 'new')).status).toBe('skipped-exists');
    expect(readFileSync(path.join(dir, 'x.txt'), 'utf8')).toBe('original');
    expect((await writer.write('x.txt', 'new', { overwrite: true })).status).toBe('overwritten');
    expect(readFileSync(path.join(dir, 'x.txt'), 'utf8')).toBe('new');
  });

  it('supports dry runs without touching the disk', async () => {
    writeFileSync(path.join(dir, 'x.txt'), 'original');
    const writer = new SafeWriter({ rootDir: dir, fs: nodeFs, dryRun: true });
    expect((await writer.write('new.txt', 'n')).status).toBe('would-create');
    expect((await writer.write('x.txt', 'n', { overwrite: true })).status).toBe('would-overwrite');
    expect(existsSync(path.join(dir, 'new.txt'))).toBe(false);
    expect(readFileSync(path.join(dir, 'x.txt'), 'utf8')).toBe('original');
  });

  it('refuses paths outside the root', async () => {
    const writer = new SafeWriter({ rootDir: dir, fs: nodeFs });
    await expect(writer.write('../escape.txt', 'x')).rejects.toBeInstanceOf(SecurityError);
    await expect(writer.write(path.join(dir, '..', 'escape.txt'), 'x')).rejects.toBeInstanceOf(
      SecurityError,
    );
  });

  it('refuses to write through a symlink that leaves the project', async () => {
    const outside = mkdtempSync(path.join(tmpdir(), 'tf-outside-'));
    try {
      symlinkSync(outside, path.join(dir, 'link'), 'junction');
    } catch {
      rmSync(outside, { recursive: true, force: true });
      return; // symlinks unavailable on this machine
    }
    const writer = new SafeWriter({ rootDir: dir, fs: nodeFs });
    await expect(writer.write('link/pwned.txt', 'x')).rejects.toBeInstanceOf(SecurityError);
    expect(existsSync(path.join(outside, 'pwned.txt'))).toBe(false);
    rmSync(outside, { recursive: true, force: true });
  });

  it('removes files inside the project but never the root', async () => {
    mkdirSync(path.join(dir, 'out'));
    writeFileSync(path.join(dir, 'out', 'f.txt'), '1');
    const writer = new SafeWriter({ rootDir: dir, fs: nodeFs });
    expect((await writer.remove('out')).status).toBe('overwritten');
    expect(existsSync(path.join(dir, 'out'))).toBe(false);
    expect((await writer.remove('out')).status).toBe('skipped-exists');
    await expect(writer.remove('.')).rejects.toBeInstanceOf(SecurityError);
    await expect(writer.remove('../x')).rejects.toBeInstanceOf(SecurityError);
  });

  it('does not replace a directory with a file', async () => {
    mkdirSync(path.join(dir, 'd'));
    const writer = new SafeWriter({ rootDir: dir, fs: nodeFs });
    await expect(writer.write('d', 'x', { overwrite: true })).rejects.toBeInstanceOf(SecurityError);
  });
});

describe('filesystems', () => {
  it('node fs glob ignores node_modules and sorts results', async () => {
    mkdirSync(path.join(dir, 'node_modules', 'x'), { recursive: true });
    mkdirSync(path.join(dir, 'src'));
    writeFileSync(path.join(dir, 'node_modules', 'x', 'a.js'), '');
    writeFileSync(path.join(dir, 'src', 'b.ts'), '');
    writeFileSync(path.join(dir, 'src', 'a.ts'), '');
    expect(await nodeFs.glob('**/*.{js,ts}', { cwd: dir })).toEqual(['src/a.ts', 'src/b.ts']);
    expect(await nodeFs.readdir(path.join(dir, 'missing'))).toEqual([]);
    expect(await nodeFs.readFileIfExists(path.join(dir, 'missing'))).toBeUndefined();
    expect(await nodeFs.isDirectory(path.join(dir, 'src'))).toBe(true);
  });

  it('memory fs behaves like a small project', async () => {
    const mem = createMemoryFs({
      'package.json': '{}',
      'src/a.ts': 'a',
      'src/deep/b.ts': 'b',
      'node_modules/x/i.js': '',
    });
    expect(await mem.glob('**/*.ts', { cwd: '/project' })).toEqual(['src/a.ts', 'src/deep/b.ts']);
    expect(await mem.readdir('/project')).toEqual(expect.arrayContaining(['package.json', 'src']));
    expect(await mem.isDirectory('/project/src')).toBe(true);
    expect(await mem.exists('/project/src/a.ts')).toBe(true);
    await mem.writeFile('/project/new.txt', 'n');
    expect(await mem.readFile('/project/new.txt')).toBe('n');
    await mem.remove('/project/src');
    expect(await mem.exists('/project/src/a.ts')).toBe(false);
    await expect(mem.readFile('/project/nope')).rejects.toThrow(/ENOENT/);
  });

  it('globToRegExp supports braces, ** and ?', () => {
    expect(globToRegExp('**/*.{ts,tsx}').test('a/b/c.tsx')).toBe(true);
    expect(globToRegExp('**/*.{ts,tsx}').test('c.ts')).toBe(true);
    expect(globToRegExp('src/?.ts').test('src/a.ts')).toBe(true);
    expect(globToRegExp('src/*.ts').test('src/a/b.ts')).toBe(false);
  });
});
