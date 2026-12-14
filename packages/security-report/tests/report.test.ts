import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createMemoryFs } from '@kuwasafe/core';
import { createFinding, type RuleMeta, type ScanResult } from '@kuwasafe/security-core';
import {
  renderSarif,
  renderSecurityHtml,
  renderSecurityJson,
  renderSecurityJUnit,
  renderSecurityTerminal,
  writeSecurityReports,
} from '../src/index.js';

const rule: RuleMeta = {
  id: 'sast.eval',
  title: 'Dynamic code execution',
  version: '1.0.0',
  scanner: 'sast',
  category: 'injection',
  severity: 'high',
  confidence: 'medium',
  kind: 'suspicious',
  cwe: ['CWE-95'],
  owasp: ['A03:2021'],
  description: 'eval is used',
  impact: 'RCE',
  remediation: 'Remove eval',
  references: [],
  fix: 'manual',
  limitations: [],
};

function sampleResult(): ScanResult {
  const finding = createFinding({
    rule,
    location: { file: 'src/<b>.ts', line: 3, column: 1 },
    evidence: { snippet: 'eval(userInput)' },
    key: '1',
  });
  return {
    schemaVersion: 1,
    startedAt: '2026-01-01T00:00:00.000Z',
    durationMs: 12,
    rootDir: '/project',
    findings: [finding],
    suppressed: [],
    baselined: [],
    suppressionProblems: [],
    scanners: [
      {
        id: 'sast',
        title: 'SAST',
        status: 'completed',
        durationMs: 5,
        findingCount: 1,
        notes: [],
        intelligence: [],
        stats: {},
      },
    ],
    skippedFiles: [],
    frameworks: ['node'],
    filesScanned: 1,
    limitations: ['Intra-file only'],
    cancelled: false,
    kuwasafeVersion: '0.0.0-dev',
  };
}

describe('security reports', () => {
  it('renders terminal, json, html, sarif and junit without leaking markup', () => {
    const result = sampleResult();
    const terminal = renderSecurityTerminal(result, { color: false });
    expect(terminal).toContain('sast.eval');
    expect(terminal).toContain('high');

    const json = JSON.parse(renderSecurityJson(result)) as ScanResult;
    expect(json.findings[0]?.ruleId).toBe('sast.eval');

    const html = renderSecurityHtml(result);
    expect(html).toContain('Content-Security-Policy');
    expect(html).toContain('src/&lt;b&gt;.ts');
    expect(html).not.toContain('src/<b>.ts');
    expect(html).toContain('Rule catalog');
    expect(html).toContain('Security trend');

    const sarif = JSON.parse(renderSarif(result)) as {
      version: string;
      runs: Array<{ results: Array<{ ruleId: string }> }>;
    };
    expect(sarif.version).toBe('2.1.0');
    expect(sarif.runs[0]?.results[0]?.ruleId).toBe('sast.eval');

    const junit = renderSecurityJUnit(result);
    expect(junit).toContain('<failure');
    expect(junit).toContain('sast.eval');
  });

  it('writes report files inside the project with SafeWriter', async () => {
    const root = path.resolve('/project');
    const fs = createMemoryFs({}, root);
    const written = await writeSecurityReports(sampleResult(), {
      rootDir: root,
      fs,
      outputDir: '.kuwasafe/security',
      formats: ['json', 'html', 'sarif', 'junit'],
    });
    expect(written.map((w) => w.format).sort()).toEqual(['html', 'json', 'junit', 'sarif']);
    expect(await fs.readFileIfExists(path.join(root, '.kuwasafe/security/report.json'))).toContain(
      'sast.eval',
    );
    expect(await fs.readFileIfExists(path.join(root, '.kuwasafe/security/index.html'))).toContain(
      '<!doctype html>',
    );
    expect(
      await fs.readFileIfExists(path.join(root, '.kuwasafe/security/last-scan.json')),
    ).toContain('schemaVersion');
  });
});
