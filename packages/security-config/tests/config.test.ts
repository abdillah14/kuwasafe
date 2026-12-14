import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createMemoryFs } from '@kuwasafe/core';
import { parseConfig } from '@kuwasafe/config';
import { collectProjectFacts, createSourceIndex } from '@kuwasafe/security-core';
import { configRules, createConfigScanner } from '../src/index.js';

describe('createConfigScanner', () => {
  it('flags TLS bypass, open CORS, insecure cookies and debug mode', async () => {
    const root = path.resolve('/project');
    const fs = createMemoryFs(
      {
        'package.json': '{"name":"x"}',
        'src/app.ts': `
import cors from 'cors';
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
app.use(cors({ origin: '*' }));
app.use(session({ secret: 'x', cookie: { secure: false, httpOnly: false } }));
DEBUG=true
`,
      },
      root,
    );
    const result = await createConfigScanner().run({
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
    const ids = new Set(result.findings.map((f) => f.ruleId));
    expect(ids.has('config.tls-reject-unauthorized-disabled')).toBe(true);
    expect(ids.has('config.cors-origin-star')).toBe(true);
    expect(ids.has('config.cookie-insecure')).toBe(true);
    expect(ids.has('config.debug-exposure')).toBe(true);
    expect(result.findings.every((f) => f.kind === 'configuration')).toBe(true);
  });

  it('stays quiet on a secure snippet', async () => {
    const root = path.resolve('/project');
    const fs = createMemoryFs(
      {
        'package.json': '{"name":"x"}',
        'src/app.ts': `
import cors from 'cors';
app.use(cors({ origin: ['https://app.example'] }));
app.use(session({ secret: process.env.SESSION_SECRET, cookie: { secure: true, httpOnly: true, sameSite: 'lax' } }));
`,
      },
      root,
    );
    const result = await createConfigScanner().run({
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
    expect(result.findings).toEqual([]);
  });

  it('exports unique config rules', () => {
    expect(new Set(configRules.map((r) => r.id)).size).toBe(configRules.length);
  });
});
