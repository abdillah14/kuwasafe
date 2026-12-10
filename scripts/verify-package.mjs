#!/usr/bin/env node
/**
 * Verifies that `kuwasafe-js` is ready to publish, WITHOUT publishing anything.
 *
 * Checks:
 *   - package metadata (name, version, license, bin, engines, exports, files, publishConfig)
 *   - `npm pack --dry-run` file list (required files present, sources/tests/secrets absent)
 *   - that every `exports`/`bin`/`main`/`types` target exists in the tarball
 *   - the tarball installs into a clean project from the real npm registry (for dependencies)
 *   - `kuwasafe --version` / `--help` run from the installed bin
 *   - every public subpath loads as ESM and as CommonJS
 *   - TypeScript can resolve the types under Node16/NodeNext (ESM and CJS), Bundler and Node10 resolution
 *   - no `@kuwasafe/*` workspace reference leaks into dependencies, JavaScript or declaration files
 *
 * Usage: node scripts/verify-package.mjs [--no-build] [--keep] [--offline-checks-only]
 */
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkgDir = path.join(root, 'packages', 'kuwasafe-js');
const args = new Set(process.argv.slice(2));
const npmCli = process.env.npm_execpath?.endsWith('.js')
  ? process.env.npm_execpath
  : path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');

const results = [];
const warnings = [];
let work;

function exec(command, commandArgs, options = {}) {
  const result = spawnSync(command, commandArgs, {
    cwd: options.cwd ?? root,
    encoding: 'utf8',
    shell: false,
    maxBuffer: 256 * 1024 * 1024,
    timeout: options.timeout ?? 600_000,
    env: { ...process.env, CI: '1', NO_COLOR: '1', npm_config_loglevel: 'error' },
  });
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? '',
    stderr: `${result.stderr ?? ''}${result.error ? `\n${result.error.message}` : ''}`,
  };
}
const npm = (npmArgs, options) => exec(process.execPath, [npmCli, ...npmArgs], options);

function check(title, run) {
  try {
    const outcome = run();
    const ok = outcome === undefined || outcome === true || outcome?.ok === true;
    results.push({ title, ok, detail: outcome?.detail });
  } catch (error) {
    results.push({
      title,
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
    });
  }
  const last = results.at(-1);
  process.stdout.write(`  ${last.ok ? 'PASS' : 'FAIL'}  ${title}\n`);
  if (!last.ok && last.detail)
    process.stdout.write(`        ${String(last.detail).replace(/\n/g, '\n        ')}\n`);
}

const fail = (message) => ({ ok: false, detail: message });

// ---------------------------------------------------------------------------------------------------------------
if (!args.has('--no-build')) {
  process.stdout.write('Building kuwasafe-js ...\n');
  const build = npm(['run', 'build']);
  if (build.status !== 0) {
    process.stdout.write(`${build.stdout}${build.stderr}\n`);
    process.exit(1);
  }
}

const manifest = JSON.parse(readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
const subpaths = Object.keys(manifest.exports)
  .filter((key) => key !== './package.json')
  .map((key) => (key === '.' ? manifest.name : `${manifest.name}/${key.slice(2)}`));

process.stdout.write('\nMetadata\n');
check('name, version, license', () => {
  if (manifest.name !== 'kuwasafe-js') return fail(`unexpected name ${manifest.name}`);
  if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(manifest.version))
    return fail(`bad version ${manifest.version}`);
  if (manifest.license !== 'MIT') return fail('license must be MIT');
  if (manifest.private) return fail('package is marked private');
  return true;
});
check('bin, engines, type, publishConfig', () => {
  if (manifest.bin?.kuwasafe !== './dist/bin.js') return fail('bin.kuwasafe must be ./dist/bin.js');
  if (!manifest.engines?.node) return fail('engines.node missing');
  if (manifest.type !== 'module') return fail('type must be module');
  if (manifest.publishConfig?.access !== 'public')
    return fail('publishConfig.access must be public');
  if (manifest.publishConfig?.provenance !== true)
    return fail('publishConfig.provenance must be true');
  return true;
});
check('no workspace packages in dependencies', () => {
  const all = {
    ...manifest.dependencies,
    ...manifest.peerDependencies,
    ...manifest.optionalDependencies,
  };
  const leaked = Object.keys(all).filter((name) => name.startsWith('@kuwasafe/'));
  return leaked.length === 0 ? true : fail(`leaked: ${leaked.join(', ')}`);
});
check('repository URL is set to a real repository', () => {
  const url =
    typeof manifest.repository === 'string' ? manifest.repository : manifest.repository?.url;
  if (!url) return fail('repository.url missing (required for provenance)');
  if (
    /github\.com\/kuwasafe-js\/kuwasafe-js/.test(url) &&
    !process.env.KUWASAFE_ALLOW_PLACEHOLDER_REPO
  ) {
    warnings.push(
      `repository.url is still "${url}". Update "repository", "homepage" and "bugs" in packages/kuwasafe-js/package.json ` +
        'to your real repository before publishing (npm provenance verifies it).',
    );
  }
  return true;
});

process.stdout.write('\nTarball contents\n');
const dry = npm(['pack', '-w', 'kuwasafe-js', '--dry-run', '--json', '--ignore-scripts']);
let files = [];
check('npm pack --dry-run succeeds', () => {
  if (dry.status !== 0) return fail(dry.stderr);
  const parsed = JSON.parse(dry.stdout);
  files = (parsed[0]?.files ?? []).map((file) => file.path.replace(/\\/g, '/'));
  return files.length > 0 ? true : fail('no files listed');
});
check('required files are present', () => {
  const required = ['package.json', 'README.md', 'LICENSE', 'CHANGELOG.md', 'dist/bin.js'];
  for (const sub of subpaths) {
    const name = sub === manifest.name ? 'index' : sub.split('/')[1];
    required.push(`dist/${name}.js`, `dist/${name}.cjs`, `dist/${name}.d.ts`, `dist/${name}.d.cts`);
  }
  const missing = required.filter((file) => !files.includes(file));
  return missing.length === 0 ? true : fail(`missing: ${missing.join(', ')}`);
});
check('only the allow-listed files are packed (no sources, tests, maps, env files)', () => {
  const bad = files.filter(
    (file) =>
      !(
        file === 'package.json' ||
        file === 'README.md' ||
        file === 'LICENSE' ||
        file === 'CHANGELOG.md' ||
        file.startsWith('dist/')
      ) ||
      /\.map$/.test(file) ||
      /(^|\/)\.env/.test(file) ||
      /\.(test|spec)\./.test(file) ||
      /\.(pem|key)$/.test(file),
  );
  return bad.length === 0 ? true : fail(`unexpected: ${bad.join(', ')}`);
});
check('every exports / bin / main / types target exists', () => {
  const targets = new Set([
    manifest.main,
    manifest.module,
    manifest.types,
    ...Object.values(manifest.bin),
  ]);
  const collect = (value) => {
    if (typeof value === 'string') targets.add(value);
    else if (value && typeof value === 'object') Object.values(value).forEach(collect);
  };
  collect(manifest.exports);
  collect(manifest.typesVersions);
  const missing = [...targets]
    .filter((target) => typeof target === 'string' && target.startsWith('./'))
    .filter((target) => !files.includes(target.slice(2)));
  return missing.length === 0 ? true : fail(`missing: ${missing.join(', ')}`);
});
check('no secrets or workspace references in the shipped JavaScript / declarations', () => {
  const secretPatterns = [
    /sk-[A-Za-z0-9]{32,}/,
    /AKIA[0-9A-Z]{16}/,
    /ghp_[A-Za-z0-9]{36}/,
    /-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/,
  ];
  const problems = [];
  for (const file of files.filter((f) => f.startsWith('dist/'))) {
    const text = readFileSync(path.join(pkgDir, file), 'utf8');
    for (const pattern of secretPatterns)
      if (pattern.test(text)) problems.push(`${file}: secret-like value`);
    if (/from ['"]@kuwasafe\//.test(text) || /require\(['"]@kuwasafe\//.test(text))
      problems.push(`${file}: imports @kuwasafe/*`);
  }
  return problems.length === 0 ? true : fail(problems.join('\n'));
});
check('bin has a node shebang', () => {
  const head = readFileSync(path.join(pkgDir, 'dist', 'bin.js'), 'utf8').split('\n', 1)[0];
  return head === '#!/usr/bin/env node' ? true : fail(`first line: ${head}`);
});

if (args.has('--offline-checks-only')) {
  finish();
}

// ---------------------------------------------------------------------------------------------------------------
process.stdout.write('\nInstall from tarball into a clean project\n');
work = mkdtempSync(path.join(tmpdir(), 'kuwasafe-verify-'));
const packDir = path.join(work, 'pack');
mkdirSync(packDir, { recursive: true });
const pack = npm(['pack', '-w', 'kuwasafe-js', '--pack-destination', packDir, '--ignore-scripts']);
let tarball;
check('npm pack creates a tarball', () => {
  if (pack.status !== 0) return fail(pack.stderr);
  const name = readdirSync(packDir).find((file) => file.endsWith('.tgz'));
  if (!name) return fail('no .tgz produced');
  tarball = path.join(packDir, name);
  const size = statSync(tarball).size;
  return size < 5 * 1024 * 1024
    ? { ok: true, detail: `${(size / 1024).toFixed(0)} kB` }
    : fail(`tarball is ${size} bytes`);
});

const project = path.join(work, 'consumer');
mkdirSync(project, { recursive: true });
writeFileSync(
  path.join(project, 'package.json'),
  JSON.stringify({ name: 'consumer', version: '1.0.0', private: true }, null, 2),
);
let installed = false;
if (tarball) {
  // The framework subpaths load their optional peer dependencies, so install them for the import checks.
  const peers = [
    'react@^19',
    'react-dom@^19',
    '@testing-library/react@^16',
    '@testing-library/dom@^10',
    '@testing-library/user-event@^14',
    'vue@^3.5',
    '@vue/test-utils@^2.4',
    'pinia@^3',
    'vue-router@^4.5',
    '@nestjs/common@^11',
    '@nestjs/core@^11',
    '@nestjs/testing@^11',
    '@nestjs/platform-express@^11',
    'reflect-metadata',
    'rxjs@^7',
    'express@^5',
    '@types/express@^5',
    '@types/react@^19',
  ];
  const install = npm(
    [
      'install',
      tarball,
      'typescript@~5.9.3',
      '@types/node@^22',
      ...peers,
      '--no-audit',
      '--no-fund',
    ],
    { cwd: project, timeout: 900_000 },
  );
  installed = install.status === 0;
  check('npm install <tarball> works', () =>
    installed ? true : fail(install.stderr || install.stdout),
  );
}

if (installed) {
  const bin = path.join(project, 'node_modules', 'kuwasafe-js', 'dist', 'bin.js');
  check('kuwasafe --version prints the package version', () => {
    const out = exec(process.execPath, [bin, '--version'], { cwd: project });
    return out.status === 0 && out.stdout.trim() === manifest.version
      ? true
      : fail(`status ${out.status}: ${out.stdout}${out.stderr}`);
  });
  check('kuwasafe --help lists every command', () => {
    const out = exec(process.execPath, [bin, '--help'], { cwd: project });
    const commands = [
      'init',
      'test',
      'generate',
      'coverage',
      'report',
      'doctor',
      'detect',
      'config',
      'clean',
      'list',
    ];
    const missing = commands.filter((command) => !new RegExp(`\\b${command}\\b`).test(out.stdout));
    return out.status === 0 && missing.length === 0
      ? true
      : fail(`status ${out.status}; missing: ${missing.join(', ')}`);
  });
  check('the installed .bin shim runs', () => {
    const shim = path.join(
      project,
      'node_modules',
      '.bin',
      process.platform === 'win32' ? 'kuwasafe.cmd' : 'kuwasafe',
    );
    if (!existsSync(shim)) return fail('bin shim missing');
    // `npm exec` resolves the same node_modules/.bin shim a user's scripts would run, on every platform.
    const out = npm(['exec', '--no', '--offline', '--', 'kuwasafe', '--version'], {
      cwd: project,
    });
    return out.stdout.trim() === manifest.version ? true : fail(`${out.stdout}${out.stderr}`);
  });
  check('kuwasafe detect runs in an empty project (exit 0 or 4, never a crash)', () => {
    const out = exec(process.execPath, [bin, 'detect', '--json'], { cwd: project });
    return out.status === 0 || out.status === 4
      ? true
      : fail(`status ${out.status}: ${out.stderr}`);
  });

  process.stdout.write('\nModule formats\n');
  for (const specifier of subpaths) {
    check(`ESM import ${specifier}`, () => {
      const script = `const m = await import(${JSON.stringify(specifier)}); if (Object.keys(m).length === 0) throw new Error('no exports'); console.log(Object.keys(m).length);`;
      const out = exec(process.execPath, ['--input-type=module', '-e', script], { cwd: project });
      return out.status === 0 ? true : fail(out.stderr);
    });
    check(`CJS require ${specifier}`, () => {
      const script = `const m = require(${JSON.stringify(specifier)}); if (Object.keys(m).length === 0) throw new Error('no exports');`;
      const out = exec(process.execPath, ['-e', script], { cwd: project });
      return out.status === 0 ? true : fail(out.stderr);
    });
  }
  check('root export exposes defineConfig, VERSION and run (ESM)', () => {
    const script =
      `import * as m from 'kuwasafe-js';` +
      `if (typeof m.defineConfig !== 'function' || typeof m.run !== 'function' || m.VERSION !== ${JSON.stringify(manifest.version)}) throw new Error(JSON.stringify(Object.keys(m)));`;
    const out = exec(process.execPath, ['--input-type=module', '-e', script], { cwd: project });
    return out.status === 0 ? true : fail(out.stderr);
  });
  check('kuwasafe-js/react re-exports Testing Library (ESM and CJS)', () => {
    const names = ['render', 'screen', 'fireEvent', 'waitFor', 'renderWithProviders', 'userEvent'];
    const test = `for (const n of ${JSON.stringify(names)}) if (!(n in m)) throw new Error('missing ' + n);`;
    const esm = exec(
      process.execPath,
      ['--input-type=module', '-e', `import * as m from 'kuwasafe-js/react'; ${test}`],
      { cwd: project },
    );
    const cjs = exec(process.execPath, ['-e', `const m = require('kuwasafe-js/react'); ${test}`], {
      cwd: project,
    });
    return esm.status === 0 && cjs.status === 0 ? true : fail(esm.stderr + cjs.stderr);
  });
  check('defineConfig is an identity helper (CJS)', () => {
    const script = `const { defineConfig } = require('kuwasafe-js'); const c = { coverage: { enabled: true } }; if (defineConfig(c) !== c) throw new Error('not identity');`;
    const out = exec(process.execPath, ['-e', script], { cwd: project });
    return out.status === 0 ? true : fail(out.stderr);
  });

  process.stdout.write('\nTypeScript resolution\n');
  const tsc = path.join(project, 'node_modules', 'typescript', 'bin', 'tsc');
  const sources = {
    'esm.mts': subpaths
      .filter((s) => !/\/(react|vue|next|nest|express)$/.test(s))
      .map((s, i) => `import * as m${i} from '${s}';\nvoid m${i};`)
      .join('\n'),
    'cjs.cts': `import { defineConfig } from 'kuwasafe-js';\nimport { mockEnv } from 'kuwasafe-js/mocking';\nexport const config = defineConfig({ coverage: { enabled: true } });\nvoid mockEnv;\n`,
  };
  const modes = [
    {
      name: 'Node16 (ESM + CJS files)',
      module: 'node16',
      moduleResolution: 'node16',
      files: ['esm.mts', 'cjs.cts'],
    },
    {
      name: 'NodeNext',
      module: 'nodenext',
      moduleResolution: 'nodenext',
      files: ['esm.mts', 'cjs.cts'],
    },
    { name: 'Bundler', module: 'esnext', moduleResolution: 'bundler', files: ['esm.mts'] },
    {
      name: 'Node10 (classic, uses typesVersions)',
      module: 'commonjs',
      moduleResolution: 'node10',
      files: ['cjs.cts'],
    },
  ];
  for (const [file, text] of Object.entries(sources))
    writeFileSync(path.join(project, file), `${text}\n`);
  for (const mode of modes) {
    check(`tsc resolves types under ${mode.name}`, () => {
      const config = {
        compilerOptions: {
          strict: true,
          noEmit: true,
          skipLibCheck: false,
          module: mode.module,
          moduleResolution: mode.moduleResolution,
          target: 'es2022',
          types: ['node'],
          // Third-party declaration files (zod) need this under classic CommonJS resolution.
          ...(mode.moduleResolution === 'node10' ? { esModuleInterop: true } : {}),
        },
        files: mode.files,
      };
      writeFileSync(
        path.join(project, `tsconfig.${mode.module}.json`),
        JSON.stringify(config, null, 2),
      );
      const out = exec(process.execPath, [tsc, '-p', `tsconfig.${mode.module}.json`], {
        cwd: project,
      });
      return out.status === 0 ? true : fail((out.stdout + out.stderr).slice(0, 3000));
    });
  }
  check('declaration files contain no @kuwasafe/* references', () => {
    const distDir = path.join(project, 'node_modules', 'kuwasafe-js', 'dist');
    const offenders = readdirSync(distDir)
      .filter((file) => /\.d\.c?ts$/.test(file))
      .filter((file) => /@kuwasafe\//.test(readFileSync(path.join(distDir, file), 'utf8')));
    return offenders.length === 0 ? true : fail(offenders.join(', '));
  });
}

finish();

function finish() {
  if (!args.has('--keep') && typeof work === 'string') {
    try {
      rmSync(work, { recursive: true, force: true });
    } catch {
      /* best effort */
    }
  }
  const failed = results.filter((r) => !r.ok);
  process.stdout.write(`\n${results.length - failed.length}/${results.length} checks passed\n`);
  for (const warning of warnings) process.stdout.write(`WARNING: ${warning}\n`);
  process.exit(failed.length === 0 ? 0 : 1);
}
