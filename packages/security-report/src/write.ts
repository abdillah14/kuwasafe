import path from 'node:path';
import { SafeWriter, type ProjectFileSystem } from '@kuwasafe/core';
import type { SecurityReportFormat } from '@kuwasafe/config';
import { countBySeverity, type ScanResult } from '@kuwasafe/security-core';
import { renderSecurityHtml } from './html.js';
import { renderSecurityJson } from './json.js';
import { renderSecurityJUnit } from './junit.js';
import { renderSarif } from './sarif.js';
import { renderSecurityTerminal } from './terminal.js';

export interface WriteSecurityReportsOptions {
  rootDir: string;
  fs: ProjectFileSystem;
  outputDir: string;
  formats: readonly SecurityReportFormat[];
  historyLimit?: number;
}

export interface WrittenSecurityReport {
  format: SecurityReportFormat;
  relPath: string;
}

export interface SecurityHistoryEntry {
  startedAt: string;
  findings: number;
  counts: Record<string, number>;
}

async function readHistory(fs: ProjectFileSystem, file: string): Promise<SecurityHistoryEntry[]> {
  const text = await fs.readFileIfExists(file);
  if (!text) return [];
  try {
    const parsed = JSON.parse(text) as { entries?: SecurityHistoryEntry[] };
    return Array.isArray(parsed.entries) ? parsed.entries : [];
  } catch {
    return [];
  }
}

export async function writeSecurityReports(
  result: ScanResult,
  options: WriteSecurityReportsOptions,
): Promise<WrittenSecurityReport[]> {
  const writer = new SafeWriter({ rootDir: options.rootDir, fs: options.fs });
  const written: WrittenSecurityReport[] = [];
  const output = options.outputDir.replace(/\\/g, '/').replace(/\/+$/, '');
  const historyPath = path.posix.join(output, 'history.json');
  const historyAbs = path.join(options.rootDir, historyPath);
  const previous = await readHistory(options.fs, historyAbs);
  const counts = countBySeverity(result.findings);
  const nextHistory = [
    ...previous,
    { startedAt: result.startedAt, findings: result.findings.length, counts },
  ].slice(-(options.historyLimit ?? 50));

  const map: Partial<Record<SecurityReportFormat, { name: string; body: string }>> = {
    json: { name: 'report.json', body: renderSecurityJson(result) },
    html: { name: 'index.html', body: renderSecurityHtml(result, { history: nextHistory }) },
    sarif: { name: 'report.sarif', body: renderSarif(result) },
    junit: { name: 'junit.xml', body: renderSecurityJUnit(result) },
    terminal: { name: 'report.txt', body: renderSecurityTerminal(result, { color: false }) },
  };
  for (const format of options.formats) {
    const entry = map[format];
    if (!entry) continue;
    const relPath = path.posix.join(output, entry.name);
    await writer.write(relPath, entry.body, { overwrite: true });
    written.push({ format, relPath });
  }
  await writer.write(path.posix.join(output, 'last-scan.json'), renderSecurityJson(result), {
    overwrite: true,
  });
  await writer.write(historyPath, `${JSON.stringify({ entries: nextHistory }, null, 2)}\n`, {
    overwrite: true,
  });
  return written;
}
