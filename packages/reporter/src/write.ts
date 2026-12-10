import path from 'node:path';
import type { ReportFormat } from '@kuwasafe/config';
import {
  SafeWriter,
  UsageError,
  nodeFs,
  type ProjectFileSystem,
  type WriteResult,
} from '@kuwasafe/core';
import { renderHtml } from './html.js';
import { renderJUnit } from './junit.js';
import { REPORT_SCHEMA_VERSION, type KuwasafeReport } from './types.js';

export const LAST_RUN_FILE = '.kuwasafe/last-run.json';

export function renderJson(report: KuwasafeReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}

const FILE_NAMES: Record<Exclude<ReportFormat, 'terminal'>, string> = {
  html: 'index.html',
  json: 'report.json',
  junit: 'junit.xml',
};

export interface WriteReportsOptions {
  rootDir: string;
  /** Output directory relative to `rootDir`. */
  outputDirectory: string;
  formats: readonly ReportFormat[];
  report: KuwasafeReport;
  fs?: ProjectFileSystem;
  dryRun?: boolean;
}

/** Writes the file-based reports (HTML, JSON, JUnit). Report files are artefacts and are replaced on each run. */
export async function writeReports(options: WriteReportsOptions): Promise<WriteResult[]> {
  const fs = options.fs ?? nodeFs;
  const writer = new SafeWriter({ rootDir: options.rootDir, fs, dryRun: options.dryRun ?? false });
  const results: WriteResult[] = [];
  const render: Record<keyof typeof FILE_NAMES, () => string> = {
    html: () => renderHtml(options.report),
    json: () => renderJson(options.report),
    junit: () => renderJUnit(options.report),
  };
  for (const format of new Set(options.formats)) {
    if (format === 'terminal') continue;
    results.push(
      await writer.write(
        path.posix.join(options.outputDirectory.replace(/\\/g, '/'), FILE_NAMES[format]),
        render[format](),
        { overwrite: true },
      ),
    );
  }
  return results;
}

/** Remembers the latest report so `kuwasafe report` can re-render it without re-running tests. */
export async function saveLastReport(
  rootDir: string,
  report: KuwasafeReport,
  fs: ProjectFileSystem = nodeFs,
): Promise<void> {
  const writer = new SafeWriter({ rootDir, fs });
  await writer.write(LAST_RUN_FILE, renderJson(report), { overwrite: true });
}

/** Loads the report saved by `saveLastReport`. */
export async function loadLastReport(
  rootDir: string,
  fs: ProjectFileSystem = nodeFs,
): Promise<KuwasafeReport> {
  const raw = await fs.readFileIfExists(path.join(rootDir, LAST_RUN_FILE));
  if (raw === undefined) {
    throw new UsageError('There is no previous test run to report on.', {
      hint: 'Run "kuwasafe test" first (reports are stored in .kuwasafe/last-run.json).',
    });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new UsageError('.kuwasafe/last-run.json is corrupt.', {
      hint: 'Run "kuwasafe test" again to regenerate it.',
    });
  }
  const candidate = parsed as Partial<KuwasafeReport> | null;
  if (
    !candidate ||
    candidate.schemaVersion !== REPORT_SCHEMA_VERSION ||
    typeof candidate.run !== 'object' ||
    candidate.run === null
  ) {
    throw new UsageError(
      '.kuwasafe/last-run.json was written by an incompatible version of kuwasafe.',
      { hint: 'Run "kuwasafe test" again to regenerate it.' },
    );
  }
  return candidate as KuwasafeReport;
}
