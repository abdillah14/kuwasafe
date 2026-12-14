import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createMemoryFs } from '@kuwasafe/core';
import { parseConfig } from '@kuwasafe/config';
import { collectProjectFacts, createSourceIndex } from '@kuwasafe/security-core';
import { apiRules, createApiScanner } from '../src/index.js';

async function scan(files: Record<string, string>) {
  const root = path.resolve('/project');
  const fs = createMemoryFs({ 'package.json': '{"name":"api"}', ...files }, root);
  return createApiScanner().run({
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
}

describe('API scanner', () => {
  it('flags password responses, stack traces, mass assignment and missing validation', async () => {
    const result = await scan({
      'src/routes.ts': `
import express from 'express';
const app = express();
app.post('/users', (req, res) => {
  Users.create(req.body);
  res.json({ password: req.body.password });
});
app.use((err, req, res, next) => { res.status(500).json({ stack: err.stack }); });
`,
    });
    const ids = result.findings.map((f) => f.ruleId);
    expect(ids).toContain('api.password-in-response');
    expect(ids).toContain('api.stack-in-error');
    expect(ids).toContain('api.unvalidated-body');
    expect(ids).toContain('api.mass-assignment');
    expect(ids).toContain('api.missing-rate-limit');
  });

  it('stays quiet when validation and rate limiting are present and passwords are omitted', async () => {
    const result = await scan({
      'src/routes.ts': `
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
app.use(rateLimit({ windowMs: 60000, max: 100 }));
app.post('/users', (req, res) => {
  const body = z.object({ email: z.string() }).parse(req.body);
  Users.create({ email: body.email });
  res.json({ email: body.email });
});
`,
    });
    expect(result.findings.filter((f) => f.ruleId !== 'api.missing-rate-limit')).toEqual([]);
  });

  it('flags IDOR lookups, cookie mutations without CSRF and admin routes', async () => {
    const result = await scan({
      'src/routes.ts': `
import session from 'express-session';
app.use(session({ secret: process.env.SESSION_SECRET }));
app.get('/users/:id', (req, res) => { Users.findById(req.params.id); });
app.post('/transfer', (req, res) => { res.json({ ok: true }); });
app.get('/admin/users', (req, res) => { res.json([]); });
`,
    });
    const ids = result.findings.map((f) => f.ruleId);
    expect(ids).toContain('api.idor-lookup');
    expect(ids).toContain('api.csrf-mutation');
    expect(ids).toContain('api.admin-route');
  });

  it('exports unique rules', () => {
    expect(new Set(apiRules.map((r) => r.id)).size).toBe(apiRules.length);
  });
});
