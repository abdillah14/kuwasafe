import type { Scanner, ScannerOutput, ScanContext } from '@kuwasafe/security-core';
import { analyzeFile } from './analyze.js';
import { analyzeFrameworks } from './frameworks.js';
import { analyzeProject } from './project.js';
import { sastRules } from './rules.js';

export function createSastScanner(): Scanner {
  return {
    id: 'sast',
    title: 'Static application security testing',
    async run(context: ScanContext): Promise<ScannerOutput> {
      const findings = [];
      const files = context.files.filter(
        (file) =>
          /\.(?:[cm]?[jt]sx?|vue)$/.test(file) &&
          !file.includes('.test.') &&
          !file.includes('.spec.'),
      );
      const sources = new Map<string, string>();
      for (const file of files) {
        if (context.signal?.aborted) break;
        const text = await context.files.read(file);
        if (text === undefined) continue;
        sources.set(file, text);
        findings.push(...analyzeFile(file, text));
        findings.push(...analyzeFrameworks(file, text, context.facts.frameworks));
      }
      findings.push(...analyzeProject(sources, { workspaces: context.facts.workspaces }));
      return {
        findings,
        notes: [
          'SAST follows relative imports across the scanned project, including workspace packages. It does not analyse node_modules, computed dynamic imports, or runtime reflection. Findings are potential or suspicious unless stated otherwise.',
        ],
        stats: { files: files.length, findings: findings.length },
      };
    },
  };
}

export { sastRules };
