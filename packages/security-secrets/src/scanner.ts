import type { Scanner, ScannerOutput, ScanContext } from '@kuwasafe/security-core';
import { detectSecretsInText } from './detect.js';
import { secretsRules } from './rules.js';

export function createSecretsScanner(): Scanner {
  return {
    id: 'secrets',
    title: 'Secret detection',
    async run(context: ScanContext): Promise<ScannerOutput> {
      const findings = [];
      const codeFiles = context.files.filter((file) => !file.endsWith('.md'));
      for (const file of codeFiles) {
        if (context.signal?.aborted) break;
        const text = await context.files.read(file);
        if (text === undefined) continue;
        findings.push(...detectSecretsInText(text, file));
      }
      return {
        findings,
        notes: [
          'Secret values are redacted in findings. Rotate any real credential that matches a rule, even in tests.',
        ],
        stats: { files: codeFiles.length, findings: findings.length },
      };
    },
  };
}

export { secretsRules };
