import path from 'node:path';
import { configSchema, configToJson, type ReportFormat } from '@kuwasafe/config';
import { z } from 'zod';
import { evaluateThresholds, readCoverage, readHistory, computeTrend } from '@kuwasafe/coverage';
import {
  ExitCode,
  SafeWriter,
  UsageError,
  colors as c,
  discoverTestFiles,
  formatTable,
  type DetectionReport,
  type WriteResult,
} from '@kuwasafe/core';
import { GENERATED_MARKER } from '@kuwasafe/generator';
import {
  loadLastReport,
  renderCoverageLines,
  renderTerminalReport,
  writeReports,
} from '@kuwasafe/reporter';
import type { CliContext } from './context.js';
import { loadSecurityDashboard } from './security-summary.js';
import type { Session } from './session.js';

// detect ------------------------------------------------------------------------------------------------

export function formatDetection(report: DetectionReport, adapterId: string): string[] {
  const lines: string[] = [];
  lines.push(
    `${c.bold('Project')}   ${report.packageName ?? path.basename(report.rootDir)} ${c.dim(`(${report.packageManager})`)}`,
  );
  lines.push(
    `${c.bold('Language')}  ${report.language.primary === 'typescript' ? 'TypeScript' : 'JavaScript'} ${c.dim(`(${report.language.evidence.join(', ') || 'no evidence'})`)}`,
  );
  lines.push('');
  if (report.frameworks.length === 0) {
    lines.push(c.yellow('No framework detected.'));
  } else {
    lines.push(
      formatTable(
        ['Framework', 'Confidence', 'Version', 'Evidence'],
        report.frameworks.map((f) => [
          `${f.id === adapterId ? c.green('● ') : '  '}${f.displayName}`,
          `${Math.round(f.confidence * 100)}%`,
          f.version ?? '-',
          f.evidence.join('; '),
        ]),
      ),
    );
    lines.push('', c.dim(`● used by default for configuration and generation (highest priority)`));
  }
  if (report.weakSignals.length > 0) {
    lines.push(
      '',
      c.dim(
        `Weak signals (below threshold): ${report.weakSignals.map((f) => `${f.id} ${Math.round(f.confidence * 100)}%`).join(', ')}`,
      ),
    );
  }
  if (report.workspace.isMonorepo) {
    lines.push('', c.bold(`Monorepo (${report.workspace.tool}) packages`));
    lines.push(
      formatTable(
        ['Package', 'Directory', 'Frameworks'],
        report.packages.map((p) => [
          p.name,
          p.dir,
          p.report.frameworks.map((f) => f.id).join(', ') || '-',
        ]),
      ),
    );
  }
  return lines;
}

// list ----------------------------------------------------------------------------------------------------

export type ListKind = 'tests' | 'adapters' | 'generated';

export interface ListResult {
  kind: ListKind;
  items: Array<Record<string, string | number | boolean>>;
}

export async function runList(
  ctx: CliContext,
  session: Session,
  kind: ListKind,
): Promise<ListResult> {
  if (kind === 'adapters') {
    return {
      kind,
      items: ctx.registry.list().map((adapter) => ({
        id: adapter.id,
        name: adapter.displayName,
        runners: adapter.supportedRunners.join(', '),
        detected: session.detection.frameworks.some((f) => f.id === adapter.id),
      })),
    };
  }
  const files = await discoverTestFiles(session.rootDir, session.config, ctx.fs);
  if (kind === 'tests') return { kind, items: files.map((file) => ({ file })) };
  const items: ListResult['items'] = [];
  for (const file of files) {
    const content = await ctx.fs.readFileIfExists(path.join(session.rootDir, file));
    if (content?.slice(0, 600).includes(GENERATED_MARKER)) {
      items.push({
        file,
        todo: (content.match(/\b(?:it|test)\.todo\(/g) ?? []).length,
        review: (content.match(/\/\/ REVIEW:/g) ?? []).length,
      });
    }
  }
  return { kind, items };
}

export function formatList(result: ListResult): string[] {
  if (result.items.length === 0)
    return [
      c.dim(
        result.kind === 'generated' ? 'No kuwasafe-generated test files found.' : 'Nothing found.',
      ),
    ];
  if (result.kind === 'tests')
    return [
      ...result.items.map((item) => String(item['file'])),
      '',
      c.dim(`${result.items.length} test file(s)`),
    ];
  if (result.kind === 'adapters') {
    return [
      formatTable(
        ['Id', 'Name', 'Runners', 'Detected'],
        result.items.map((item) => [
          String(item['id']),
          String(item['name']),
          String(item['runners']),
          item['detected'] ? c.green('yes') : c.dim('no'),
        ]),
      ),
    ];
  }
  return [
    formatTable(
      ['Generated test file', 'it.todo', 'REVIEW notes'],
      result.items.map((item) => [
        String(item['file']),
        String(item['todo']),
        String(item['review']),
      ]),
    ),
    '',
    c.dim(
      'Resolve every it.todo and REVIEW comment, then delete the @kuwasafe-generated marker if you want to own the file.',
    ),
  ];
}

// clean -----------------------------------------------------------------------------------------------------

export interface CleanOptions {
  dryRun?: boolean;
  /** Also remove run history (`.kuwasafe`). */
  all?: boolean;
}

/** Removes generated artefacts (coverage output, reports). Never touches source or test files. */
export async function runClean(
  ctx: CliContext,
  session: Session,
  options: CleanOptions = {},
): Promise<WriteResult[]> {
  const writer = new SafeWriter({
    rootDir: session.rootDir,
    fs: ctx.fs,
    dryRun: options.dryRun ?? false,
  });
  const targets = [
    session.config.coverage.directory,
    session.config.reporting.outputDirectory,
    options.all ? '.kuwasafe' : '.kuwasafe/last-run.json',
  ];
  const results: WriteResult[] = [];
  for (const target of new Set(targets)) results.push(await writer.remove(target));
  return results;
}

// config -------------------------------------------------------------------------------------------------------

export function renderResolvedConfig(session: Session): string {
  return configToJson(session.config);
}

export function renderConfigSchema(): string {
  return JSON.stringify(z.toJSONSchema(configSchema, { io: 'input' }), null, 2);
}

// coverage (analysis of existing output) ------------------------------------------------------------------------

export interface CoverageAnalysis {
  exitCode: number;
  lines: string[];
  json?: unknown;
}

/** Reads the last coverage output without running tests. */
export async function analyzeCoverage(
  ctx: CliContext,
  session: Session,
  options: { json?: boolean } = {},
): Promise<CoverageAnalysis> {
  const { config, rootDir } = session;
  const coverage = await readCoverage(rootDir, config.coverage.directory, ctx.fs);
  if (!coverage) {
    throw new UsageError(`No coverage data found in "${config.coverage.directory}".`, {
      hint: 'Run "kuwasafe coverage" (or "kuwasafe test --coverage") first.',
    });
  }
  const thresholds = evaluateThresholds(coverage, config.coverage.thresholds, {
    perFile: config.coverage.perFile,
  });
  const history = config.reporting.history ? await readHistory(rootDir, ctx.fs) : [];
  const trend = computeTrend(history);
  const exitCode =
    thresholds.checked && !thresholds.passed ? ExitCode.CoverageThreshold : ExitCode.Success;
  if (options.json) return { exitCode, lines: [], json: { coverage, thresholds, trend } };
  const input = {
    coverage,
    ...(thresholds.checked ? { thresholds } : {}),
    ...(trend ? { trend } : {}),
  };
  return { exitCode, lines: [c.bold('Coverage'), ...renderCoverageLines(input).slice(1)] };
}

// report ------------------------------------------------------------------------------------------------------------

export interface ReportCommandOptions {
  formats?: ReportFormat[];
  output?: string;
}

/** Re-renders the most recent test run in the requested formats. */
export async function runReportCommand(
  ctx: CliContext,
  session: Session,
  options: ReportCommandOptions = {},
): Promise<{ written: WriteResult[]; terminal?: string }> {
  const report = await loadLastReport(session.rootDir, ctx.fs);
  const security = await loadSecurityDashboard(
    ctx.fs,
    session.rootDir,
    session.config.security.reporting.output,
  );
  if (security) report.security = security;
  const configured = session.config.reporting.formats as ReportFormat[];
  const formats =
    options.formats ??
    (configured.some((f) => f !== 'terminal') ? configured : ['terminal', 'html']);
  const written = await writeReports({
    rootDir: session.rootDir,
    outputDirectory: options.output ?? session.config.reporting.outputDirectory,
    formats,
    report,
    fs: ctx.fs,
  });
  return {
    written,
    ...(formats.includes('terminal') ? { terminal: renderTerminalReport(report) } : {}),
  };
}
