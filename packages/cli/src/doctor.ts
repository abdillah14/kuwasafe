import path from 'node:path';
import semver from 'semver';
import { resolveCoverageProvider } from '@kuwasafe/coverage';
import {
  MIN_NODE_VERSION,
  recommendedVersionsFor,
  KUWASAFE_VERSION,
  colors as c,
  discoverTestFiles,
  satisfiesRange,
  type AdapterContext,
} from '@kuwasafe/core';
import { findInstalledPackage } from '@kuwasafe/runner';
import type { CliContext } from './context.js';
import type { Session } from './session.js';

export type CheckStatus = 'pass' | 'warn' | 'fail';

export interface DoctorCheck {
  id: string;
  title: string;
  status: CheckStatus;
  message: string;
  hint?: string;
}

export interface DoctorReport {
  kuwasafeVersion: string;
  nodeVersion: string;
  platform: string;
  checks: DoctorCheck[];
  ok: boolean;
}

const MIN_NODE = MIN_NODE_VERSION;

/** Verifies the environment and the project's testing setup. Read-only. */
export async function runDoctor(ctx: CliContext, session: Session): Promise<DoctorReport> {
  const checks: DoctorCheck[] = [];
  const add = (check: DoctorCheck): void => void checks.push(check);
  const { project, config, existing, adapter, rootDir } = session;
  const runner = session.runner.runner;

  const nodeOk = semver.gte(process.version, MIN_NODE);
  add({
    id: 'node',
    title: 'Node.js version',
    status: nodeOk ? 'pass' : 'fail',
    message: `Node.js ${process.version} (kuwasafe requires >= ${MIN_NODE})`,
    ...(nodeOk ? {} : { hint: 'Install a current Node.js LTS release from https://nodejs.org.' }),
  });

  if (project.packageJson) {
    add({
      id: 'package-json',
      title: 'package.json',
      status: 'pass',
      message: `Found ${project.packageJson.name ?? '(unnamed package)'} (${project.packageManager})`,
    });
  } else {
    add({
      id: 'package-json',
      title: 'package.json',
      status: 'fail',
      message: `No package.json in ${rootDir}`,
      hint: 'Run kuwasafe from your project root, or pass --cwd <dir>.',
    });
  }

  add({
    id: 'framework',
    title: 'Framework detection',
    status: session.detection.frameworks.length > 0 ? 'pass' : 'warn',
    message:
      session.detection.frameworks.length > 0
        ? `${session.detection.frameworks.map((f) => `${f.displayName} (${Math.round(f.confidence * 100)}%)`).join(', ')}; using ${adapter.displayName}`
        : 'No framework detected; using generic Node.js defaults',
  });

  add({
    id: 'config',
    title: 'kuwasafe configuration',
    status: 'pass',
    message:
      session.loaded.source === 'defaults'
        ? 'No config file; using defaults (run "kuwasafe init" to create one)'
        : `Valid (${session.loaded.filePath ? path.relative(rootDir, session.loaded.filePath) : 'package.json#kuwasafe'})`,
  });

  // Runner -------------------------------------------------------------------------------------
  const runnerInfo = existing[runner];
  const recommended = recommendedVersionsFor()[runner];
  if (!runnerInfo.declared && !runnerInfo.installedVersion) {
    add({
      id: 'runner',
      title: `${runner} installed`,
      status: 'fail',
      message: `${runner} is not installed`,
      hint: `npm install --save-dev ${runner}   (or run "kuwasafe init")`,
    });
  } else if (!runnerInfo.installedVersion) {
    add({
      id: 'runner',
      title: `${runner} installed`,
      status: 'fail',
      message: `${runner} is declared in package.json but not installed`,
      hint: `Run "${project.packageManager} install".`,
    });
  } else if (!satisfiesRange(runnerInfo.installedVersion, recommended)) {
    add({
      id: 'runner',
      title: `${runner} version`,
      status: 'warn',
      message: `${runner} ${runnerInfo.installedVersion} is installed; kuwasafe is verified with ${recommended}`,
      hint: 'Older or newer versions often work, but are not covered by kuwasafe’s test matrix.',
    });
  } else {
    add({
      id: 'runner',
      title: `${runner} version`,
      status: 'pass',
      message: `${runner} ${runnerInfo.installedVersion}`,
    });
  }

  // The installed runner may need a newer Node.js than the one running now (for example Vitest 5 on
  // Node.js 18). Its own `engines.node` is the authority.
  if (runnerInfo.installedVersion) {
    const installed = await findInstalledPackage(rootDir, runner);
    const required = installed?.manifest.engines?.node;
    if (required && semver.validRange(required) && !semver.satisfies(process.version, required)) {
      add({
        id: 'runner-node',
        title: `${runner} supports this Node.js`,
        status: 'fail',
        message: `${runner} ${runnerInfo.installedVersion} requires Node.js ${required}, but this is ${process.version}`,
        hint: `Use a supported Node.js, or install a ${runner} release that supports ${process.version} (kuwasafe init picks one automatically for a new setup).`,
      });
    }
  }

  add(
    runnerInfo.configFile
      ? {
          id: 'runner-config',
          title: `${runner} configuration`,
          status: 'pass',
          message: runnerInfo.configFile,
        }
      : {
          id: 'runner-config',
          title: `${runner} configuration`,
          status: 'warn',
          message: `No ${runner} config file found; ${runner} defaults apply`,
          hint: 'Run "kuwasafe init" to generate one for your framework.',
        },
  );

  // Adapter dependencies --------------------------------------------------------------------------
  const adapterContext: AdapterContext = {
    project,
    config,
    runner,
    language: session.language,
    environment: session.environment,
  };
  const wanted = adapter
    .dependencies(adapterContext)
    .filter((spec) => !spec.runner || spec.runner === runner);
  const missing: string[] = [];
  for (const spec of wanted) {
    const installed = await findInstalledPackage(rootDir, spec.name, ctx.fs);
    if (!installed) missing.push(spec.name);
  }
  add(
    missing.length === 0
      ? {
          id: 'dependencies',
          title: `${adapter.displayName} test dependencies`,
          status: 'pass',
          message: `All ${wanted.length} recommended packages are installed`,
        }
      : {
          id: 'dependencies',
          title: `${adapter.displayName} test dependencies`,
          status: 'warn',
          message: `Missing: ${missing.join(', ')}`,
          hint: 'Run "kuwasafe init --install" to install them.',
        },
  );

  // Coverage ---------------------------------------------------------------------------------------
  const provider = resolveCoverageProvider(
    runner,
    config.coverage.provider,
    existing.coverageProviders,
  );
  if (provider.packageName && !existing.coverageProviders.includes(provider.provider)) {
    add({
      id: 'coverage',
      title: 'Coverage provider',
      status: 'warn',
      message: `${provider.packageName} is not installed (needed for --coverage)`,
      hint: `npm install --save-dev ${provider.packageName}`,
    });
  } else {
    add({
      id: 'coverage',
      title: 'Coverage provider',
      status: 'pass',
      message: `${provider.provider} (${provider.reason})`,
    });
  }

  // Tests --------------------------------------------------------------------------------------------
  const tests = await discoverTestFiles(rootDir, config, ctx.fs);
  add(
    tests.length > 0
      ? {
          id: 'tests',
          title: 'Test files',
          status: 'pass',
          message: `${tests.length} test file(s) found`,
        }
      : {
          id: 'tests',
          title: 'Test files',
          status: 'warn',
          message: 'No test files found',
          hint: 'Run "kuwasafe generate src" to scaffold tests.',
        },
  );

  if (project.workspace.isMonorepo) {
    add({
      id: 'workspace',
      title: 'Monorepo',
      status: 'warn',
      message: `${project.workspace.tool} workspaces with ${project.workspace.packages.length} package(s)`,
      hint: 'Use --cwd <package> to run kuwasafe inside a workspace package.',
    });
  }

  add({
    id: 'ai',
    title: 'AI generation',
    status: 'pass',
    message: config.generator.ai.enabled
      ? `Enabled (${config.generator.ai.model ?? 'no model set'})`
      : 'Off (default); the core works without AI',
  });

  return {
    kuwasafeVersion: KUWASAFE_VERSION,
    nodeVersion: process.version,
    platform: `${process.platform}-${process.arch}`,
    checks,
    ok: checks.every((check) => check.status !== 'fail'),
  };
}

const ICON: Record<CheckStatus, string> = {
  pass: c.green('✔'),
  warn: c.yellow('!'),
  fail: c.red('✖'),
};

export function formatDoctorReport(report: DoctorReport): string[] {
  const lines = [
    `${c.bold('kuwasafe doctor')} ${c.dim(`v${report.kuwasafeVersion} · node ${report.nodeVersion.replace(/^v/, '')} · ${report.platform}`)}`,
    '',
  ];
  for (const check of report.checks) {
    lines.push(`${ICON[check.status]} ${c.bold(check.title)}: ${check.message}`);
    if (check.hint && check.status !== 'pass') lines.push(`    ${c.dim(`→ ${check.hint}`)}`);
  }
  const failed = report.checks.filter((check) => check.status === 'fail').length;
  const warned = report.checks.filter((check) => check.status === 'warn').length;
  lines.push(
    '',
    failed > 0
      ? c.red(`${failed} problem(s) need attention.`)
      : warned > 0
        ? c.yellow(`No blocking problems, ${warned} suggestion(s).`)
        : c.green('Everything looks good.'),
  );
  return lines;
}
