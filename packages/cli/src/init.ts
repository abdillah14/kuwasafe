import path from 'node:path';
import { renderConfigFile, type RunnerId } from '@kuwasafe/config';
import {
  DependencyError,
  SafeWriter,
  KUWASAFE_VERSION,
  UsageError,
  buildInstallCommand,
  colors as c,
  formatCommand,
  satisfiesRange,
  type AdapterContext,
  type DependencySpec,
  type WriteStatus,
} from '@kuwasafe/core';
import { renderRunnerConfig } from '@kuwasafe/runner';
import { createPrompter, type CliContext } from './context.js';
import type { Session } from './session.js';

export interface InitOptions {
  /** Accept every default answer (including installing missing dependencies). */
  yes?: boolean;
  /** Describe what would happen without touching the disk or running commands. */
  dryRun?: boolean;
  /** `true` installs missing dependencies, `false` never does, `undefined` asks. */
  install?: boolean;
  /** Replace files kuwasafe generated before (never touches an existing runner configuration). */
  force?: boolean;
  /** Add `test` scripts to package.json. `undefined` asks. */
  scripts?: boolean;
  /** Add report/coverage folders to .gitignore. `undefined` asks. */
  gitignore?: boolean;
  /** Write setup and example test files (default true). */
  examples?: boolean;
  /** Prompt for decisions. `false` never prompts. */
  interactive?: boolean;
  runner?: RunnerId;
  /** Format of the generated kuwasafe config file. */
  format?: 'auto' | 'ts' | 'js' | 'json';
}

export type InitFileStatus = WriteStatus | 'kept-existing';

export interface InitFile {
  path: string;
  status: InitFileStatus;
  purpose: string;
}

export interface InitResult {
  adapterId: string;
  adapterName: string;
  runner: RunnerId;
  runnerReason: string;
  language: 'ts' | 'js';
  environment: string;
  files: InitFile[];
  /** Dependencies that are not installed yet. */
  missing: DependencySpec[];
  /** Dependencies already installed at a compatible version. */
  satisfied: string[];
  installCommand?: string;
  installed: boolean;
  scriptsAdded: string[];
  gitignoreAdded: string[];
  /** Manual steps for an existing runner configuration. */
  manualSteps: string[];
  warnings: string[];
  limitations: string[];
  dryRun: boolean;
}

const NPM_PLACEHOLDER_TEST = /no test specified/;
const GITIGNORE_ENTRIES = ['coverage', '.kuwasafe', 'kuwasafe-report'];

function dedupe(specs: DependencySpec[]): DependencySpec[] {
  const byName = new Map<string, DependencySpec>();
  for (const spec of specs) if (!byName.has(spec.name)) byName.set(spec.name, spec);
  return [...byName.values()];
}

function detectIndent(text: string): string | number {
  const match = /^([ \t]+)"/m.exec(text);
  return match?.[1] ?? 2;
}

/** Scaffolds kuwasafe for the project. Additive by design: existing files are never replaced. */
export async function runInit(
  ctx: CliContext,
  session: Session,
  options: InitOptions = {},
): Promise<InitResult> {
  const dryRun = options.dryRun ?? false;
  const prompter = createPrompter(ctx, {
    yes: options.yes ?? false,
    interactive: options.interactive ?? true,
  });
  const { adapter, project, config, rootDir } = session;
  const runner = options.runner ?? session.runner.runner;
  const warnings: string[] = [];
  const files: InitFile[] = [];

  if (!adapter.supportedRunners.includes(runner)) {
    throw new UsageError(`${adapter.displayName} does not support the ${runner} runner.`, {
      hint: `Supported runners: ${adapter.supportedRunners.join(', ')}`,
    });
  }
  const canScaffold = adapter.scaffoldRunners.includes(runner);
  const existingRunnerConfig = session.existing[runner].configFile;
  if (!canScaffold && !existingRunnerConfig) {
    throw new UsageError(
      `kuwasafe can only scaffold ${adapter.scaffoldRunners.join(' or ')} for ${adapter.displayName}.`,
      {
        hint: `Re-run with --runner ${adapter.scaffoldRunners[0] ?? 'vitest'}, or create a ${runner} configuration yourself.`,
      },
    );
  }
  const adapterContext: AdapterContext = {
    project,
    config,
    runner,
    language: session.language,
    environment: session.environment,
  };
  const writer = new SafeWriter({ rootDir, fs: ctx.fs, dryRun });
  const record = (relPath: string, status: InitFileStatus, purpose: string): void =>
    void files.push({ path: relPath, status, purpose });

  // 1. Runner configuration ------------------------------------------------------------------
  const manualSteps: string[] = [];
  const runnerSpec = adapter.runnerConfig(adapterContext);
  if (existingRunnerConfig) {
    record(
      existingRunnerConfig,
      'kept-existing',
      `Your existing ${runner} configuration (not modified)`,
    );
    if (runnerSpec.environment !== 'node')
      manualSteps.push(
        `Set the test environment to "${runnerSpec.environment}" in ${existingRunnerConfig}.`,
      );
    for (const plugin of runnerSpec.plugins)
      manualSteps.push(
        `Add the ${plugin.from} plugin (${plugin.call}) to ${existingRunnerConfig}.`,
      );
    if (runnerSpec.setupFiles.length > 0 && canScaffold)
      manualSteps.push(
        `Register the setup file(s) in ${existingRunnerConfig}: ${runnerSpec.setupFiles.join(', ')}.`,
      );
  } else {
    const viteFile =
      runner === 'vitest'
        ? project.rootEntries.find((entry) => /^vite\.config\.[cm]?[jt]s$/.test(entry))
        : undefined;
    const viteSource = viteFile ? ((await project.readFile(viteFile)) ?? '') : '';
    const rendered = renderRunnerConfig(runner, runnerSpec, {
      config,
      typescript: session.language === 'ts',
      ...(viteFile ? { viteConfig: { file: viteFile, pluginSources: [viteSource] } } : {}),
    });
    const result = await writer.write(rendered.fileName, rendered.content, { overwrite: false });
    record(
      result.relPath,
      result.status,
      viteFile
        ? `${runner} configuration extending your ${viteFile}`
        : `${runner} configuration for ${adapter.displayName}`,
    );
  }

  // 2. Setup files and examples ----------------------------------------------------------------
  if (canScaffold && options.examples !== false) {
    for (const file of adapter.scaffold(adapterContext)) {
      const result = await writer.write(file.path, file.content, {
        overwrite: options.force ?? false,
      });
      record(result.relPath, result.status, file.purpose);
    }
  } else if (!canScaffold) {
    warnings.push(
      `Example tests are not generated for ${adapter.displayName} with ${runner}; setup is limited to the kuwasafe configuration.`,
    );
  }

  // 3. kuwasafe configuration -------------------------------------------------------------------
  const sourceOfConfig = session.loaded.source;
  if (sourceOfConfig !== 'defaults') {
    record(
      session.loaded.filePath
        ? path.relative(rootDir, session.loaded.filePath).replace(/\\/g, '/')
        : 'package.json',
      'kept-existing',
      'Existing kuwasafe configuration (not modified)',
    );
  } else {
    const format =
      options.format && options.format !== 'auto'
        ? options.format
        : session.language === 'ts'
          ? 'ts'
          : 'js';
    const userConfig = { framework: adapter.id, runner };
    const fileName =
      format === 'json'
        ? 'kuwasafe.config.json'
        : format === 'ts'
          ? 'kuwasafe.config.ts'
          : 'kuwasafe.config.mjs';
    const content =
      format === 'json' ? `${JSON.stringify(userConfig, null, 2)}\n` : renderConfigFile(userConfig);
    const result = await writer.write(fileName, content, { overwrite: options.force ?? false });
    record(
      result.relPath,
      result.status,
      'kuwasafe configuration (all other options use defaults)',
    );
  }

  // 4. Dependencies -----------------------------------------------------------------------------
  const selfRange = KUWASAFE_VERSION.includes('dev') ? 'latest' : `^${KUWASAFE_VERSION}`;
  const wanted = dedupe([
    ...adapter
      .dependencies(adapterContext)
      .filter((spec) => !spec.runner || spec.runner === runner),
    {
      name: 'kuwasafe-js',
      range: selfRange,
      reason: 'provides the testing helpers imported by the generated setup and example files',
    },
  ]);
  const missing: DependencySpec[] = [];
  const satisfied: string[] = [];
  for (const spec of wanted) {
    const info = project.dependencies.get(spec.name);
    if (!info) {
      missing.push(spec);
    } else if (!info.installedVersion) {
      warnings.push(
        `${spec.name} is listed in package.json but not installed; run your package manager's install command.`,
      );
    } else {
      satisfied.push(`${spec.name}@${info.installedVersion}`);
      if (spec.range !== 'latest' && !satisfiesRange(info.installedVersion, spec.range)) {
        warnings.push(
          `${spec.name} ${info.installedVersion} is installed; kuwasafe is verified with ${spec.range}. Existing versions are never changed automatically.`,
        );
      }
    }
  }

  let installed = false;
  let installCommand: string | undefined;
  if (missing.length > 0) {
    const command = buildInstallCommand(
      project.packageManager,
      missing.map((spec) => ({ name: spec.name, range: spec.range })),
    );
    installCommand = formatCommand(command);
    let doInstall = options.install;
    if (doInstall === undefined && !dryRun) {
      ctx.err(
        `${c.bold('Missing dependencies')}:\n${missing.map((spec) => `  ${spec.name}@${spec.range}  ${c.dim(`- ${spec.reason}`)}`).join('\n')}`,
      );
      doInstall = await prompter.confirm(`Install them now with "${installCommand}"?`, false);
    }
    if (doInstall && !dryRun) {
      ctx.err(`${c.dim('$')} ${installCommand}`);
      const result = await ctx.exec({
        command: command.command,
        args: command.args,
        cwd: rootDir,
        stdio: 'inherit',
        ...(ctx.signal ? { signal: ctx.signal } : {}),
      });
      if (result.cancelled)
        throw new DependencyError('Installation was cancelled.', { exitCode: 130 });
      if (result.exitCode !== 0) {
        throw new DependencyError(`"${installCommand}" failed with exit code ${result.exitCode}.`, {
          hint: 'Fix the package manager error above and run the command yourself, then re-run "kuwasafe init".',
        });
      }
      installed = true;
    }
  }

  // 5. package.json scripts (with consent) ----------------------------------------------------------
  const scriptsAdded: string[] = [];
  const pkgText = await ctx.fs.readFileIfExists(path.join(rootDir, 'package.json'));
  if (pkgText !== undefined && project.packageJson) {
    const scripts = project.packageJson.scripts ?? {};
    const additions: Record<string, string> = {};
    if (!scripts['test'] || NPM_PLACEHOLDER_TEST.test(scripts['test']))
      additions['test'] = 'kuwasafe test';
    if (!scripts['test:coverage']) additions['test:coverage'] = 'kuwasafe test --coverage';
    if (Object.keys(additions).length > 0) {
      const approved =
        options.scripts ??
        (dryRun
          ? false
          : await prompter.confirm(
              `Add ${Object.keys(additions)
                .map((k) => `"${k}"`)
                .join(' and ')} scripts to package.json?`,
              false,
            ));
      if (approved) {
        if (!dryRun) {
          const parsed = JSON.parse(pkgText) as Record<string, unknown>;
          parsed['scripts'] = { ...scripts, ...additions };
          await writer.write(
            'package.json',
            `${JSON.stringify(parsed, null, detectIndent(pkgText))}${pkgText.endsWith('\n') ? '\n' : ''}`,
            { overwrite: true },
          );
        }
        scriptsAdded.push(...Object.keys(additions));
      }
    }
  }

  // 6. .gitignore (with consent) --------------------------------------------------------------------
  const gitignoreAdded: string[] = [];
  const gitignorePath = path.join(rootDir, '.gitignore');
  const gitignore = await ctx.fs.readFileIfExists(gitignorePath);
  if (gitignore !== undefined) {
    const present = new Set(
      gitignore.split(/\r?\n/).map((line) => line.trim().replace(/^\//, '').replace(/\/$/, '')),
    );
    const toAdd = GITIGNORE_ENTRIES.filter((entry) => !present.has(entry));
    if (toAdd.length > 0) {
      const approved =
        options.gitignore ??
        (dryRun ? false : await prompter.confirm(`Add ${toAdd.join(', ')} to .gitignore?`, false));
      if (approved) {
        if (!dryRun) {
          const separator = gitignore.length === 0 || gitignore.endsWith('\n') ? '' : '\n';
          await writer.write(
            '.gitignore',
            `${gitignore}${separator}\n# kuwasafe\n${toAdd.join('\n')}\n`,
            { overwrite: true },
          );
        }
        gitignoreAdded.push(...toAdd);
      }
    }
  }

  if (project.workspace.isMonorepo) {
    warnings.push(
      'This is a monorepo root. kuwasafe was set up for the root package; run "kuwasafe init --cwd <package>" for individual packages.',
    );
  }
  if (session.language === 'js' && project.packageJson?.type === 'module' && runner === 'jest') {
    warnings.push(
      'Jest with native ES modules is not scaffolded. Use Vitest or configure Jest for ESM yourself.',
    );
  }

  return {
    adapterId: adapter.id,
    adapterName: adapter.displayName,
    runner,
    runnerReason: options.runner ? 'chosen with --runner' : session.runner.reason,
    language: session.language,
    environment: session.environment,
    files,
    missing,
    satisfied,
    ...(installCommand ? { installCommand } : {}),
    installed,
    scriptsAdded,
    gitignoreAdded,
    manualSteps,
    warnings,
    limitations: [...adapter.limitations],
    dryRun,
  };
}

const STATUS_LABEL: Record<InitFileStatus, string> = {
  created: c.green('created'),
  overwritten: c.yellow('overwritten'),
  'skipped-exists': c.yellow('exists (kept)'),
  'would-create': c.cyan('would create'),
  'would-overwrite': c.yellow('would overwrite'),
  'kept-existing': c.dim('existing'),
};

/** Human-readable explanation of what `init` decided and did. */
export function formatInitResult(result: InitResult): string[] {
  const lines: string[] = [];
  lines.push(c.bold(result.dryRun ? 'Dry run: nothing was changed' : 'kuwasafe is set up'), '');
  lines.push(
    `  Framework   ${result.adapterName} ${c.dim(`(${result.language === 'ts' ? 'TypeScript' : 'JavaScript'}, ${result.environment} environment)`)}`,
  );
  lines.push(`  Runner      ${result.runner} ${c.dim(`(${result.runnerReason})`)}`, '');
  lines.push(c.bold('Files'));
  for (const file of result.files)
    lines.push(
      `  ${STATUS_LABEL[file.status].padEnd(24)} ${file.path}  ${c.dim(`- ${file.purpose}`)}`,
    );
  if (result.scriptsAdded.length > 0)
    lines.push(
      `  ${STATUS_LABEL[result.dryRun ? 'would-overwrite' : 'overwritten'].padEnd(24)} package.json  ${c.dim(`- added scripts: ${result.scriptsAdded.join(', ')}`)}`,
    );
  if (result.gitignoreAdded.length > 0)
    lines.push(
      `  ${STATUS_LABEL[result.dryRun ? 'would-overwrite' : 'overwritten'].padEnd(24)} .gitignore  ${c.dim(`- added: ${result.gitignoreAdded.join(', ')}`)}`,
    );

  if (result.missing.length > 0) {
    lines.push('', c.bold(result.installed ? 'Installed dependencies' : 'Dependencies to install'));
    for (const spec of result.missing)
      lines.push(`  ${spec.name}@${spec.range}  ${c.dim(`- ${spec.reason}`)}`);
    if (!result.installed && result.installCommand)
      lines.push('', `  Run: ${c.cyan(result.installCommand)}`);
  }
  if (result.manualSteps.length > 0) {
    lines.push('', c.bold('Manual steps for your existing configuration'));
    for (const step of result.manualSteps) lines.push(`  • ${step}`);
  }
  if (result.warnings.length > 0) {
    lines.push('', c.yellow(c.bold('Warnings')));
    for (const warning of result.warnings) lines.push(`  ! ${warning}`);
  }
  if (result.limitations.length > 0) {
    lines.push('', c.bold(`Good to know (${result.adapterName})`));
    for (const limitation of result.limitations) lines.push(`  • ${limitation}`);
  }
  lines.push('', c.bold('Next steps'));
  if (result.missing.length > 0 && !result.installed)
    lines.push('  1. Install the dependencies listed above.');
  lines.push(
    `  ${result.missing.length > 0 && !result.installed ? '2' : '1'}. Run your tests:        ${c.cyan('npx kuwasafe test')}`,
  );
  lines.push(
    `  ${result.missing.length > 0 && !result.installed ? '3' : '2'}. Generate more tests:   ${c.cyan('npx kuwasafe generate src')}`,
  );
  lines.push(
    `  ${result.missing.length > 0 && !result.installed ? '4' : '3'}. Check coverage:         ${c.cyan('npx kuwasafe test --coverage')}`,
  );
  return lines;
}
