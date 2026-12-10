#!/usr/bin/env node
/**
 * End-to-end verification against real projects.
 *
 * For every project in `examples/` this script:
 *   1. copies it to a temp directory (outside this repository, so nothing resolves from our node_modules),
 *   2. runs `npm install` and installs the freshly packed `kuwasafe-js` tarball,
 *   3. runs the real CLI: detect -> init -> doctor -> generate -> test -> coverage -> report,
 *   4. checks the results (exit codes, detected framework, generated tests pass, coverage files exist).
 *
 * It needs network access (npm registry). Usage:
 *   node scripts/run-e2e.mjs [example ...] [--keep] [--no-build] [--tarball <file>] [--verbose]
 */
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const flagValue = (name) => {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
};
const selected = args.filter((arg, i) => !arg.startsWith('--') && args[i - 1] !== '--tarball');
const verbose = flag('--verbose');

/** What each example must demonstrate. */
const EXAMPLES = {
  'node-ts-example': { framework: 'node', runner: 'vitest', generate: ['src'], minTests: 10 },
  'node-js-example': { framework: 'node', runner: 'vitest', generate: ['src'], minTests: 6 },
  'express-example': { framework: 'express', runner: 'vitest', generate: ['src'], minTests: 6 },
  'react-example': { framework: 'react', runner: 'vitest', generate: ['src'], minTests: 6 },
  'react18-example': { framework: 'react', runner: 'vitest', generate: ['src'], minTests: 4 },
  'vue-example': { framework: 'vue', runner: 'vitest', generate: ['src'], minTests: 6 },
  'next-example': {
    framework: 'next',
    runner: 'vitest',
    generate: ['app', 'lib', 'components'],
    minTests: 4,
  },
  'nest-example': { framework: 'nest', runner: 'vitest', generate: ['src'], minTests: 6 },
  'jest-example': { framework: 'node', runner: 'jest', generate: ['src'], minTests: 4 },
};

const npmCli = process.env.npm_execpath?.endsWith('.js')
  ? process.env.npm_execpath
  : path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');

function exec(command, commandArgs, options = {}) {
  const started = Date.now();
  const result = spawnSync(command, commandArgs, {
    cwd: options.cwd ?? root,
    encoding: 'utf8',
    env: {
      ...process.env,
      CI: '1',
      NO_COLOR: '1',
      FORCE_COLOR: '0',
      npm_config_loglevel: 'error',
      ...options.env,
    },
    maxBuffer: 256 * 1024 * 1024,
    shell: false,
    timeout: options.timeout ?? 900_000,
  });
  return {
    status: result.status ?? (result.error ? 1 : 0),
    stdout: result.stdout ?? '',
    stderr: `${result.stderr ?? ''}${result.error ? `\n${result.error.message}` : ''}`,
    ms: Date.now() - started,
  };
}

const npm = (npmArgs, options) => exec(process.execPath, [npmCli, ...npmArgs], options);

function log(message) {
  process.stdout.write(`${message}\n`);
}

// 1. Build + pack ---------------------------------------------------------------------------------------------
const work = mkdtempSync(path.join(tmpdir(), 'kuwasafe-e2e-'));
let tarball = flagValue('--tarball');
if (!tarball) {
  if (!flag('--no-build')) {
    log('Building kuwasafe-js ...');
    const build = npm(['run', 'build']);
    if (build.status !== 0) {
      log(build.stdout + build.stderr);
      process.exit(1);
    }
  }
  log('Packing kuwasafe-js ...');
  const packDir = path.join(work, 'pack');
  mkdirSync(packDir, { recursive: true });
  const pack = npm([
    'pack',
    '-w',
    'kuwasafe-js',
    '--pack-destination',
    packDir,
    '--ignore-scripts',
  ]);
  if (pack.status !== 0) {
    log(pack.stdout + pack.stderr);
    process.exit(1);
  }
  tarball = path.join(
    packDir,
    readdirSync(packDir).find((file) => file.endsWith('.tgz')),
  );
}
log(`Using ${tarball}\n`);

// 2. Per example ------------------------------------------------------------------------------------------------
const names = (selected.length > 0 ? selected : Object.keys(EXAMPLES)).filter((name) => {
  if (!EXAMPLES[name]) log(`Skipping unknown example "${name}"`);
  return EXAMPLES[name];
});
const results = [];

for (const name of names) {
  const expectation = EXAMPLES[name];
  const source = path.join(root, 'examples', name);
  if (!existsSync(source)) {
    results.push({
      name,
      steps: [{ title: 'example exists', ok: false, detail: `${source} not found` }],
    });
    continue;
  }
  const dir = path.join(work, name);
  cpSync(source, dir, {
    recursive: true,
    filter: (file) => !/node_modules|[\\/]dist$|[\\/]coverage$|\.next/.test(file),
  });
  const steps = [];
  const cli = (cliArgs, options = {}) =>
    exec(
      process.execPath,
      [path.join(dir, 'node_modules', 'kuwasafe-js', 'dist', 'bin.js'), ...cliArgs],
      { cwd: dir, ...options },
    );
  const step = (title, run) => {
    const started = Date.now();
    let outcome;
    try {
      outcome = run();
    } catch (error) {
      outcome = { ok: false, detail: error.stack ?? String(error) };
    }
    steps.push({ title, ok: outcome.ok, detail: outcome.detail ?? '', ms: Date.now() - started });
    log(
      `  ${outcome.ok ? 'PASS' : 'FAIL'}  ${title} (${((Date.now() - started) / 1000).toFixed(1)}s)${outcome.ok ? '' : `\n${indent(outcome.detail)}`}`,
    );
    return outcome.ok;
  };
  const tail = (result, lines = 40) =>
    `${result.stdout}\n${result.stderr}`.trim().split('\n').slice(-lines).join('\n');

  log(`== ${name}`);
  const installed =
    step('npm install', () => {
      const install = npm(['install', '--no-audit', '--no-fund'], { cwd: dir });
      return { ok: install.status === 0, detail: tail(install) };
    }) &&
    step('install kuwasafe-js from tarball', () => {
      const install = npm(['install', '--save-dev', '--no-audit', '--no-fund', tarball], {
        cwd: dir,
      });
      return { ok: install.status === 0, detail: tail(install) };
    });

  if (installed) {
    step('kuwasafe --version / --help', () => {
      const version = cli(['--version']);
      const help = cli(['--help']);
      return {
        ok:
          version.status === 0 && /^\d+\.\d+\.\d+/.test(version.stdout.trim()) && help.status === 0,
        detail: tail(version) + tail(help),
      };
    });

    step(`detect -> ${expectation.framework}`, () => {
      const detect = cli(['detect', '--json']);
      if (detect.status !== 0) return { ok: false, detail: tail(detect) };
      const report = JSON.parse(detect.stdout);
      return {
        ok: report.selected === expectation.framework,
        detail: `selected "${report.selected}", expected "${expectation.framework}"`,
      };
    });

    const initialised = step('init --yes (installs missing dev dependencies)', () => {
      const init = cli(['init', '--yes', '--runner', expectation.runner]);
      if (verbose) log(init.stdout + init.stderr);
      return { ok: init.status === 0, detail: tail(init, 60) };
    });

    if (initialised) {
      step('doctor reports no failures', () => {
        const doctor = cli(['doctor', '--json']);
        const report = JSON.parse(doctor.stdout);
        const failed = report.checks.filter((check) => check.status === 'fail');
        return {
          ok: doctor.status === 0 && failed.length === 0,
          detail: JSON.stringify(failed, null, 2),
        };
      });

      step('init is idempotent (second run changes nothing)', () => {
        const before = snapshotFiles(dir);
        const again = cli(['init', '--yes', '--runner', expectation.runner]);
        const after = snapshotFiles(dir);
        const changed = [...after]
          .filter(([file, content]) => before.get(file) !== content)
          .map(([file]) => file);
        return {
          ok: again.status === 0 && changed.length === 0,
          detail: `changed: ${changed.join(', ')}\n${tail(again)}`,
        };
      });

      step('generate creates tests', () => {
        const generate = cli([
          'generate',
          ...expectation.generate.filter((target) => existsSync(path.join(dir, target))),
        ]);
        return {
          ok: generate.status === 0 && /created/.test(generate.stdout),
          detail: tail(generate, 60),
        };
      });

      step(`test passes (>= ${expectation.minTests} tests)`, () => {
        const test = cli(['test', '--json']);
        let report;
        try {
          report = JSON.parse(test.stdout);
        } catch {
          return { ok: false, detail: tail(test, 80) };
        }
        const { stats } = report.run;
        const ok =
          test.status === 0 &&
          stats.failed === 0 &&
          stats.passed >= expectation.minTests &&
          report.run.runner === expectation.runner;
        return {
          ok,
          detail: `exit ${test.status}; ${JSON.stringify(stats)}\n${tail({ stdout: '', stderr: test.stderr }, 60)}`,
        };
      });

      step('coverage runs and enforces a threshold', () => {
        const pass = cli(['coverage', '--threshold-lines', '1']);
        const summary = existsSync(path.join(dir, 'coverage', 'coverage-summary.json'));
        const fail = cli([
          'coverage',
          '--no-run',
          '--threshold-lines',
          '100',
          '--threshold-branches',
          '100',
          '--per-file',
        ]);
        return {
          ok: pass.status === 0 && summary && [0, 3].includes(fail.status),
          detail: `pass exit ${pass.status}, summary ${summary}, strict exit ${fail.status}\n${tail(pass, 60)}`,
        };
      });

      step('report writes html, json and junit', () => {
        const report = cli(['report', '--format', 'html,json,junit']);
        const files = ['index.html', 'report.json', 'junit.xml'].map((file) =>
          path.join(dir, 'kuwasafe-report', file),
        );
        return {
          ok: report.status === 0 && files.every((file) => existsSync(file)),
          detail: tail(report),
        };
      });
    }
  }
  results.push({ name, steps });
  log('');
}

// 3. Summary ---------------------------------------------------------------------------------------------------------
log('Summary');
let failures = 0;
for (const { name, steps } of results) {
  const failed = steps.filter((s) => !s.ok);
  failures += failed.length;
  log(
    `  ${failed.length === 0 ? 'PASS' : 'FAIL'}  ${name} (${steps.length - failed.length}/${steps.length} steps)`,
  );
}
if (flag('--keep')) log(`\nWorkspace kept at ${work}`);
else rmSync(work, { recursive: true, force: true });
process.exit(failures === 0 ? 0 : 1);

function indent(text) {
  return String(text)
    .split('\n')
    .map((line) => `        ${line}`)
    .join('\n');
}

function snapshotFiles(dir) {
  const files = new Map();
  const visit = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (
        ['node_modules', 'coverage', 'kuwasafe-report', '.kuwasafe', '.next'].includes(entry.name)
      )
        continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) visit(full);
      else files.set(path.relative(dir, full), readFileSync(full, 'utf8'));
    }
  };
  visit(dir);
  return files;
}
