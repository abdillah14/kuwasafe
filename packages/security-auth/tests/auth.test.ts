import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createMemoryFs } from '@kuwasafe/core';
import { parseConfig } from '@kuwasafe/config';
import { collectProjectFacts, createSourceIndex } from '@kuwasafe/security-core';
import { authRules, createAuthScanner } from '../src/index.js';

async function scan(files: Record<string, string>, manifest = '{"name":"auth"}') {
  const root = path.resolve('/project');
  const fs = createMemoryFs({ 'package.json': manifest, ...files }, root);
  return createAuthScanner().run({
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

describe('auth scanner', () => {
  it('flags localStorage tokens, literal session secrets and weak reset tokens', async () => {
    const result = await scan({
      'src/auth.ts': `
localStorage.setItem('access_token', token);
session({ secret: 'keyboard-cat-secret' });
function reset() { const token = Math.random().toString(36); return token; }
`,
    });
    const ids = result.findings.map((f) => f.ruleId);
    expect(ids).toContain('auth.token-in-localstorage');
    expect(ids).toContain('auth.session-secret-literal');
    expect(ids).toContain('auth.password-reset-token');
  });

  it('flags Nest mutating routes without nearby guards', async () => {
    const result = await scan(
      {
        'src/users.controller.ts': `
import { Controller, Post } from '@nestjs/common';
@Controller('users')
export class UsersController {
  @Post()
  create() { return true; }
}
`,
      },
      '{"name":"nest","dependencies":{"@nestjs/common":"11.0.0","@nestjs/core":"11.0.0"}}',
    );
    expect(result.findings.map((f) => f.ruleId)).toContain('auth.nest-unguarded-mutation');
  });

  it('does not flag a Nest route that uses UseGuards', async () => {
    const result = await scan(
      {
        'src/users.controller.ts': `
import { Controller, Post, UseGuards } from '@nestjs/common';
@Controller('users')
export class UsersController {
  @UseGuards(AuthGuard)
  @Post()
  create() { return true; }
}
`,
      },
      '{"name":"nest","dependencies":{"@nestjs/common":"11.0.0","@nestjs/core":"11.0.0"}}',
    );
    expect(result.findings.map((f) => f.ruleId)).not.toContain('auth.nest-unguarded-mutation');
  });

  it('flags jwt.verify without algorithms and cookies without SameSite', async () => {
    const result = await scan({
      'src/jwt.ts': `
import jwt from 'jsonwebtoken';
jwt.verify(token, secret);
session({ secret: process.env.SESSION_SECRET, cookie: { httpOnly: true } });
`,
    });
    const ids = result.findings.map((f) => f.ruleId);
    expect(ids).toContain('auth.jwt-verify-algorithms');
    expect(ids).toContain('auth.cookie-samesite');
  });

  it('exports unique rules', () => {
    expect(new Set(authRules.map((r) => r.id)).size).toBe(authRules.length);
  });
});
