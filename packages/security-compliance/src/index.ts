import type { Finding } from '@kuwasafe/security-core';

export const OWASP_TOP_10_2021: Record<string, string> = {
  'A01:2021': 'Broken Access Control',
  'A02:2021': 'Cryptographic Failures',
  'A03:2021': 'Injection',
  'A04:2021': 'Insecure Design',
  'A05:2021': 'Security Misconfiguration',
  'A06:2021': 'Vulnerable and Outdated Components',
  'A07:2021': 'Identification and Authentication Failures',
  'A08:2021': 'Software and Data Integrity Failures',
  'A09:2021': 'Security Logging and Monitoring Failures',
  'A10:2021': 'Server-Side Request Forgery',
};

export const OWASP_API_TOP_10_2023: Record<string, string> = {
  'API1:2023': 'Broken Object Level Authorization',
  'API2:2023': 'Broken Authentication',
  'API3:2023': 'Broken Object Property Level Authorization',
  'API4:2023': 'Unrestricted Resource Consumption',
  'API5:2023': 'Broken Function Level Authorization',
  'API6:2023': 'Unrestricted Access to Sensitive Business Flows',
  'API7:2023': 'Server Side Request Forgery',
  'API8:2023': 'Security Misconfiguration',
  'API9:2023': 'Improper Inventory Management',
  'API10:2023': 'Unsafe Consumption of APIs',
};

export function cweUrl(cwe: string): string {
  const id = cwe.replace(/^CWE-/i, '');
  return `https://cwe.mitre.org/data/definitions/${id}.html`;
}

export function owaspLabel(code: string): string {
  return OWASP_TOP_10_2021[code] ?? OWASP_API_TOP_10_2023[code] ?? code;
}

export function summarizeByOwasp(findings: readonly Finding[]): Array<{
  code: string;
  label: string;
  count: number;
}> {
  const counts = new Map<string, number>();
  for (const finding of findings) {
    for (const code of [...finding.owasp, ...finding.owaspApi]) {
      counts.set(code, (counts.get(code) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([code, count]) => ({ code, label: owaspLabel(code), count }))
    .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
}

export function summarizeByCwe(
  findings: readonly Finding[],
): Array<{ cwe: string; url: string; count: number }> {
  const counts = new Map<string, number>();
  for (const finding of findings) {
    for (const cwe of finding.cwe) counts.set(cwe, (counts.get(cwe) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([cwe, count]) => ({ cwe, url: cweUrl(cwe), count }))
    .sort((a, b) => b.count - a.count || a.cwe.localeCompare(b.cwe));
}
