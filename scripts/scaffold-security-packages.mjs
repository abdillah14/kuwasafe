#!/usr/bin/env node
/**
 * One-off helper used when the security packages were introduced: creates the package.json of each
 * private `@kuwasafe/security-*` workspace package. Safe to re-run; existing manifests are kept.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'packages');

const packages = {
  'security-core': {
    description:
      'Security engine contracts: findings, severity, suppression, baseline, orchestration',
    deps: ['core', 'config'],
  },
  'security-compliance': {
    description: 'OWASP Top 10, OWASP API Top 10, CWE and CVSS data and mapping',
    deps: ['security-core'],
  },
  'security-headers': {
    description: 'HTTP security header and cookie analysis',
    deps: ['security-core'],
  },
  'security-secrets': {
    description: 'Secret detection with redaction',
    deps: ['core', 'security-core'],
  },
  'security-dependencies': {
    description: 'Dependency vulnerability scanning (lockfiles, OSV, npm audit)',
    deps: ['core', 'security-core', 'security-compliance'],
  },
  'security-config': {
    description: 'Configuration and environment security analysis',
    deps: ['core', 'security-core'],
  },
  'security-sast': {
    description: 'Static application security testing: TypeScript AST and taint analysis',
    deps: ['core', 'security-core'],
    external: { typescript: '~5.9.3' },
  },
  'security-api': {
    description: 'API security analysis for Express, NestJS and Next.js routes',
    deps: ['core', 'security-core', 'security-sast'],
    external: { typescript: '~5.9.3' },
  },
  'security-auth': {
    description: 'Authentication, session and authorization analysis',
    deps: ['core', 'security-core', 'security-sast'],
    external: { typescript: '~5.9.3' },
  },
  'security-dast': {
    description: 'Authorized, safe-by-default dynamic application security testing',
    deps: ['core', 'security-core', 'security-headers'],
  },
  'security-integrations': {
    description: 'Optional integrations: Semgrep, Gitleaks, OWASP ZAP report import',
    deps: ['core', 'security-core'],
  },
  'security-rules': {
    description: 'Rule catalog, rule configuration and validation',
    deps: [
      'security-core',
      'security-secrets',
      'security-dependencies',
      'security-config',
      'security-headers',
      'security-sast',
      'security-api',
      'security-auth',
      'security-dast',
    ],
  },
  'security-scanner': {
    description: 'Scanner coordination, profiles, deduplication and the scan pipeline',
    deps: [
      'core',
      'config',
      'security-core',
      'security-rules',
      'security-secrets',
      'security-dependencies',
      'security-config',
      'security-sast',
      'security-api',
      'security-auth',
      'security-dast',
      'security-integrations',
    ],
  },
  'security-fixes': {
    description: 'Remediation: explain, patch preview, approved apply, rollback, verify',
    deps: ['core', 'security-core', 'security-sast', 'security-scanner'],
    external: { typescript: '~5.9.3' },
  },
  'security-report': {
    description: 'Terminal, JSON, HTML, SARIF and JUnit security reports and trends',
    deps: ['core', 'security-core', 'security-compliance', 'security-rules'],
  },
  'security-ai': {
    description: 'Optional AI explanations of findings (opt-in, redacted, never auto-applied)',
    deps: ['core', 'config', 'security-core', 'generator'],
  },
};

for (const [name, info] of Object.entries(packages)) {
  const dir = path.join(root, name);
  const manifest = path.join(dir, 'package.json');
  if (existsSync(manifest)) continue;
  mkdirSync(path.join(dir, 'src'), { recursive: true });
  mkdirSync(path.join(dir, 'tests'), { recursive: true });
  const dependencies = {
    ...Object.fromEntries(info.deps.map((dep) => [`@kuwasafe/${dep}`, '*'])),
    ...(info.external ?? {}),
  };
  writeFileSync(
    manifest,
    `${JSON.stringify(
      {
        name: `@kuwasafe/${name}`,
        version: '0.0.0',
        private: true,
        type: 'module',
        description: info.description,
        exports: { '.': './src/index.ts' },
        dependencies,
      },
      null,
      2,
    )}\n`,
  );
  process.stdout.write(`created packages/${name}\n`);
}
