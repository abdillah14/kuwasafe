import path from 'node:path';
import type { ProjectFileSystem } from '@kuwasafe/core';
import type { SecurityDashboard } from '@kuwasafe/reporter';
import { countBySeverity, type ScanResult } from '@kuwasafe/security-core';

export function toSecurityDashboard(result: ScanResult, htmlPath?: string): SecurityDashboard {
  return {
    startedAt: result.startedAt,
    filesScanned: result.filesScanned,
    counts: countBySeverity(result.findings),
    findings: result.findings.slice(0, 80).map((finding) => ({
      id: finding.id,
      ruleId: finding.ruleId,
      title: finding.title,
      severity: finding.severity,
      kind: finding.kind,
      ...(finding.location?.file ? { file: finding.location.file } : {}),
      ...(finding.location?.line ? { line: finding.location.line } : {}),
    })),
    scanners: result.scanners.map((scanner) => ({
      id: scanner.id,
      status: scanner.status,
      findingCount: scanner.findingCount,
    })),
    ...(htmlPath ? { htmlPath } : {}),
  };
}

export async function loadSecurityDashboard(
  fs: ProjectFileSystem,
  rootDir: string,
  output: string,
): Promise<SecurityDashboard | undefined> {
  const text = await fs.readFileIfExists(path.join(rootDir, output, 'last-scan.json'));
  if (!text) return undefined;
  try {
    const result = JSON.parse(text) as ScanResult;
    if (!result || !Array.isArray(result.findings)) return undefined;
    return toSecurityDashboard(result, path.posix.join(output.replace(/\\/g, '/'), 'index.html'));
  } catch {
    return undefined;
  }
}
