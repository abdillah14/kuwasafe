import {
  createFinding,
  type Finding,
  type RuleMeta,
  type Scanner,
  type ScannerOutput,
  type ScanContext,
} from '@kuwasafe/security-core';
import { analyzeAuthFile } from './analyze.js';
import { authRule, authRules } from './rules.js';

export { authRules, authRule };
export { analyzeAuthFile } from './analyze.js';

function rule(id: string): RuleMeta {
  return authRule(id);
}

export function createAuthScanner(): Scanner {
  return {
    id: 'auth',
    title: 'Authentication and session analysis',
    async run(context: ScanContext): Promise<ScannerOutput> {
      const findings: Finding[] = [];
      const files = context.files.filter((file) => /\.(?:[cm]?[jt]sx?)$/.test(file));
      let sawSession = false;
      let sawCsrf = false;
      let sawExpress = false;
      let sawHelmet = false;
      for (const file of files) {
        const text = await context.files.read(file);
        if (!text) continue;
        if (/\b(?:express-session|cookie-session|cookieParser|cookie-parser)\b/.test(text))
          sawSession = true;
        if (/\b(?:csrf|csurf|csrf-csrf|doubleCsrf)\b/.test(text)) sawCsrf = true;
        if (/\bexpress\s*\(/.test(text) || /from ['"]express['"]/.test(text)) sawExpress = true;
        if (/\bhelmet\b/.test(text) || /X-Frame-Options|Content-Security-Policy/.test(text))
          sawHelmet = true;
        findings.push(...analyzeAuthFile(file, text, context.facts.frameworks));
      }
      if (sawSession && !sawCsrf) {
        findings.push(
          createFinding({
            rule: rule('auth.csrf-missing'),
            key: 'csrf',
            evidence: {
              details: { reason: 'session cookies without CSRF middleware in scanned sources' },
            },
          }),
        );
      }
      if ((sawExpress || context.facts.frameworks.includes('express')) && !sawHelmet) {
        findings.push(
          createFinding({
            rule: rule('auth.missing-helmet'),
            key: 'helmet',
            evidence: {
              details: { reason: 'express detected without helmet or explicit security headers' },
            },
          }),
        );
      }
      return {
        findings,
        notes: [
          'Auth analysis uses the TypeScript AST for tokens, session secrets, JWT verification options, SameSite cookies and NestJS guards. Uncertain CSRF/authorization cases stay manual-review.',
        ],
        stats: { files: files.length },
      };
    },
  };
}
