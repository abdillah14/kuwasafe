import { globToRegExp } from '@kuwasafe/core';
import type { SecuritySuppressionConfig } from '@kuwasafe/config';
import type { Finding, SuppressedFinding, SuppressionMatch, SuppressionProblem } from './types.js';

export interface InlineSuppression {
  line: number;
  rules: string[];
  reason: string;
  expires?: string;
  owner?: string;
  /** Lines the suppression covers (its own line and the next line). */
  covers: number[];
}

const INLINE =
  /(?:\/\/|\/\*|<!--|#)\s*kuwasafe-ignore\s+([A-Z][A-Z0-9-]*(?:\s*,\s*[A-Z][A-Z0-9-]*)*)(?:\s+(?:--|reason:)\s*(.*?))?\s*(?:\*\/|-->)?\s*$/;

const MIN_REASON = 10;

/**
 * Finds `kuwasafe-ignore` comments, for example:
 *   `// kuwasafe-ignore KS-INJ-001 -- input is validated by the gateway expires:2027-06-30 owner:@alice`
 * A suppression without a reason is returned as a problem and suppresses nothing.
 */
export function parseInlineSuppressions(
  text: string,
  file: string,
): { suppressions: InlineSuppression[]; problems: SuppressionProblem[] } {
  const suppressions: InlineSuppression[] = [];
  const problems: SuppressionProblem[] = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((content, index) => {
    if (!content.includes('kuwasafe-ignore')) return;
    const match = INLINE.exec(content);
    const line = index + 1;
    if (!match) {
      problems.push({
        file,
        line,
        message:
          'Malformed kuwasafe-ignore comment. Use: kuwasafe-ignore <RULE-ID> -- <reason of at least 10 characters>',
      });
      return;
    }
    let reason = (match[2] ?? '').trim();
    const expires = /\bexpires:(\d{4}-\d{2}-\d{2})\b/.exec(reason)?.[1];
    const owner = /\bowner:(\S+)/.exec(reason)?.[1];
    reason = reason
      .replace(/\bexpires:\S+/, '')
      .replace(/\bowner:\S+/, '')
      .trim();
    if (reason.length < MIN_REASON) {
      problems.push({
        file,
        line,
        message: `kuwasafe-ignore for ${match[1]} needs a reason of at least ${MIN_REASON} characters ("-- why this is acceptable"). It does not suppress anything.`,
      });
      return;
    }
    const code = content.slice(0, match.index).trim();
    const entry: InlineSuppression = {
      line,
      rules: (match[1] as string).split(',').map((rule) => rule.trim()),
      reason,
      covers: code.length > 0 ? [line] : [line, line + 1],
    };
    if (expires) entry.expires = expires;
    if (owner) entry.owner = owner;
    suppressions.push(entry);
  });
  return { suppressions, problems };
}

function isExpired(expires: string | undefined, now: Date): boolean {
  if (!expires) return false;
  const end = Date.parse(`${expires}T23:59:59.999Z`);
  return Number.isFinite(end) && end < now.getTime();
}

export interface SuppressionResult {
  active: Finding[];
  suppressed: SuppressedFinding[];
  problems: SuppressionProblem[];
}

export interface SuppressionOptions {
  suppressions: readonly SecuritySuppressionConfig[];
  /** Reads a project file; used to find inline comments. */
  readFile: (file: string) => Promise<string | undefined>;
  now?: Date;
}

/**
 * Splits findings into those that count and those that a reviewed suppression accepts. Suppressed findings
 * are returned (never dropped) so reports can list them with their reason. Expired and malformed
 * suppressions are reported as problems and do not suppress.
 */
export async function applySuppressions(
  findings: readonly Finding[],
  options: SuppressionOptions,
): Promise<SuppressionResult> {
  const now = options.now ?? new Date();
  const problems: SuppressionProblem[] = [];
  const configured = options.suppressions.filter((entry) => {
    if (isExpired(entry.expires, now)) {
      problems.push({
        message: `Suppression for ${entry.rule ?? entry.finding ?? entry.path} expired on ${entry.expires}; it no longer applies.`,
      });
      return false;
    }
    return true;
  });
  const compiled = configured.map((entry) => ({
    entry,
    path: entry.path ? globToRegExp(entry.path) : undefined,
  }));

  const inlineByFile = new Map<string, InlineSuppression[]>();
  const files = new Set(
    findings.map((finding) => finding.location?.file).filter(Boolean) as string[],
  );
  for (const file of files) {
    const text = await options.readFile(file);
    if (!text || !text.includes('kuwasafe-ignore')) continue;
    const parsed = parseInlineSuppressions(text, file);
    problems.push(...parsed.problems);
    inlineByFile.set(
      file,
      parsed.suppressions.filter((entry) => {
        if (!isExpired(entry.expires, now)) return true;
        problems.push({
          file,
          line: entry.line,
          message: `Inline suppression for ${entry.rules.join(', ')} expired on ${entry.expires}; it no longer applies.`,
        });
        return false;
      }),
    );
  }

  const active: Finding[] = [];
  const suppressed: SuppressedFinding[] = [];
  for (const finding of findings) {
    const file = finding.location?.file;
    const configMatch = compiled.find(({ entry, path }) => {
      if (entry.rule && entry.rule !== finding.ruleId) return false;
      if (entry.finding && entry.finding !== finding.id && entry.finding !== finding.fingerprint)
        return false;
      if (path && !(file && path.test(file))) return false;
      return true;
    });
    if (configMatch) {
      const { entry } = configMatch;
      const match: SuppressionMatch = { reason: entry.reason, origin: 'config' };
      if (entry.rule) match.rule = entry.rule;
      if (entry.finding) match.finding = entry.finding;
      if (entry.path) match.path = entry.path;
      if (entry.expires) match.expires = entry.expires;
      if (entry.owner) match.owner = entry.owner;
      suppressed.push({ finding, suppression: match });
      continue;
    }
    const line = finding.location?.line;
    const inline = file
      ? inlineByFile
          .get(file)
          ?.find(
            (entry) =>
              entry.rules.includes(finding.ruleId) &&
              line !== undefined &&
              entry.covers.includes(line),
          )
      : undefined;
    if (inline) {
      const match: SuppressionMatch = {
        rule: finding.ruleId,
        reason: inline.reason,
        origin: 'inline',
      };
      if (inline.expires) match.expires = inline.expires;
      if (inline.owner) match.owner = inline.owner;
      suppressed.push({ finding, suppression: match });
      continue;
    }
    active.push(finding);
  }
  return { active, suppressed, problems };
}
