import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createMemoryFs } from '@kuwasafe/core';
import { parseConfig } from '@kuwasafe/config';
import {
  REDACTED,
  compareFindings,
  countBySeverity,
  createBaseline,
  createFinding,
  createSourceIndex,
  dedupeFindings,
  evaluateGate,
  exitCodeFor,
  maskSecret,
  meetsThreshold,
  parseSeverity,
  redactHeaders,
  redactSecrets,
  runScanners,
  severityFromCvss,
  type RuleMeta,
  type ScanResult,
  type Scanner,
} from '../src/index.js';

const rule = (id: string, overrides: Partial<RuleMeta> = {}): RuleMeta => ({
  id,
  title: 'Test rule',
  version: '1.0.0',
  scanner: 'sast',
  category: 'injection',
  severity: 'high',
  confidence: 'high',
  kind: 'potential',
  cwe: ['CWE-89'],
  owasp: ['A03:2021'],
  description: 'desc',
  impact: 'impact',
  remediation: 'fix it',
  references: [],
  fix: 'manual',
  limitations: ['intra-file only'],
  ...overrides,
});

describe('redaction', () => {
  it('redacts known token shapes and keyed secrets', () => {
    const text = [
      'const key = "AKIAIOSFODNN7EXAMPLE";',
      'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sigsigsig',
      'password = "super-secret-value"',
      'https://user:hunter2@db.example.com/x',
      'npm_abcdefghijklmnopqrstuvwxyz012345',
    ].join('\n');
    const redacted = redactSecrets(text);
    expect(redacted).toContain(REDACTED);
    expect(redacted).not.toContain('AKIAIOSFODNN7EXAMPLE');
    expect(redacted).not.toContain('super-secret-value');
    expect(redacted).not.toContain('hunter2');
    expect(redacted).not.toContain('npm_abcdefghijklmnopqrstuvwxyz012345');
    expect(maskSecret('abcdefghij')).toMatch(/\*\*\*\*\*\*/);
  });

  it('leaves env references alone and redacts sensitive headers', () => {
    expect(redactSecrets('password = process.env.DB_PASSWORD')).toContain(
      'process.env.DB_PASSWORD',
    );
    expect(redactHeaders({ Authorization: 'Bearer secret-token', 'X-Request-Id': 'abc' })).toEqual({
      Authorization: REDACTED,
      'X-Request-Id': 'abc',
    });
  });
});

describe('findings', () => {
  it('fingerprints without line numbers and redacts evidence', () => {
    const a = createFinding({
      rule: rule('sast.eval'),
      location: { file: 'a.ts', line: 1, column: 1 },
      evidence: { snippet: 'eval("AKIAIOSFODNN7EXAMPLE")' },
    });
    const b = createFinding({
      rule: rule('sast.eval'),
      location: { file: 'a.ts', line: 99, column: 1 },
      evidence: { snippet: 'eval("AKIAIOSFODNN7EXAMPLE")' },
    });
    expect(a.fingerprint).toBe(b.fingerprint);
    expect(a.id).toMatch(/^F-[0-9a-f]{12}$/);
    expect(a.evidence.snippet).not.toContain('AKIAIOSFODNN7EXAMPLE');
    expect(a.evidence.snippet).toContain(REDACTED);
  });

  it('dedupes and sorts by severity', () => {
    const high = createFinding({ rule: rule('a', { severity: 'high' }), key: '1' });
    const crit = createFinding({ rule: rule('b', { severity: 'critical' }), key: '2' });
    const dup = createFinding({ rule: rule('a', { severity: 'medium' }), key: '1' });
    const list = dedupeFindings([high, crit, dup]);
    expect(list).toHaveLength(2);
    expect([...list].sort(compareFindings)[0]?.severity).toBe('critical');
    expect(countBySeverity(list).critical).toBe(1);
  });
});

describe('gate', () => {
  it('ignores informational findings and reports incomplete scanners', () => {
    const findings = [
      createFinding({ rule: rule('x', { severity: 'high', kind: 'informational' }) }),
      createFinding({ rule: rule('y', { severity: 'medium', kind: 'potential' }) }),
    ];
    expect(evaluateGate(findings, 'high').passed).toBe(true);
    expect(evaluateGate(findings, 'medium').passed).toBe(false);
    expect(meetsThreshold('high', 'medium')).toBe(true);
    expect(severityFromCvss(9.1)).toBe('critical');
    expect(parseSeverity('Informational')).toBe('info');

    const result = {
      cancelled: false,
      scanners: [{ status: 'failed' }],
      findings: [],
    } as unknown as ScanResult;
    expect(exitCodeFor(result, { passed: true, threshold: 'high', failing: [] })).toBe(6);
  });
});

describe('source index and orchestrator', () => {
  it('lists text files inside the project and skips noise', async () => {
    const root = path.resolve('/project');
    const fs = createMemoryFs(
      {
        'src/a.ts': 'export const x = 1;\n',
        'src/b.min.js': 'var x=1;',
        'package-lock.json': '{}',
        'readme.md': '# hi',
      },
      root,
    );
    const index = await createSourceIndex({ rootDir: root, fs });
    expect(index.list()).toEqual(['src/a.ts']);
    expect(await index.read('src/a.ts')).toContain('export');
    // Lockfiles and minified assets are ignored by the glob, so they never appear in the index.
    expect(
      index.list().some((file) => file.includes('package-lock') || file.endsWith('.min.js')),
    ).toBe(false);
  });

  it('isolates scanner failures and redacts their messages', async () => {
    const root = path.resolve('/project');
    const fs = createMemoryFs({ 'src/a.ts': 'x' }, root);
    const files = await createSourceIndex({ rootDir: root, fs });
    const config = parseConfig({}).security;
    const boom: Scanner = {
      id: 'sast',
      title: 'Boom',
      run: async () => {
        throw new Error('failed with npm_abcdefghijklmnopqrstuvwxyz012345');
      },
    };
    const ok: Scanner = {
      id: 'secrets',
      title: 'Ok',
      run: async () => ({
        findings: [
          createFinding({
            rule: rule('secrets.aws', {
              scanner: 'secrets',
              category: 'secrets',
              kind: 'confirmed',
            }),
            key: 'x',
          }),
        ],
        notes: [],
      }),
    };
    const { reports, findings } = await runScanners({
      scanners: [boom, ok],
      context: {
        rootDir: root,
        fs,
        exec: async () => ({
          exitCode: 0,
          stdout: '',
          stderr: '',
          durationMs: 0,
          cancelled: false,
          timedOut: false,
        }),
        config,
        files,
        facts: {
          frameworks: ['node'],
          dependencies: new Map(),
          runtimeDependencies: new Set(),
          workspaces: [],
          packageManager: 'npm',
        },
        env: {},
        options: {},
      },
    });
    expect(reports.find((report) => report.id === 'sast')?.status).toBe('failed');
    expect(reports.find((report) => report.id === 'sast')?.error).not.toContain('npm_abcdef');
    expect(findings).toHaveLength(1);
  });
});

describe('baseline', () => {
  it('creates and matches fingerprints', () => {
    const finding = createFinding({ rule: rule('sast.eval'), key: 'z' });
    const baseline = createBaseline([finding]);
    expect(baseline.entries).toHaveLength(1);
    expect(baseline.entries[0]?.fingerprint).toBe(finding.fingerprint);
  });
});
