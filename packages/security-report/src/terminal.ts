import { colors as c } from '@kuwasafe/core';
import {
  compareFindings,
  countBySeverity,
  type Finding,
  type ScanResult,
} from '@kuwasafe/security-core';
import { summarizeByOwasp } from '@kuwasafe/security-compliance';

export interface TerminalOptions {
  maxFindings?: number;
  color?: boolean;
}

export function renderSecurityTerminal(result: ScanResult, options: TerminalOptions = {}): string {
  const max = options.maxFindings ?? 25;
  const paint = options.color === false ? (text: string) => text : undefined;
  const green = paint ?? c.green;
  const red = paint ?? c.red;
  const yellow = paint ?? c.yellow;
  const dim = paint ?? c.dim;
  const bold = paint ?? c.bold;
  const counts = countBySeverity(result.findings);
  const lines: string[] = [];
  lines.push(bold('kuwasafe security'));
  lines.push(
    dim(
      `${result.filesScanned} files · ${result.frameworks.join(', ') || 'node'} · ${result.durationMs}ms · ${result.findings.length} finding(s)`,
    ),
  );
  lines.push(
    `Severity  critical=${counts.critical} high=${counts.high} medium=${counts.medium} low=${counts.low} info=${counts.info}`,
  );
  lines.push(
    `Scanners  ${result.scanners
      .map((scanner) => `${scanner.id}:${scanner.status}${scanner.error ? '!' : ''}`)
      .join(' · ')}`,
  );

  const owasp = summarizeByOwasp(result.findings).slice(0, 5);
  if (owasp.length > 0) {
    lines.push('', bold('OWASP mapping'));
    for (const entry of owasp) lines.push(`  ${entry.code} ${entry.label} (${entry.count})`);
  }

  const ordered = [...result.findings].sort(compareFindings).slice(0, max);
  if (ordered.length > 0) {
    lines.push('', bold('Findings'));
    for (const finding of ordered)
      lines.push(...formatFinding(finding, { red, yellow, dim, bold }));
    if (result.findings.length > max) {
      lines.push(dim(`  … and ${result.findings.length - max} more`));
    }
  } else {
    lines.push('', green('✔ No active security findings.'));
  }

  if (result.suppressed.length > 0) {
    lines.push(
      '',
      dim(`${result.suppressed.length} suppressed finding(s) (still listed in JSON/HTML).`),
    );
  }
  if (result.baselined.length > 0) {
    lines.push(dim(`${result.baselined.length} baselined finding(s).`));
  }
  if (result.limitations.length > 0) {
    lines.push('', bold('Limitations'));
    for (const limitation of result.limitations) lines.push(dim(`  · ${limitation}`));
  }
  return lines.join('\n');
}

function formatFinding(
  finding: Finding,
  tone: {
    red: (s: string) => string;
    yellow: (s: string) => string;
    dim: (s: string) => string;
    bold: (s: string) => string;
  },
): string[] {
  const color =
    finding.severity === 'critical' || finding.severity === 'high'
      ? tone.red
      : finding.severity === 'medium'
        ? tone.yellow
        : tone.dim;
  const where = finding.location
    ? `${finding.location.file}:${finding.location.line}:${finding.location.column}`
    : '(no location)';
  return [
    `${color(finding.severity.padEnd(8))} ${tone.bold(finding.ruleId)} ${finding.kind} ${tone.dim(finding.id)}`,
    `  ${finding.title}`,
    `  ${tone.dim(where)}`,
    finding.evidence.snippet ? `  ${tone.dim(finding.evidence.snippet)}` : '',
    `  fix: ${finding.remediation}`,
  ].filter(Boolean);
}
