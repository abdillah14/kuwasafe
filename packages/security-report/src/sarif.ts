import type { Finding, ScanResult } from '@kuwasafe/security-core';
import { allRules } from '@kuwasafe/security-rules';

const LEVEL: Record<string, string> = {
  critical: 'error',
  high: 'error',
  medium: 'warning',
  low: 'note',
  info: 'note',
};

export function renderSarif(result: ScanResult): string {
  const rules = allRules();
  const byId = new Map(rules.map((rule) => [rule.id, rule]));
  const used = new Map<string, Finding[]>();
  for (const finding of result.findings) {
    const list = used.get(finding.ruleId) ?? [];
    list.push(finding);
    used.set(finding.ruleId, list);
  }
  const sarif = {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'kuwasafe',
            version: result.kuwasafeVersion,
            informationUri: 'https://github.com/abdillah14/kuwasafe',
            rules: [...used.keys()].map((id) => {
              const meta = byId.get(id);
              return {
                id,
                name: meta?.title ?? id,
                shortDescription: { text: meta?.title ?? id },
                fullDescription: { text: meta?.description ?? id },
                help: { text: meta?.remediation ?? '' },
                properties: {
                  security_severity: meta?.severity,
                  tags: meta ? [meta.category, ...meta.cwe, ...meta.owasp] : [],
                },
              };
            }),
          },
        },
        results: result.findings.map((finding) => ({
          ruleId: finding.ruleId,
          level: LEVEL[finding.severity] ?? 'warning',
          message: { text: finding.title },
          fingerprints: { primary: finding.fingerprint },
          properties: {
            kind: finding.kind,
            confidence: finding.confidence,
            findingId: finding.id,
          },
          locations: finding.location
            ? [
                {
                  physicalLocation: {
                    artifactLocation: { uri: finding.location.file },
                    region: {
                      startLine: finding.location.line,
                      startColumn: finding.location.column,
                    },
                  },
                },
              ]
            : [],
        })),
      },
    ],
  };
  return `${JSON.stringify(sarif, null, 2)}\n`;
}
