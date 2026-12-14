import {
  createFinding,
  type Finding,
  type RuleMeta,
  type Scanner,
  type ScannerOutput,
  type ScanContext,
} from '@kuwasafe/security-core';
import { analyzeApiFile } from './analyze.js';
import { apiRule, apiRules } from './rules.js';

export { apiRules, apiRule };
export { analyzeApiFile } from './analyze.js';

function rule(id: string): RuleMeta {
  return apiRule(id);
}

export function createApiScanner(): Scanner {
  return {
    id: 'api',
    title: 'API security analysis',
    async run(context: ScanContext): Promise<ScannerOutput> {
      const findings: Finding[] = [];
      const files = context.files.filter((file) => /\.(?:[cm]?[jt]sx?)$/.test(file));
      let sawRoute = false;
      let sawRateLimit = false;
      for (const file of files) {
        const text = await context.files.read(file);
        if (!text) continue;
        if (/\b(?:rateLimit|rate-limit|express-rate-limit|ThrottlerModule|slowDown)\b/.test(text)) {
          sawRateLimit = true;
        }
        if (/\b(?:router|app|Controller|@(?:Get|Post|Put|Patch|Delete))\b/.test(text))
          sawRoute = true;
        findings.push(...analyzeApiFile(file, text));
      }
      if (sawRoute && !sawRateLimit) {
        findings.push(
          createFinding({
            rule: rule('api.missing-rate-limit'),
            key: 'no-rate-limit',
            evidence: {
              details: { reason: 'no rate-limit library referenced in scanned sources' },
            },
          }),
        );
      }
      return {
        findings,
        notes: [
          'API analysis uses the TypeScript AST for response, persistence, IDOR, CSRF and admin-route checks. Uncertain authorization cases stay manual-review.',
        ],
        stats: { files: files.length },
      };
    },
  };
}
