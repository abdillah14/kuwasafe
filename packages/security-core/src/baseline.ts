import type { ProjectFileSystem } from '@kuwasafe/core';
import type { Finding, Severity } from './types.js';

export interface BaselineEntry {
  fingerprint: string;
  ruleId: string;
  file?: string;
  severity: Severity;
  /** Short, redacted description to make the file reviewable. */
  title: string;
}

export interface BaselineFile {
  version: 1;
  createdAt: string;
  entries: BaselineEntry[];
}

export function createBaseline(findings: readonly Finding[], now = new Date()): BaselineFile {
  const seen = new Set<string>();
  const entries: BaselineEntry[] = [];
  for (const finding of findings) {
    if (seen.has(finding.fingerprint)) continue;
    seen.add(finding.fingerprint);
    entries.push({
      fingerprint: finding.fingerprint,
      ruleId: finding.ruleId,
      ...(finding.location?.file ? { file: finding.location.file } : {}),
      severity: finding.severity,
      title: finding.title,
    });
  }
  entries.sort((a, b) => a.fingerprint.localeCompare(b.fingerprint));
  return { version: 1, createdAt: now.toISOString(), entries };
}

export function parseBaseline(text: string): BaselineFile | undefined {
  try {
    const parsed = JSON.parse(text) as Partial<BaselineFile>;
    if (parsed.version !== 1 || !Array.isArray(parsed.entries)) return undefined;
    const entries = parsed.entries.filter(
      (entry): entry is BaselineEntry =>
        typeof entry === 'object' &&
        entry !== null &&
        typeof (entry as BaselineEntry).fingerprint === 'string' &&
        typeof (entry as BaselineEntry).ruleId === 'string',
    );
    return { version: 1, createdAt: String(parsed.createdAt ?? ''), entries };
  } catch {
    return undefined;
  }
}

export async function readBaseline(
  fs: ProjectFileSystem,
  absolutePath: string,
): Promise<BaselineFile | undefined> {
  const text = await fs.readFileIfExists(absolutePath);
  return text === undefined ? undefined : parseBaseline(text);
}

/**
 * Separates findings that were already accepted when the baseline was recorded from new ones. Baselined
 * findings are returned, not discarded, and are reported separately.
 */
export function applyBaseline(
  findings: readonly Finding[],
  baseline: BaselineFile | undefined,
): { fresh: Finding[]; baselined: Finding[] } {
  if (!baseline) return { fresh: [...findings], baselined: [] };
  const known = new Set(baseline.entries.map((entry) => entry.fingerprint));
  const fresh: Finding[] = [];
  const baselined: Finding[] = [];
  for (const finding of findings)
    (known.has(finding.fingerprint) ? baselined : fresh).push(finding);
  return { fresh, baselined };
}
