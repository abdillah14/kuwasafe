import { createFinding, lineSnippet, type Finding } from '@kuwasafe/security-core';
import { sastRule } from './rules.js';

const PUBLIC_SECRET =
  /\b(?:NEXT_PUBLIC_|VITE_|NUXT_PUBLIC_|REACT_APP_)[A-Z0-9_]*(?:SECRET|PASSWORD|TOKEN|PRIVATE|API_KEY|APIKEY)[A-Z0-9_]*\b/g;

function lineOf(text: string, index: number): number {
  return text.slice(0, index).split(/\r?\n/).length;
}

/**
 * Framework-aware checks that the generic AST pass does not cover. Public env prefixes are treated as
 * client-visible regardless of framework version.
 */
export function analyzeFrameworks(
  file: string,
  text: string,
  frameworks: readonly string[],
): Finding[] {
  const findings: Finding[] = [];
  const posix = file.replace(/\\/g, '/');

  PUBLIC_SECRET.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = PUBLIC_SECRET.exec(text))) {
    const line = lineOf(text, match.index);
    findings.push(
      createFinding({
        rule: sastRule('sast.client-secret'),
        location: { file: posix, line, column: 1 },
        evidence: { snippet: lineSnippet(text, line) },
        key: `${posix}:pub:${match.index}`,
      }),
    );
  }

  const clientModule =
    /^\s*['"]use client['"]/m.test(text) ||
    /\.(?:tsx|jsx|vue)$/.test(posix) ||
    /\/(?:components|pages)\//.test(posix);
  if (clientModule) {
    const envSecret = /process\.env\.([A-Z0-9_]*(?:SECRET|PASSWORD|PRIVATE_KEY|API_KEY)[A-Z0-9_]*)/;
    const found = envSecret.exec(text);
    if (found && !/NEXT_PUBLIC_|VITE_|NUXT_PUBLIC_|REACT_APP_/.test(found[0])) {
      const line = lineOf(text, found.index);
      findings.push(
        createFinding({
          rule: sastRule('sast.client-secret'),
          location: { file: posix, line, column: 1 },
          evidence: { snippet: lineSnippet(text, line) },
          key: `${posix}:client-env`,
          frameworks: frameworks.filter((id) => id === 'react' || id === 'vue' || id === 'next'),
        }),
      );
    }
  }

  return findings;
}
