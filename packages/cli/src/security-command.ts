import path from 'node:path';
import { SafeWriter, colors as c, type ProjectFileSystem } from '@kuwasafe/core';
import {
  SECURITY_REPORT_FORMATS,
  type SecurityReportFormat,
  type SecuritySeverityName,
} from '@kuwasafe/config';
import {
  SecurityExit,
  createBaseline,
  evaluateGate,
  exitCodeFor,
  parseSeverity,
  type ScanResult,
} from '@kuwasafe/security-core';
import { runSecurityScan, type SecurityProfile } from '@kuwasafe/security-scanner';
import {
  renderSecurityHtml,
  renderSecurityJson,
  renderSecurityTerminal,
  writeSecurityReports,
} from '@kuwasafe/security-report';
import { allRules, listRules } from '@kuwasafe/security-rules';
import {
  planFix,
  planFixes,
  applyFix,
  rollbackFix,
  verifyFix,
  runProjectTests,
} from '@kuwasafe/security-fixes';
import { explainFindingsWithAi } from '@kuwasafe/security-ai';
import { assertAuthorizedTarget } from '@kuwasafe/security-dast';
import { makeLogger, type CliContext } from './context.js';
import type { Session } from './session.js';

export interface SecurityCommandOptions {
  profile?: SecurityProfile;
  formats?: SecurityReportFormat[];
  severity?: SecuritySeverityName;
  failOn?: SecuritySeverityName;
  json?: boolean;
  quiet?: boolean;
  verbose?: boolean;
  changed?: boolean;
  online?: boolean;
  offline?: boolean;
  include?: string[];
  exclude?: string[];
  approveRemote?: string[];
  baseline?: boolean;
  writeBaseline?: boolean;
  yes?: boolean;
  dryRun?: boolean;
  rule?: string;
  output?: string;
  ci?: boolean;
  all?: boolean;
}

async function changedFiles(ctx: CliContext, rootDir: string): Promise<string[] | undefined> {
  try {
    const result = await ctx.exec({
      command: 'git',
      args: ['diff', '--name-only', '--diff-filter=ACMR', 'HEAD'],
      cwd: rootDir,
      stdio: 'pipe',
      timeoutMs: 20_000,
      env: { GIT_OPTIONAL_LOCKS: '0' },
      ...(ctx.signal ? { signal: ctx.signal } : {}),
    });
    if (result.exitCode !== 0) return undefined;
    return result.stdout
      .split(/\r?\n/)
      .map((line) => line.trim().replace(/\\/g, '/'))
      .filter(Boolean);
  } catch {
    return undefined;
  }
}

async function loadLastScan(
  fs: ProjectFileSystem,
  rootDir: string,
  output: string,
): Promise<ScanResult | undefined> {
  const text = await fs.readFileIfExists(path.join(rootDir, output, 'last-scan.json'));
  if (!text) return undefined;
  try {
    return JSON.parse(text) as ScanResult;
  } catch {
    return undefined;
  }
}

export async function runSecurityCommand(
  ctx: CliContext,
  session: Session,
  options: SecurityCommandOptions = {},
): Promise<{ exitCode: number; result?: ScanResult; lines: string[] }> {
  const scanners = options.all
    ? {
        ...session.config.security.scanners,
        sast: true,
        dependencies: true,
        secrets: true,
        configuration: true,
        api: true,
        auth: true,
      }
    : session.config.security.scanners;
  const config = {
    ...session.config.security,
    scanners,
    include: options.include?.length ? options.include : session.config.security.include,
    exclusions: [...session.config.security.exclusions, ...(options.exclude ?? [])],
  };
  if (options.approveRemote?.length) {
    for (const target of config.dast.targets) {
      assertAuthorizedTarget(target, {
        allowRemote: true,
        approvedHosts: options.approveRemote,
      });
    }
  }

  const logger = makeLogger(ctx, options.verbose ? 'debug' : options.quiet ? 'error' : 'info');
  const files = options.changed ? await changedFiles(ctx, session.rootDir) : undefined;
  const result = await runSecurityScan({
    rootDir: session.rootDir,
    fs: ctx.fs,
    exec: ctx.exec,
    config,
    env: ctx.env,
    logger,
    ...(ctx.signal ? { signal: ctx.signal } : {}),
    profile: options.profile ?? 'all',
    approvedRemoteHosts: options.approveRemote ?? [],
    useBaseline: options.baseline !== false,
    options: {
      ...(files ? { files } : {}),
      ...(options.offline ? { online: false } : options.online ? { online: true } : {}),
      ...(options.rule ? { rules: [options.rule] } : {}),
    },
    onEvent: (event) => {
      if (event.type === 'scanner-start') logger.info(`Running ${event.scanner}…`);
      if (event.type === 'scanner-end' && event.report.status === 'failed') {
        logger.warn(`${event.scanner} failed: ${event.report.error ?? 'unknown error'}`);
      }
    },
  });

  const formats = options.formats ?? (config.reporting.formats as SecurityReportFormat[]);
  const output = options.output ?? config.reporting.output;
  const written = await writeSecurityReports(result, {
    rootDir: session.rootDir,
    fs: ctx.fs,
    outputDir: output,
    formats: formats.filter((format) => format !== 'terminal'),
  });

  if (options.writeBaseline) {
    if (!options.yes && !options.ci) {
      return {
        exitCode: SecurityExit.Usage,
        result,
        lines: [
          'Refusing to write a baseline without --yes. Review findings first, then re-run with --yes.',
        ],
      };
    }
    const baseline = createBaseline(result.findings);
    const writer = new SafeWriter({ rootDir: session.rootDir, fs: ctx.fs });
    await writer.write(config.baseline, `${JSON.stringify(baseline, null, 2)}\n`);
  }

  const failOn =
    parseSeverity(options.failOn ?? config.severity.failOn) ??
    (config.severity.failOn as SecuritySeverityName);
  const minSeverity = options.severity ? parseSeverity(options.severity) : undefined;
  const filtered = minSeverity
    ? {
        ...result,
        findings: result.findings.filter((finding) => {
          const order = ['info', 'low', 'medium', 'high', 'critical'] as const;
          return order.indexOf(finding.severity) >= order.indexOf(minSeverity);
        }),
      }
    : result;
  const gate = evaluateGate(filtered.findings, failOn);
  const lines: string[] = [];
  if (options.json) lines.push(renderSecurityJson(filtered).trimEnd());
  else if (!options.quiet) {
    lines.push(renderSecurityTerminal(filtered));
    for (const file of written) lines.push(`${c.green('✔')} ${file.relPath}`);
    if (!gate.passed) {
      lines.push(
        c.red(
          `Security gate failed: ${gate.failing.length} finding(s) at or above ${gate.threshold}.`,
        ),
      );
    }
  }
  return { exitCode: exitCodeFor(filtered, gate), result: filtered, lines };
}

export async function runSecurityRulesCommand(options: {
  json?: boolean;
  scanner?: string;
}): Promise<{ exitCode: number; lines: string[] }> {
  const rules = options.scanner ? listRules({ scanner: options.scanner as never }) : allRules();
  if (options.json) return { exitCode: 0, lines: [JSON.stringify(rules, null, 2)] };
  const lines = rules.map(
    (rule) =>
      `${rule.id.padEnd(40)} ${rule.severity.padEnd(8)} ${rule.scanner.padEnd(14)} ${rule.title}`,
  );
  lines.unshift(`${rules.length} rules`);
  return { exitCode: 0, lines };
}

export async function runSecurityReportCommand(
  ctx: CliContext,
  session: Session,
  options: SecurityCommandOptions = {},
): Promise<{ exitCode: number; lines: string[] }> {
  const output = options.output ?? session.config.security.reporting.output;
  const result = await loadLastScan(ctx.fs, session.rootDir, output);
  if (!result) {
    return {
      exitCode: SecurityExit.Usage,
      lines: ['No last security scan found. Run "kuwasafe security scan" first.'],
    };
  }
  const formats =
    options.formats ?? (session.config.security.reporting.formats as SecurityReportFormat[]);
  const written = await writeSecurityReports(result, {
    rootDir: session.rootDir,
    fs: ctx.fs,
    outputDir: output,
    formats: formats.filter((format) => format !== 'terminal'),
  });
  const lines = options.json
    ? [renderSecurityJson(result).trimEnd()]
    : [renderSecurityTerminal(result), ...written.map((file) => `${c.green('✔')} ${file.relPath}`)];
  if (formats.includes('html') && !options.json) {
    lines.push(c.dim(`HTML preview available at ${path.join(output, 'index.html')}`));
    void renderSecurityHtml;
  }
  return { exitCode: 0, lines };
}

export async function runSecurityFixCommand(
  ctx: CliContext,
  session: Session,
  options: SecurityCommandOptions = {},
): Promise<{ exitCode: number; lines: string[] }> {
  const output = session.config.security.reporting.output;
  const result = await loadLastScan(ctx.fs, session.rootDir, output);
  if (!result) {
    return {
      exitCode: SecurityExit.Usage,
      lines: ['No last security scan found. Run "kuwasafe security scan" first.'],
    };
  }
  const findings = options.rule
    ? result.findings.filter(
        (finding) => finding.ruleId === options.rule || finding.id === options.rule,
      )
    : result.findings;
  const fileContents = new Map<string, string>();
  for (const finding of findings) {
    if (!finding.location?.file || fileContents.has(finding.location.file)) continue;
    const text = await ctx.fs.readFileIfExists(path.join(session.rootDir, finding.location.file));
    if (text !== undefined) fileContents.set(finding.location.file, text);
  }
  const facts = await import('@kuwasafe/security-core').then((mod) =>
    mod.collectProjectFacts(ctx.fs, session.rootDir),
  );
  const { detectPackageManager } = await import('@kuwasafe/security-fixes');
  const plans = planFixes({ ...result, findings }, fileContents, {
    packageManager: await detectPackageManager(ctx.fs, session.rootDir),
    dependencies: facts.dependencies,
  });
  const lines: string[] = [];
  for (const plan of plans) {
    lines.push(
      `${plan.ruleId} (${plan.findingId}) — ${plan.mode}${plan.supported ? '' : ' [manual]'}`,
    );
    lines.push(plan.explanation);
    if (plan.diff) lines.push(plan.diff);
    if (plan.breakingChanges.length > 0) {
      lines.push('Breaking changes:');
      for (const item of plan.breakingChanges) lines.push(`  - ${item}`);
    }
    if (plan.supported && plan.mode === 'auto' && (options.yes || options.dryRun)) {
      const previous =
        plan.file !== undefined
          ? await ctx.fs.readFileIfExists(path.join(session.rootDir, plan.file))
          : undefined;
      const applied = await applyFix({
        rootDir: session.rootDir,
        fs: ctx.fs,
        plan,
        approved: Boolean(options.yes),
        dryRun: options.dryRun,
        exec: ctx.exec,
        ...(ctx.signal ? { signal: ctx.signal } : {}),
      });
      lines.push(applied.detail);
      if (applied.applied && plan.nextContent && plan.file) {
        const status = verifyFix(plan, plan.nextContent);
        lines.push(`Rule re-check: ${status}`);
        if (session.config.security.remediation.runTestsAfterFix) {
          const tests = await runProjectTests({
            rootDir: session.rootDir,
            fs: ctx.fs,
            exec: ctx.exec,
            ...(ctx.signal ? { signal: ctx.signal } : {}),
          });
          lines.push(tests.detail);
          if (!tests.ok && session.config.security.remediation.rollbackOnTestFailure && previous) {
            await rollbackFix({
              rootDir: session.rootDir,
              fs: ctx.fs,
              file: plan.file,
              previousContent: previous,
            });
            lines.push('Rolled back the patched file because tests failed.');
          }
        }
        lines.push(
          status === 'verified'
            ? 'Remediation verified for this rule on the patched file. This is not a guarantee that every related weakness is gone.'
            : 'Remediation is unresolved: the rule still matches the patched file.',
        );
      }
    } else if (plan.supported && plan.mode === 'auto') {
      lines.push('Re-run with --yes to apply this auto-fix, or --dry-run to preview only.');
    }
    lines.push('');
  }
  if (plans.length === 0) lines.push('No findings to fix.');
  return { exitCode: 0, lines };
}

export async function runSecurityDoctorCommand(
  ctx: CliContext,
  session: Session,
): Promise<{ exitCode: number; lines: string[] }> {
  const security = session.config.security;
  const lines = [
    `security.enabled: ${security.enabled}`,
    `failOn: ${security.severity.failOn}`,
    `scanners: ${Object.entries(security.scanners)
      .filter(([, on]) => on)
      .map(([name]) => name)
      .join(', ')}`,
    `dast.enabled: ${security.dast.enabled} targets=${security.dast.targets.length} allowRemote=${security.dast.allowRemote}`,
    `dependencies.online: ${security.dependencies.online} sources=${security.dependencies.sources.join(',')}`,
    `reporting.output: ${security.reporting.output}`,
    `rules in catalog: ${allRules().length}`,
  ];
  for (const target of security.dast.targets) {
    try {
      assertAuthorizedTarget(target, {
        allowRemote: security.dast.allowRemote,
        approvedHosts: security.dast.allowRemote ? [new URL(target).hostname] : [],
      });
      lines.push(`dast target ok: ${target}`);
    } catch (error) {
      lines.push(`dast target blocked: ${target} (${(error as Error).message})`);
    }
  }
  void ctx;
  void planFix;
  return { exitCode: 0, lines };
}

export async function runSecurityExplainCommand(
  ctx: CliContext,
  session: Session,
  options: SecurityCommandOptions = {},
): Promise<{ exitCode: number; lines: string[] }> {
  const output = options.output ?? session.config.security.reporting.output;
  const result = await loadLastScan(ctx.fs, session.rootDir, output);
  if (!result) {
    return {
      exitCode: SecurityExit.Usage,
      lines: ['No last security scan found. Run "kuwasafe security scan" first.'],
    };
  }
  const ai = session.config.security.ai;
  const explained = await explainFindingsWithAi(result.findings, {
    enabled: ai.enabled,
    baseUrl: ai.baseUrl,
    apiKeyEnv: ai.apiKeyEnv,
    ...(ai.model ? { model: ai.model } : {}),
    includeSnippets: ai.includeSnippets,
    maxFindings: ai.maxFindings,
    timeoutMs: ai.timeoutMs,
    maxOutputTokens: ai.maxOutputTokens,
    env: ctx.env,
    ...(ctx.signal ? { signal: ctx.signal } : {}),
  });
  const lines = [...explained.notes];
  for (const item of explained.explanations) {
    lines.push(`${item.findingId}: ${item.explanation}`);
    for (const suggestion of item.suggestions) lines.push(`  - ${suggestion}`);
  }
  if (options.json) return { exitCode: 0, lines: [JSON.stringify(explained, null, 2)] };
  return { exitCode: 0, lines };
}

export { SECURITY_REPORT_FORMATS };
