import { Command, CommanderError, InvalidArgumentError, Option } from 'commander';
import {
  CancelledError,
  ExitCode,
  KUWASAFE_VERSION,
  colors as c,
  createProcessAbort,
  describeError,
} from '@kuwasafe/core';
import {
  REPORT_FORMATS,
  RUNNER_IDS,
  SECURITY_REPORT_FORMATS,
  type ReportFormat,
  type RunnerId,
  type KuwasafeUserConfig,
} from '@kuwasafe/config';
import { createCliContext, type CliContext } from './context.js';
import { openSession, type GlobalOptions } from './session.js';

const SECURITY_REPORT_FORMATS_HELP = SECURITY_REPORT_FORMATS.join(', ');

function collect(value: string, previous: string[]): string[] {
  previous.push(value);
  return previous;
}

function toInt(min: number, max = Number.MAX_SAFE_INTEGER): (value: string) => number {
  return (value) => {
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < min || parsed > max)
      throw new InvalidArgumentError(`Expected an integer between ${min} and ${max}.`);
    return parsed;
  };
}

function toPercent(value: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100)
    throw new InvalidArgumentError('Expected a number between 0 and 100.');
  return parsed;
}

function toFormats(value: string): ReportFormat[] {
  const formats = value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  for (const format of formats) {
    if (!(REPORT_FORMATS as readonly string[]).includes(format)) {
      throw new InvalidArgumentError(
        `Unknown report format "${format}". Choose from: ${REPORT_FORMATS.join(', ')}.`,
      );
    }
  }
  return formats as ReportFormat[];
}

interface CommonOptions {
  cwd?: string;
  config?: string;
  verbose?: boolean;
  runner?: RunnerId;
  framework?: string;
  thresholdLines?: number;
  thresholdBranches?: number;
  thresholdFunctions?: number;
  thresholdStatements?: number;
  perFile?: boolean;
}

function globalOptionsFrom(options: CommonOptions): GlobalOptions {
  const thresholds: NonNullable<NonNullable<KuwasafeUserConfig['coverage']>['thresholds']> = {};
  if (options.thresholdLines !== undefined) thresholds.lines = options.thresholdLines;
  if (options.thresholdBranches !== undefined) thresholds.branches = options.thresholdBranches;
  if (options.thresholdFunctions !== undefined) thresholds.functions = options.thresholdFunctions;
  if (options.thresholdStatements !== undefined)
    thresholds.statements = options.thresholdStatements;
  const coverage: NonNullable<KuwasafeUserConfig['coverage']> = {};
  if (Object.keys(thresholds).length > 0) coverage.thresholds = thresholds;
  if (options.perFile) coverage.perFile = true;
  const global: GlobalOptions = {};
  if (options.cwd) global.cwd = options.cwd;
  if (options.config) global.config = options.config;
  if (options.runner) global.runner = options.runner;
  if (options.framework) global.framework = options.framework;
  if (Object.keys(coverage).length > 0) global.overrides = { coverage };
  return global;
}

function addThresholdOptions(command: Command): Command {
  return command
    .addOption(
      new Option(
        '--threshold-lines <percent>',
        'fail when line coverage is below this percentage',
      ).argParser(toPercent),
    )
    .addOption(
      new Option(
        '--threshold-branches <percent>',
        'fail when branch coverage is below this percentage',
      ).argParser(toPercent),
    )
    .addOption(
      new Option(
        '--threshold-functions <percent>',
        'fail when function coverage is below this percentage',
      ).argParser(toPercent),
    )
    .addOption(
      new Option(
        '--threshold-statements <percent>',
        'fail when statement coverage is below this percentage',
      ).argParser(toPercent),
    )
    .option('--per-file', 'apply coverage thresholds to every file instead of the total');
}

function addRunnerOptions(command: Command): Command {
  return command
    .addOption(new Option('--runner <name>', 'test runner to use').choices([...RUNNER_IDS]))
    .option('--framework <id>', 'framework adapter to use instead of auto-detection');
}

export interface ProgramHooks {
  setExitCode(code: number): void;
  passthrough: string[];
}

export function buildProgram(ctx: CliContext, hooks: ProgramHooks): Command {
  const program = new Command();
  program
    .name('kuwasafe')
    .description(
      'Universal testing toolkit for JavaScript and TypeScript: set up, generate, run, cover and report.',
    )
    .version(KUWASAFE_VERSION, '-v, --version', 'print the kuwasafe JS version')
    .option('--cwd <dir>', 'run as if started in this directory')
    .option('--config <file>', 'path to a kuwasafe config file')
    .option('--verbose', 'print debug output and stack traces')
    .showHelpAfterError('(run with --help for usage)')
    .exitOverride()
    .configureOutput({
      writeOut: (text) => ctx.out(text.replace(/\n$/, '')),
      writeErr: (text) => ctx.err(text.replace(/\n$/, '')),
      outputError: (text, write) => write(c.red(text.replace(/\n$/, ''))),
    })
    .addHelpText(
      'after',
      `
Examples:
  $ kuwasafe init                      Detect your framework and set up testing
  $ kuwasafe test --coverage           Run tests with coverage
  $ kuwasafe generate src/utils        Generate tests for a folder
  $ kuwasafe doctor                    Check your environment and setup

Docs: https://github.com/abdillah14/kuwasafe#readme`,
    );

  const sessionFor = (command: Command) => {
    const options = command.optsWithGlobals() as CommonOptions;
    return openSession(ctx, globalOptionsFrom(options));
  };

  // init ------------------------------------------------------------------------------------
  addRunnerOptions(
    program
      .command('init')
      .description('detect the project and set up testing (never overwrites existing files)')
      .option('-y, --yes', 'accept all defaults, including installing missing dev dependencies')
      .option('--dry-run', 'show what would happen without changing anything')
      .option('--install', 'install missing dev dependencies')
      .option('--no-install', 'never install dependencies (print the command instead)')
      .option('--scripts', 'add "test" and "test:coverage" scripts to package.json')
      .option('--no-scripts', 'do not touch package.json scripts')
      .option('--gitignore', 'add coverage/report folders to .gitignore')
      .option('--no-gitignore', 'do not touch .gitignore')
      .option('--no-examples', 'skip setup and example test files')
      .option('--no-interactive', 'never ask questions')
      .option('--force', 'replace setup/example files that kuwasafe created earlier')
      .addOption(
        new Option('--format <format>', 'format of kuwasafe.config')
          .choices(['auto', 'ts', 'js', 'json'])
          .default('auto'),
      ),
  ).action(async (_options: unknown, command: Command) => {
    const options = command.optsWithGlobals() as CommonOptions & Record<string, unknown>;
    const { runInit, formatInitResult } = await import('./init.js');
    const session = await sessionFor(command);
    const result = await runInit(ctx, session, {
      yes: Boolean(options['yes']),
      dryRun: Boolean(options['dryRun']),
      ...(options['install'] !== undefined ? { install: Boolean(options['install']) } : {}),
      ...(options['scripts'] !== undefined ? { scripts: Boolean(options['scripts']) } : {}),
      ...(options['gitignore'] !== undefined ? { gitignore: Boolean(options['gitignore']) } : {}),
      examples: options['examples'] !== false,
      interactive: options['interactive'] !== false,
      force: Boolean(options['force']),
      format: options['format'] as 'auto' | 'ts' | 'js' | 'json',
      ...(options.runner ? { runner: options.runner } : {}),
    });
    for (const line of formatInitResult(result)) ctx.out(line);
  });

  // test ------------------------------------------------------------------------------------
  addThresholdOptions(
    addRunnerOptions(
      program
        .command('test [files...]')
        .description('run tests (Vitest or Jest) and report the results')
        .option('-t, --filter <pattern>', 'only run tests whose name matches')
        .option('-w, --watch', 'watch files and re-run affected tests')
        .option('-c, --coverage', 'collect coverage')
        .option('--no-coverage', 'do not collect coverage')
        .option('--changed', 'only run tests related to changed files (needs git)')
        .option('--sequential', 'run test files one at a time')
        .addOption(
          new Option('--retry <n>', 'retry failing tests (Vitest)').argParser(toInt(0, 10)),
        )
        .addOption(
          new Option(
            '--rerun-failed [n]',
            'run failed test files again (up to n times, default 1); tests that then pass are reported as flaky',
          )
            .argParser(toInt(1, 5))
            .preset(1),
        )
        .option('--fail-on-flaky', 'exit with a failure code when a flaky test is found')
        .addOption(
          new Option('--timeout <ms>', 'per-test timeout in milliseconds').argParser(toInt(1)),
        )
        .option('--bail', 'stop after the first failing test file')
        .addOption(
          new Option(
            '--reporter <formats>',
            `comma-separated report formats (${REPORT_FORMATS.join(', ')})`,
          ).argParser(toFormats),
        )
        .option('--json', 'print the machine-readable report to stdout')
        .option('--e2e', 'run end-to-end tests with Playwright (experimental)')
        .option('-u, --update-snapshots', 'update snapshots')
        .addHelpText('after', '\nArguments after "--" are passed to the runner unchanged.'),
    ),
  ).action(async (files: string[], _options: unknown, command: Command) => {
    const options = command.optsWithGlobals() as CommonOptions & Record<string, unknown>;
    const { runTestCommand } = await import('./test-command.js');
    const session = await sessionFor(command);
    const result = await runTestCommand(ctx, session, {
      files,
      ...(options['filter'] ? { filter: String(options['filter']) } : {}),
      watch: Boolean(options['watch']),
      ...(options['coverage'] !== undefined ? { coverage: Boolean(options['coverage']) } : {}),
      changed: Boolean(options['changed']),
      sequential: Boolean(options['sequential']),
      ...(options['retry'] !== undefined ? { retry: Number(options['retry']) } : {}),
      ...(options['rerunFailed'] !== undefined
        ? { rerunFailed: Number(options['rerunFailed']) }
        : {}),
      ...(options['failOnFlaky'] ? { failOnFlaky: true } : {}),
      ...(options['timeout'] !== undefined ? { timeout: Number(options['timeout']) } : {}),
      ...(options['bail'] ? { bail: true } : {}),
      ...(options['reporter'] ? { reporters: options['reporter'] as ReportFormat[] } : {}),
      json: Boolean(options['json']),
      e2e: Boolean(options['e2e']),
      updateSnapshots: Boolean(options['updateSnapshots']),
      ...(hooks.passthrough.length > 0 ? { passthrough: hooks.passthrough } : {}),
      verbose: Boolean(options.verbose),
    });
    hooks.setExitCode(result.exitCode);
  });

  // generate --------------------------------------------------------------------------------
  addRunnerOptions(
    program
      .command('generate [targets...]')
      .alias('gen')
      .description(
        'generate test files for source files or folders (never overwrites existing tests)',
      )
      .option('--dry-run', 'show what would be generated without writing files')
      .option('--overwrite', 'replace test files that already exist at the target path')
      .option('--ai', 'improve generated tests with the configured AI provider (opt-in)')
      .option('--no-edge-cases', 'skip edge-case tests derived from the source (branches, throws)')
      .option(
        '--verify',
        'run the new test files and turn any generated test that fails into an it.todo',
      )
      .addOption(new Option('--style <style>', 'test file style').choices(['bdd', 'flat']))
      .option('-y, --yes', 'confirm prompts, including sending code to an AI provider')
      .option('--no-interactive', 'never ask questions')
      .option('--json', 'print results as JSON'),
  ).action(async (targets: string[], _options: unknown, command: Command) => {
    const options = command.optsWithGlobals() as CommonOptions & Record<string, unknown>;
    const { runGenerateCommand, formatGenerateResult } = await import('./generate-command.js');
    const session = await sessionFor(command);
    const result = await runGenerateCommand(ctx, session, {
      targets,
      dryRun: Boolean(options['dryRun']),
      overwrite: Boolean(options['overwrite']),
      ...(options['ai'] ? { ai: true } : {}),
      ...(options['verify'] ? { verify: true } : {}),
      ...(options['edgeCases'] === false ? { edgeCases: false } : {}),
      ...(options['style'] ? { style: options['style'] as 'bdd' | 'flat' } : {}),
      yes: Boolean(options['yes']),
      interactive: options['interactive'] !== false,
      verbose: Boolean(options.verbose),
      ...(options.framework ? { framework: options.framework } : {}),
    });
    if (options['json']) ctx.out(JSON.stringify(result.items, null, 2));
    else
      for (const line of formatGenerateResult(result.items, { dryRun: Boolean(options['dryRun']) }))
        ctx.out(line);
    hooks.setExitCode(result.exitCode);
  });

  // coverage --------------------------------------------------------------------------------
  addThresholdOptions(
    addRunnerOptions(
      program
        .command('coverage')
        .description('run tests with coverage, or analyse the last coverage output')
        .option('--no-run', 'do not run tests; analyse the existing coverage output')
        .addOption(
          new Option('--reporter <formats>', 'comma-separated report formats').argParser(toFormats),
        )
        .option('--json', 'print machine-readable output'),
    ),
  ).action(async (_options: unknown, command: Command) => {
    const options = command.optsWithGlobals() as CommonOptions & Record<string, unknown>;
    const session = await sessionFor(command);
    if (options['run'] === false) {
      const { analyzeCoverage } = await import('./info-commands.js');
      const analysis = await analyzeCoverage(ctx, session, { json: Boolean(options['json']) });
      if (analysis.json !== undefined) ctx.out(JSON.stringify(analysis.json, null, 2));
      else for (const line of analysis.lines) ctx.out(line);
      hooks.setExitCode(analysis.exitCode);
      return;
    }
    const { runTestCommand } = await import('./test-command.js');
    const result = await runTestCommand(ctx, session, {
      coverage: true,
      json: Boolean(options['json']),
      ...(options['reporter'] ? { reporters: options['reporter'] as ReportFormat[] } : {}),
      ...(hooks.passthrough.length > 0 ? { passthrough: hooks.passthrough } : {}),
      verbose: Boolean(options.verbose),
    });
    hooks.setExitCode(result.exitCode);
  });

  // report ----------------------------------------------------------------------------------
  program
    .command('report')
    .description('re-create reports (HTML, JSON, JUnit) from the last test run')
    .addOption(
      new Option(
        '-f, --format <formats>',
        `comma-separated formats (${REPORT_FORMATS.join(', ')})`,
      ).argParser(toFormats),
    )
    .option('-o, --output <dir>', 'output directory (inside the project)')
    .action(async (_options: unknown, command: Command) => {
      const options = command.optsWithGlobals() as CommonOptions & Record<string, unknown>;
      const { runReportCommand } = await import('./info-commands.js');
      const session = await sessionFor(command);
      const result = await runReportCommand(ctx, session, {
        ...(options['format'] ? { formats: options['format'] as ReportFormat[] } : {}),
        ...(options['output'] ? { output: String(options['output']) } : {}),
      });
      if (result.terminal) ctx.out(result.terminal);
      for (const file of result.written) ctx.out(`${c.green('✔')} ${file.relPath}`);
    });

  // security --------------------------------------------------------------------------------
  const security = program
    .command('security')
    .description('scan the project for security weaknesses and known vulnerabilities')
    .option('--json', 'print machine-readable output')
    .option('--quiet', 'suppress the terminal report')
    .option('--verbose', 'verbose scanner progress')
    .option('--changed', 'only scan files changed according to git')
    .option('--online', 'allow online dependency lookups')
    .option('--offline', 'skip online dependency lookups')
    .option('--ci', 'non-interactive CI mode')
    .option('--yes', 'confirm destructive security actions (baseline write, auto-fix)')
    .option('--dry-run', 'show fix patches without writing files')
    .option('--baseline', 'apply the baseline file when scanning')
    .option('--write-baseline', 'write current findings to the baseline file (requires --yes)')
    .option(
      '--fail-on <severity>',
      'fail when findings reach this severity (critical|high|medium|low)',
    )
    .option('--severity <severity>', 'only show findings at or above this severity')
    .option('-f, --format <formats>', `comma-separated formats (${SECURITY_REPORT_FORMATS_HELP})`)
    .option('-o, --output <dir>', 'security report directory (inside the project)')
    .option('--include <glob>', 'only scan matching paths (repeatable)', collect, [])
    .option('--exclude <glob>', 'exclude matching paths (repeatable)', collect, [])
    .option(
      '--approve-remote <host>',
      'authorize DAST against a remote host (repeatable)',
      collect,
      [],
    )
    .option('--rule <id>', 'limit fix/scan helpers to one rule or finding id')
    .option('--all', 'enable every non-DAST scanner for this run')
    .action(async (_options: unknown, command: Command) => {
      await runSecurityAction(command, 'all');
    });

  for (const profile of [
    'scan',
    'sast',
    'dependencies',
    'secrets',
    'config',
    'api',
    'auth',
    'dast',
  ] as const) {
    security
      .command(profile)
      .description(
        profile === 'scan'
          ? 'run the configured security scanners'
          : `run the ${profile} security scanner`,
      )
      .action(async (_options: unknown, command: Command) => {
        const mapped =
          profile === 'scan' ? 'all' : profile === 'config' ? 'configuration' : profile;
        await runSecurityAction(command.parent ?? command, mapped);
      });
  }
  security
    .command('rules')
    .description('list security rules')
    .option('--json', 'print machine-readable output')
    .option('--scanner <id>', 'only rules for one scanner')
    .action(async (_options: unknown, command: Command) => {
      const options = command.optsWithGlobals() as Record<string, unknown>;
      const { runSecurityRulesCommand } = await import('./security-command.js');
      const result = await runSecurityRulesCommand({
        json: Boolean(options['json']),
        ...(options['scanner'] ? { scanner: String(options['scanner']) } : {}),
      });
      for (const line of result.lines) ctx.out(line);
      hooks.setExitCode(result.exitCode);
    });
  security
    .command('report')
    .description('re-render reports from the last security scan')
    .action(async (_options: unknown, command: Command) => {
      const options = securityOpts(command);
      const { runSecurityReportCommand } = await import('./security-command.js');
      const session = await sessionFor(command);
      const result = await runSecurityReportCommand(ctx, session, options);
      for (const line of result.lines) ctx.out(line);
      hooks.setExitCode(result.exitCode);
    });
  security
    .command('fix')
    .description('explain findings and preview or apply supported auto-fixes')
    .action(async (_options: unknown, command: Command) => {
      const options = securityOpts(command);
      const { runSecurityFixCommand } = await import('./security-command.js');
      const session = await sessionFor(command);
      const result = await runSecurityFixCommand(ctx, session, options);
      for (const line of result.lines) ctx.out(line);
      hooks.setExitCode(result.exitCode);
    });
  security
    .command('verify')
    .description('re-run a security scan to check whether findings remain')
    .action(async (_options: unknown, command: Command) => {
      await runSecurityAction(command.parent ?? command, 'all');
    });
  security
    .command('baseline')
    .description('write current findings to the baseline file (requires --yes)')
    .action(async (_options: unknown, command: Command) => {
      const options = securityOpts(command);
      options.writeBaseline = true;
      const { runSecurityCommand } = await import('./security-command.js');
      const session = await sessionFor(command);
      const result = await runSecurityCommand(ctx, session, options);
      for (const line of result.lines) ctx.out(line);
      hooks.setExitCode(result.exitCode);
    });
  security
    .command('explain')
    .description('optional AI explanations for the last scan (disabled unless security.ai.enabled)')
    .action(async (_options: unknown, command: Command) => {
      const options = securityOpts(command);
      const { runSecurityExplainCommand } = await import('./security-command.js');
      const session = await sessionFor(command);
      const result = await runSecurityExplainCommand(ctx, session, options);
      for (const line of result.lines) ctx.out(line);
      hooks.setExitCode(result.exitCode);
    });
  security
    .command('doctor')
    .description('check the security configuration')
    .action(async (_options: unknown, command: Command) => {
      const { runSecurityDoctorCommand } = await import('./security-command.js');
      const session = await sessionFor(command);
      const result = await runSecurityDoctorCommand(ctx, session);
      for (const line of result.lines) ctx.out(line);
      hooks.setExitCode(result.exitCode);
    });

  async function runSecurityAction(command: Command, profile: string): Promise<void> {
    const options = securityOpts(command);
    options.profile = profile as never;
    const { runSecurityCommand } = await import('./security-command.js');
    const session = await sessionFor(command);
    const result = await runSecurityCommand(ctx, session, options);
    for (const line of result.lines) ctx.out(line);
    hooks.setExitCode(result.exitCode);
  }

  function securityOpts(command: Command): import('./security-command.js').SecurityCommandOptions {
    const root = command.parent?.optsWithGlobals?.() ?? command.optsWithGlobals();
    const options = { ...root, ...command.optsWithGlobals() } as CommonOptions &
      Record<string, unknown>;
    const formats =
      typeof options['format'] === 'string'
        ? String(options['format'])
            .split(',')
            .map((part) => part.trim())
            .filter(Boolean)
        : Array.isArray(options['format'])
          ? (options['format'] as string[])
          : undefined;
    return {
      ...(options['json'] ? { json: true } : {}),
      ...(options['quiet'] ? { quiet: true } : {}),
      ...(options['verbose'] ? { verbose: true } : {}),
      ...(options['changed'] ? { changed: true } : {}),
      ...(options['online'] ? { online: true } : {}),
      ...(options['offline'] ? { offline: true } : {}),
      ...(options['ci'] ? { ci: true } : {}),
      ...(options['yes'] ? { yes: true } : {}),
      ...(options['dryRun'] ? { dryRun: true } : {}),
      ...(options['baseline'] ? { baseline: true } : {}),
      ...(options['writeBaseline'] ? { writeBaseline: true } : {}),
      ...(options['failOn'] ? { failOn: String(options['failOn']) as never } : {}),
      ...(options['severity'] ? { severity: String(options['severity']) as never } : {}),
      ...(formats ? { formats: formats as never } : {}),
      ...(options['output'] ? { output: String(options['output']) } : {}),
      ...(Array.isArray(options['include']) && options['include'].length
        ? { include: options['include'] as string[] }
        : {}),
      ...(Array.isArray(options['exclude']) && options['exclude'].length
        ? { exclude: options['exclude'] as string[] }
        : {}),
      ...(Array.isArray(options['approveRemote']) && options['approveRemote'].length
        ? { approveRemote: options['approveRemote'] as string[] }
        : {}),
      ...(options['rule'] ? { rule: String(options['rule']) } : {}),
      ...(options['all'] ? { all: true } : {}),
    };
  }

  // flaky -----------------------------------------------------------------------------------
  program
    .command('flaky')
    .description('list tests that fail intermittently, from the recorded run history')
    .addOption(
      new Option('--window <n>', 'number of most recent runs to analyse (default 30)').argParser(
        toInt(2, 500),
      ),
    )
    .option('--fail', 'exit with a failure code when a confirmed flaky test exists')
    .option('--json', 'print machine-readable output')
    .action(async (_options: unknown, command: Command) => {
      const options = command.optsWithGlobals() as CommonOptions & Record<string, unknown>;
      const { runFlakyCommand } = await import('./flaky-command.js');
      const session = await sessionFor(command);
      const result = await runFlakyCommand(ctx, session, {
        ...(options['window'] !== undefined ? { window: Number(options['window']) } : {}),
        fail: Boolean(options['fail']),
      });
      if (options['json']) ctx.out(JSON.stringify(result.report, null, 2));
      else for (const line of result.lines) ctx.out(line);
      hooks.setExitCode(result.exitCode);
    });

  // doctor ----------------------------------------------------------------------------------
  program
    .command('doctor')
    .description('check your environment and testing setup')
    .option('--json', 'print machine-readable output')
    .action(async (_options: unknown, command: Command) => {
      const options = command.optsWithGlobals() as CommonOptions & Record<string, unknown>;
      const { runDoctor, formatDoctorReport } = await import('./doctor.js');
      const session = await sessionFor(command);
      const report = await runDoctor(ctx, session);
      if (options['json']) ctx.out(JSON.stringify(report, null, 2));
      else for (const line of formatDoctorReport(report)) ctx.out(line);
      hooks.setExitCode(report.ok ? ExitCode.Success : ExitCode.Environment);
    });

  // detect ----------------------------------------------------------------------------------
  program
    .command('detect')
    .description('show the detected framework, language, package manager and workspaces')
    .option('--framework <id>', 'framework adapter to use instead of auto-detection')
    .option('--json', 'print machine-readable output')
    .action(async (_options: unknown, command: Command) => {
      const options = command.optsWithGlobals() as CommonOptions & Record<string, unknown>;
      const { formatDetection } = await import('./info-commands.js');
      const session = await sessionFor(command);
      if (options['json'])
        ctx.out(
          JSON.stringify(
            { ...session.detection, selected: session.adapter.id, runner: session.runner },
            (key, value: unknown) => (key === 'fs' ? undefined : value),
            2,
          ),
        );
      else for (const line of formatDetection(session.detection, session.adapter.id)) ctx.out(line);
    });

  // config ----------------------------------------------------------------------------------
  program
    .command('config')
    .description('print the resolved configuration')
    .option('--schema', 'print the JSON Schema of the configuration')
    .option('--path', 'print the path of the config file in use')
    .action(async (_options: unknown, command: Command) => {
      const options = command.optsWithGlobals() as CommonOptions & Record<string, unknown>;
      const { renderConfigSchema, renderResolvedConfig } = await import('./info-commands.js');
      if (options['schema']) {
        ctx.out(renderConfigSchema());
        return;
      }
      const session = await sessionFor(command);
      if (options['path']) {
        if (!session.loaded.filePath) {
          ctx.err(
            session.loaded.source === 'package.json'
              ? 'Configuration comes from the "kuwasafe" field of package.json.'
              : 'No config file found; defaults are in use.',
          );
          hooks.setExitCode(ExitCode.Usage);
          return;
        }
        ctx.out(session.loaded.filePath);
        return;
      }
      ctx.err(
        c.dim(
          `source: ${session.loaded.source}${session.loaded.filePath ? ` (${session.loaded.filePath})` : ''}`,
        ),
      );
      ctx.out(renderResolvedConfig(session));
    });

  // clean -----------------------------------------------------------------------------------
  program
    .command('clean')
    .description('remove coverage output and reports (never source or test files)')
    .option('--dry-run', 'show what would be removed')
    .option('--all', 'also remove .kuwasafe (run history)')
    .action(async (_options: unknown, command: Command) => {
      const options = command.optsWithGlobals() as CommonOptions & Record<string, unknown>;
      const { runClean } = await import('./info-commands.js');
      const session = await sessionFor(command);
      const results = await runClean(ctx, session, {
        dryRun: Boolean(options['dryRun']),
        all: Boolean(options['all']),
      });
      for (const result of results) {
        const label =
          result.status === 'skipped-exists'
            ? c.dim('absent')
            : options['dryRun']
              ? c.cyan('would remove')
              : c.green('removed');
        ctx.out(`${label.padEnd(22)} ${result.relPath}`);
      }
    });

  // list ------------------------------------------------------------------------------------
  program
    .command('list [what]')
    .description('list test files (default), framework adapters, or kuwasafe-generated tests')
    .option('--json', 'print machine-readable output')
    .action(async (what: string | undefined, _options: unknown, command: Command) => {
      const options = command.optsWithGlobals() as CommonOptions & Record<string, unknown>;
      const kind = what ?? 'tests';
      if (!['tests', 'adapters', 'generated'].includes(kind)) {
        throw new InvalidArgumentError(
          `Unknown list target "${kind}". Choose from: tests, adapters, generated.`,
        );
      }
      const { runList, formatList } = await import('./info-commands.js');
      const session = await sessionFor(command);
      const result = await runList(ctx, session, kind as 'tests' | 'adapters' | 'generated');
      if (options['json']) ctx.out(JSON.stringify(result.items, null, 2));
      else for (const line of formatList(result)) ctx.out(line);
    });

  return program;
}

/** Splits `kuwasafe test a b -- --silent` into the part Commander parses and the runner passthrough. */
export function splitPassthrough(argv: string[]): { args: string[]; passthrough: string[] } {
  const index = argv.indexOf('--');
  return index === -1
    ? { args: argv, passthrough: [] }
    : { args: argv.slice(0, index), passthrough: argv.slice(index + 1) };
}

/** Runs the CLI with the given arguments (without `node` and the script path) and returns the exit code. */
export async function run(
  argv: string[],
  baseContext: CliContext = createCliContext(),
): Promise<number> {
  const { args, passthrough } = splitPassthrough(argv);
  const abort = baseContext.signal ? undefined : createProcessAbort();
  const ctx: CliContext = abort ? { ...baseContext, signal: abort.controller.signal } : baseContext;
  let exitCode: number = ExitCode.Success;
  const program = buildProgram(ctx, { setExitCode: (code) => (exitCode = code), passthrough });
  try {
    await program.parseAsync(args, { from: 'user' });
  } catch (error) {
    if (error instanceof CommanderError) {
      exitCode =
        error.exitCode === 0 ||
        error.code === 'commander.helpDisplayed' ||
        error.code === 'commander.version' ||
        error.code === 'commander.help'
          ? 0
          : ExitCode.Usage;
    } else if (error instanceof CancelledError || ctx.signal?.aborted) {
      ctx.err(c.yellow('Cancelled.'));
      exitCode = ExitCode.Cancelled;
    } else {
      const described = describeError(error);
      ctx.err(`${c.red(c.bold('error'))} ${described.message}`);
      if (described.hint) ctx.err(`${c.dim('hint')}  ${described.hint}`);
      if (args.includes('--verbose') && described.stack) ctx.err(c.dim(described.stack));
      exitCode = described.exitCode;
    }
  } finally {
    abort?.dispose();
  }
  return exitCode;
}
