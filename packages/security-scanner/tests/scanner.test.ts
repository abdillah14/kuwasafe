import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createMemoryFs } from '@kuwasafe/core';
import { parseConfig } from '@kuwasafe/config';
import { runSecurityScan } from '../src/index.js';

describe('runSecurityScan', () => {
  it('runs the sast and secrets profiles and dedupes findings', async () => {
    const root = path.resolve('/project');
    const fs = createMemoryFs(
      {
        'package.json': '{"name":"scan-demo","type":"module"}',
        'src/vuln.ts': `
import { exec } from 'node:child_process';
export function handle(req: any) {
  exec('ls ' + req.query.cmd);
  eval(req.body.code);
}
export const token = "npm_abcdefghijklmnopqrstuvwxyz0123456789";
`,
      },
      root,
    );
    const result = await runSecurityScan({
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
      config: parseConfig({
        security: {
          scanners: {
            sast: true,
            secrets: true,
            dependencies: false,
            configuration: false,
            api: false,
            auth: false,
            dast: false,
          },
          dependencies: { online: false },
        },
      }).security,
      env: {},
      profile: 'all',
      options: { online: false },
    });

    const ids = result.findings.map((f) => f.ruleId);
    expect(ids).toContain('sast.command-injection');
    expect(ids).toContain('sast.eval');
    expect(ids).toContain('secrets.npm-token');
    expect(result.scanners.every((s) => s.status === 'completed' || s.status === 'skipped')).toBe(
      true,
    );
    expect(result.filesScanned).toBeGreaterThan(0);
    expect(result.limitations.length).toBeGreaterThan(0);
    expect(result.schemaVersion).toBe(1);
  });

  it('drops findings for rules disabled in config', async () => {
    const root = path.resolve('/project');
    const fs = createMemoryFs(
      {
        'package.json': '{"name":"x"}',
        'src/a.ts': 'eval(userInput);\n',
      },
      root,
    );
    const result = await runSecurityScan({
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
      config: parseConfig({
        security: {
          rules: { 'sast.eval': { enabled: false } },
          scanners: {
            sast: true,
            secrets: false,
            dependencies: false,
            configuration: false,
            api: false,
            auth: false,
            dast: false,
          },
          dependencies: { online: false },
        },
      }).security,
      env: {},
      profile: 'sast',
      options: { online: false },
    });
    expect(result.findings.some((f) => f.ruleId === 'sast.eval')).toBe(false);
  });

  it('honours the secrets profile only', async () => {
    const root = path.resolve('/project');
    const fs = createMemoryFs(
      {
        'package.json': '{"name":"x"}',
        'src/a.ts': 'eval(x);\nexport const t = "npm_abcdefghijklmnopqrstuvwxyz0123456789";\n',
      },
      root,
    );
    const result = await runSecurityScan({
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
      config: parseConfig({ security: { dependencies: { online: false } } }).security,
      env: {},
      profile: 'secrets',
      options: { online: false },
    });
    expect(result.scanners.map((s) => s.id)).toEqual(['secrets']);
    expect(result.findings.every((f) => f.ruleId.startsWith('secrets.'))).toBe(true);
  });
});
