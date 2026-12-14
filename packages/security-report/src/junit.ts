import type { ScanResult } from '@kuwasafe/security-core';

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function renderSecurityJUnit(result: ScanResult): string {
  const cases = result.findings
    .map((finding) => {
      const name = `${finding.ruleId}: ${finding.title}`;
      const message = escapeXml(finding.description);
      const file = finding.location?.file ?? 'project';
      return `    <testcase classname="${escapeXml(file)}" name="${escapeXml(name)}" time="0">
      <failure message="${message}" type="${escapeXml(finding.severity)}">${escapeXml(finding.remediation)}</failure>
    </testcase>`;
    })
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="kuwasafe-security" tests="${result.findings.length}" failures="${result.findings.length}">
  <testsuite name="security" tests="${result.findings.length}" failures="${result.findings.length}">
${cases}
  </testsuite>
</testsuites>
`;
}
