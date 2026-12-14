import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createTempProject, runCli } from '../helpers/project.js';

const project = createTempProject({
  'package.json': { name: 'security-fixture', version: '1.0.0', type: 'module' },
  'src/vuln.ts': `import { exec } from 'node:child_process';
export function handle(req: { query: { cmd: string }; body: { code: string } }) {
  exec('ls ' + req.query.cmd);
  eval(req.body.code);
}
export const token = "npm_abcdefghijklmnopqrstuvwxyz0123456789";
`,
});
afterAll(() => project.cleanup());

describe('kuwasafe security', () => {
  it('scan finds sast and secret issues and writes reports', async () => {
    const result = await runCli(
      ['security', 'scan', '--offline', '--json', '--format', 'json,html,sarif'],
      project.dir,
    );
    expect(result.code, result.stderr + result.stdout).toBe(5);
    const report = JSON.parse(result.stdout) as {
      findings: Array<{ ruleId: string; evidence?: { snippet?: string } }>;
      scanners: Array<{ id: string; status: string }>;
    };
    const ids = report.findings.map((finding) => finding.ruleId);
    expect(ids).toContain('sast.command-injection');
    expect(ids).toContain('sast.eval');
    expect(ids).toContain('secrets.npm-token');
    expect(
      report.findings.every((finding) => !finding.evidence?.snippet?.includes('npm_abcdef')),
    ).toBe(true);
    expect(
      report.scanners.some((scanner) => scanner.id === 'sast' && scanner.status === 'completed'),
    ).toBe(true);
    expect(project.dir).toBeTruthy();
    const { existsSync } = await import('node:fs');
    expect(existsSync(path.join(project.dir, '.kuwasafe', 'security', 'report.json'))).toBe(true);
    expect(existsSync(path.join(project.dir, '.kuwasafe', 'security', 'index.html'))).toBe(true);
    expect(existsSync(path.join(project.dir, '.kuwasafe', 'security', 'report.sarif'))).toBe(true);
  }, 120_000);

  it('lists rules', async () => {
    const result = await runCli(['security', 'rules', '--json'], project.dir);
    expect(result.code).toBe(0);
    const rules = JSON.parse(result.stdout) as Array<{ id: string }>;
    expect(rules.length).toBeGreaterThan(20);
    expect(rules.some((rule) => rule.id === 'sast.eval')).toBe(true);
    expect(rules.some((rule) => rule.id === 'sast.nosql-injection')).toBe(true);
  }, 60_000);

  it('refuses to apply fixes without --yes', async () => {
    await runCli(['security', 'scan', '--offline', '--quiet'], project.dir);
    const result = await runCli(['security', 'fix'], project.dir);
    expect(result.code).toBe(0);
    expect(result.stdout).toMatch(/--yes|manual|No automatic|Recommended fix/i);
  }, 60_000);
});
