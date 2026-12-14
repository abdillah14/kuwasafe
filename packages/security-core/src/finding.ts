import { createHash } from 'node:crypto';
import { redactSecrets } from './redact.js';
import type {
  Finding,
  FindingEvidence,
  FindingKind,
  FindingLocation,
  FindingSource,
  Confidence,
  Severity,
  RuleMeta,
} from './types.js';

export interface FindingInit {
  rule: RuleMeta;
  /** Overrides the rule's severity, for findings whose severity depends on context (CVSS, framework). */
  severity?: Severity;
  confidence?: Confidence;
  kind?: FindingKind;
  /** Specific description; defaults to the rule's. */
  description?: string;
  title?: string;
  location?: FindingLocation;
  evidence?: FindingEvidence;
  /** Distinguishes findings of the same rule in the same place (package@version+advisory, header name...). */
  key?: string;
  engine?: string;
  externalId?: string;
  remediation?: string;
  references?: string[];
  limitations?: string[];
  frameworks?: string[];
  package?: Finding['package'];
  cvss?: Finding['cvss'];
  cwe?: string[];
  fixSummary?: string;
}

/** Collapses whitespace so reformatting does not change a fingerprint. */
export function normalizeSnippet(snippet: string): string {
  return snippet.replace(/\s+/g, ' ').trim();
}

export function fingerprintOf(parts: Array<string | number | undefined>): string {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(`${part ?? ''}\0`);
  return hash.digest('hex');
}

/**
 * Builds a finding from a rule and the specifics of one occurrence. The fingerprint depends on the rule,
 * the file, the affected code and an optional key, but not on line numbers, so a finding keeps its identity
 * when code above it changes.
 */
export function createFinding(init: FindingInit): Finding {
  const { rule } = init;
  const snippet = init.evidence?.snippet;
  const evidence: FindingEvidence = { ...init.evidence };
  if (snippet !== undefined) evidence.snippet = redactSecrets(snippet);
  const fingerprint = fingerprintOf([
    rule.id,
    init.location?.file,
    snippet === undefined ? undefined : normalizeSnippet(snippet),
    init.key,
  ]);
  const source: FindingSource = {
    engine: init.engine ?? 'kuwasafe',
    scanner: rule.scanner,
    ruleVersion: rule.version,
  };
  if (init.externalId) source.externalId = init.externalId;
  const finding: Finding = {
    id: `F-${fingerprint.slice(0, 12)}`,
    ruleId: rule.id,
    title: init.title ?? rule.title,
    description: init.description ?? rule.description,
    severity: init.severity ?? rule.severity,
    confidence: init.confidence ?? rule.confidence,
    kind: init.kind ?? rule.kind,
    category: rule.category,
    cwe: init.cwe ?? rule.cwe,
    owasp: rule.owasp,
    owaspApi: rule.owaspApi ?? [],
    evidence,
    impact: rule.impact,
    remediation: init.remediation ?? rule.remediation,
    references: init.references ?? rule.references,
    fix: {
      availability: rule.fix,
      ...(init.fixSummary ? { summary: init.fixSummary } : {}),
    },
    verification: { status: 'unverified' },
    source,
    fingerprint,
  };
  if (init.location) finding.location = init.location;
  if (init.cvss) finding.cvss = init.cvss;
  if (init.package) finding.package = init.package;
  const frameworks = init.frameworks ?? rule.frameworks;
  if (frameworks && frameworks.length > 0) finding.frameworks = frameworks;
  if (init.limitations && init.limitations.length > 0) finding.limitations = init.limitations;
  return finding;
}

/**
 * Removes duplicates (same fingerprint and same line) and gives repeated, otherwise identical findings in
 * one file distinct fingerprints and ids by numbering them. When duplicates differ, the more serious or
 * more certain finding is kept.
 */
export function dedupeFindings(findings: readonly Finding[]): Finding[] {
  const rank = { critical: 4, high: 3, medium: 2, low: 1, info: 0 } as const;
  const conf = { high: 2, medium: 1, low: 0 } as const;
  const better = (a: Finding, b: Finding): Finding =>
    rank[a.severity] !== rank[b.severity]
      ? rank[a.severity] > rank[b.severity]
        ? a
        : b
      : conf[a.confidence] >= conf[b.confidence]
        ? a
        : b;

  const exact = new Map<string, Finding>();
  for (const finding of findings) {
    const key = `${finding.fingerprint}\0${finding.location?.line ?? 0}\0${finding.location?.column ?? 0}`;
    const existing = exact.get(key);
    exact.set(key, existing ? better(existing, finding) : finding);
  }
  const result: Finding[] = [];
  const seen = new Map<string, number>();
  const ordered = [...exact.values()].sort(
    (a, b) =>
      (a.location?.file ?? '').localeCompare(b.location?.file ?? '') ||
      (a.location?.line ?? 0) - (b.location?.line ?? 0) ||
      (a.location?.column ?? 0) - (b.location?.column ?? 0),
  );
  for (const finding of ordered) {
    const count = seen.get(finding.fingerprint) ?? 0;
    seen.set(finding.fingerprint, count + 1);
    if (count === 0) {
      result.push(finding);
      continue;
    }
    // Same code pattern repeated in the file: number the occurrences so ids stay unique and stable.
    const fingerprint = fingerprintOf([finding.fingerprint, count]);
    result.push({ ...finding, fingerprint, id: `F-${fingerprint.slice(0, 12)}` });
  }
  return result;
}

/** Position helpers for a text: 1-based line and column of a character offset. */
export function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
}

export function positionAt(
  starts: readonly number[],
  offset: number,
): { line: number; column: number } {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if ((starts[mid] as number) <= offset) low = mid;
    else high = mid - 1;
  }
  return { line: low + 1, column: offset - (starts[low] as number) + 1 };
}

/** The text of a 1-based line, trimmed and capped; used as evidence. */
export function lineSnippet(text: string, line: number, maxLength = 200): string {
  const content = text.split(/\r?\n/)[line - 1] ?? '';
  const trimmed = content.trim();
  return trimmed.length > maxLength ? `${trimmed.slice(0, maxLength)}…` : trimmed;
}
