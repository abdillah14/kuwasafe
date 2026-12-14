import { describe, expect, it } from 'vitest';
import { REDACTED } from '@kuwasafe/security-core';
import { createSecretsScanner, detectSecretsInText, secretsRules } from '../src/index.js';
import { parseConfig } from '@kuwasafe/config';
import { createMemoryFs } from '@kuwasafe/core';
import { collectProjectFacts, createSourceIndex } from '@kuwasafe/security-core';
import path from 'node:path';

describe('detectSecretsInText', () => {
  it('finds known token shapes and redacts them', () => {
    const text = `
const aws = "AKIAABCDEFGHIJKLMNOP";
const npm = "npm_abcdefghijklmnopqrstuvwxyz0123456789";
const gh = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";
`;
    const findings = detectSecretsInText(text, 'src/config.ts');
    expect(findings.map((f) => f.ruleId).sort()).toEqual([
      'secrets.aws-access-key',
      'secrets.github-token',
      'secrets.npm-token',
    ]);
    for (const finding of findings) {
      expect(finding.evidence.snippet).toContain(REDACTED);
      expect(finding.evidence.snippet).not.toContain('AKIA');
      expect(finding.kind).toBe('confirmed');
    }
  });

  it('ignores placeholders and env references', () => {
    const text = `
const password = "changeme";
const apiKey = process.env.API_KEY;
const token = "password";
`;
    expect(detectSecretsInText(text, 'src/ok.ts')).toEqual([]);
  });

  it('detects database URLs with credentials and redacts them', () => {
    const findings = detectSecretsInText(
      'const url = "postgres://app:s3cretValue@db.internal:5432/app";\n',
      '.env',
    );
    expect(findings.map((f) => f.ruleId)).toContain('secrets.database-url');
    expect(findings[0]?.evidence.snippet).not.toContain('s3cretValue');
  });
});

describe('createSecretsScanner', () => {
  it('scans project files', async () => {
    const root = path.resolve('/project');
    const fs = createMemoryFs(
      {
        'package.json': '{"name":"x"}',
        'src/leak.ts': 'export const key = "sk-abcdefghijklmnopqrstuvwxyz012345678901";\n',
      },
      root,
    );
    const scanner = createSecretsScanner();
    const result = await scanner.run({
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
      config: parseConfig({}).security,
      files: await createSourceIndex({ rootDir: root, fs }),
      facts: await collectProjectFacts(fs, root),
      env: {},
      options: {},
    });
    expect(result.findings.some((f) => f.ruleId === 'secrets.openai-key')).toBe(true);
    expect(secretsRules.length).toBeGreaterThanOrEqual(8);
  });
});
