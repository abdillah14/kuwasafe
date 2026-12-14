import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createMemoryFs } from '@kuwasafe/core';
import { createFinding, type RuleMeta } from '@kuwasafe/security-core';
import { applyFix, planFix, rollbackFix, verifyFix } from '../src/index.js';

const rule: RuleMeta = {
  id: 'sast.weak-crypto',
  title: 'Weak cryptography',
  version: '1.0.0',
  scanner: 'sast',
  category: 'cryptography',
  severity: 'medium',
  confidence: 'medium',
  kind: 'suspicious',
  cwe: ['CWE-328'],
  owasp: ['A02:2021'],
  description: 'md5',
  impact: 'weak',
  remediation: 'use sha256',
  references: [],
  fix: 'auto',
  limitations: [],
};

describe('security fixes', () => {
  it('previews and applies an md5 replacement only after approval', async () => {
    const source =
      "import { createHash } from 'node:crypto';\nexport const h = createHash('md5');\n";
    const finding = createFinding({
      rule,
      location: { file: 'src/hash.ts', line: 2, column: 20 },
      evidence: { snippet: "createHash('md5')" },
      key: 'md5',
    });
    const plan = planFix(finding, source);
    expect(plan.mode).toBe('auto');
    expect(plan.diff).toContain("createHash('sha256')");

    const root = path.resolve('/project');
    const fs = createMemoryFs({ 'src/hash.ts': source }, root);
    const denied = await applyFix({ rootDir: root, fs, plan, approved: false });
    expect(denied.applied).toBe(false);
    expect(await fs.readFile(path.join(root, 'src/hash.ts'))).toBe(source);

    const applied = await applyFix({ rootDir: root, fs, plan, approved: true });
    expect(applied.applied).toBe(true);
    expect(applied.verification).toBe('unverified');
    const next = await fs.readFile(path.join(root, 'src/hash.ts'));
    expect(next).toContain("createHash('sha256')");
    expect(verifyFix(plan, next)).toBe('verified');

    await rollbackFix({ rootDir: root, fs, file: 'src/hash.ts', previousContent: source });
    expect(await fs.readFile(path.join(root, 'src/hash.ts'))).toBe(source);
  });

  it('does not auto-rewrite SQL concatenation when the driver is unknown', () => {
    const finding = createFinding({
      rule: { ...rule, id: 'sast.sql-concat', category: 'injection', fix: 'suggested' },
      location: { file: 'src/db.ts', line: 1, column: 1 },
      key: 'sql',
    });
    const plan = planFix(finding, 'db.query(`select ${id}`)');
    expect(plan.mode).toBe('suggest');
    expect(plan.nextContent).toBeUndefined();
  });

  it('parameterizes concatenated SQL when the postgres driver is identifiable', () => {
    const source = `import pg from 'pg';\nexport function load(db: any, id: string) {\n  return db.query(\`select * from users where id = \${id}\`);\n}\n`;
    const finding = createFinding({
      rule: { ...rule, id: 'sast.sql-concat', category: 'injection', fix: 'suggested' },
      location: { file: 'src/db.ts', line: 3, column: 10 },
      key: 'sql-pg',
    });
    const plan = planFix(finding, source);
    expect(plan.mode).toBe('auto');
    expect(plan.nextContent).toContain("db.query('select * from users where id = $1', [id])");
    expect(verifyFix(plan, plan.nextContent!)).toBe('verified');
  });

  it('plans a package-manager upgrade instead of editing the lockfile', () => {
    const finding = createFinding({
      rule: { ...rule, id: 'deps.known-vuln', category: 'dependency', scanner: 'dependencies' },
      package: {
        name: 'left-pad',
        version: '1.3.0',
        ecosystem: 'npm',
        direct: true,
        fixedIn: ['1.3.1'],
      },
      key: 'left-pad',
    });
    const plan = planFix(finding, undefined, { packageManager: 'pnpm' });
    expect(plan.mode).toBe('auto');
    expect(plan.command).toEqual({ command: 'pnpm', args: ['add', 'left-pad@1.3.1'] });
  });
});
