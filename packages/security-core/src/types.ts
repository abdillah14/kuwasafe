import type { CommandExecutor, Logger, ProjectFileSystem } from '@kuwasafe/core';
import type { SecurityConfig } from '@kuwasafe/config';

/** Severity from most to least serious. */
export const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'] as const;
export type Severity = (typeof SEVERITIES)[number];

/** How sure the engine is that the finding is real. Never used to inflate severity. */
export const CONFIDENCES = ['high', 'medium', 'low'] as const;
export type Confidence = (typeof CONFIDENCES)[number];

/**
 * What kind of statement a finding makes. Reports never present the weaker kinds as confirmed.
 *
 * - `confirmed`: demonstrated by data or by observed behavior (a known-vulnerable package version that is
 *   installed, an exposed secret, a header missing from a real response).
 * - `potential`: untrusted data reaches a dangerous operation in the source, but exploitability depends on
 *   code the analysis did not see.
 * - `suspicious`: a risky code pattern without proven untrusted input.
 * - `configuration`: an insecure or missing setting.
 * - `informational`: a hardening recommendation.
 * - `manual-review`: the tool cannot decide; a person must check.
 */
export const FINDING_KINDS = [
  'confirmed',
  'potential',
  'suspicious',
  'configuration',
  'informational',
  'manual-review',
] as const;
export type FindingKind = (typeof FINDING_KINDS)[number];

export const CATEGORIES = [
  'injection',
  'xss',
  'csrf',
  'cors',
  'clickjacking',
  'headers',
  'cookies',
  'redirect',
  'authentication',
  'authorization',
  'session',
  'ssrf',
  'path-traversal',
  'file-upload',
  'prototype-pollution',
  'deserialization',
  'denial-of-service',
  'process-execution',
  'secrets',
  'cryptography',
  'data-exposure',
  'logging',
  'configuration',
  'dependency',
  'supply-chain',
  'redos',
  'error-handling',
  'client-side',
] as const;
export type VulnerabilityCategory = (typeof CATEGORIES)[number];

export type ScannerId =
  'sast' | 'dependencies' | 'secrets' | 'configuration' | 'api' | 'auth' | 'dast' | 'integrations';

export type FixAvailability = 'auto' | 'suggested' | 'manual' | 'none';

export type VerificationStatus = 'unverified' | 'verified' | 'partially-verified' | 'unresolved';

export interface FindingLocation {
  /** Project-relative POSIX path. Empty for findings about a running target. */
  file: string;
  line: number;
  column: number;
  endLine?: number;
  endColumn?: number;
}

/** One step of the path an untrusted value took from its source to a dangerous operation. */
export interface TraceStep {
  file: string;
  line: number;
  column: number;
  /** What happens at this step, for example `req.query.id is read` or `used in db.query(...)`. */
  note: string;
}

export interface FindingEvidence {
  /** The affected source line(s), with any secret value redacted. */
  snippet?: string;
  /** Source-to-sink path for taint findings. */
  trace?: TraceStep[];
  /** Structured facts (versions, header values, request/response summaries). Never secret values. */
  details?: Record<string, string | number | boolean>;
}

export interface FindingSource {
  /** `kuwasafe` for native rules; otherwise the tool or database that produced the finding. */
  engine: string;
  scanner: ScannerId;
  ruleVersion?: string;
  /** The identifier the third-party tool used (Semgrep check id, OSV id, ...). */
  externalId?: string;
}

export interface Finding {
  /** Stable identifier of this finding: `F-` plus 12 hex digits of its fingerprint. */
  id: string;
  ruleId: string;
  title: string;
  description: string;
  severity: Severity;
  confidence: Confidence;
  kind: FindingKind;
  category: VulnerabilityCategory;
  cwe: string[];
  owasp: string[];
  owaspApi: string[];
  cvss?: { score: number; version: string; vector?: string };
  location?: FindingLocation;
  evidence: FindingEvidence;
  impact: string;
  remediation: string;
  references: string[];
  fix: { availability: FixAvailability; summary?: string };
  verification: { status: VerificationStatus; detail?: string; at?: string };
  source: FindingSource;
  /** Frameworks the rule is specific to, when it is. */
  frameworks?: string[];
  /** Set for dependency findings. */
  package?: {
    name: string;
    version: string;
    ecosystem: string;
    direct: boolean;
    fixedIn?: string[];
  };
  /** Honest limits of how this finding was derived, for example `analysis does not cross files`. */
  limitations?: string[];
  /** Hash that identifies the finding across scans (independent of line numbers). */
  fingerprint: string;
}

export interface RuleExample {
  /** Project-relative path to content. The scanners run on these files in memory. */
  files: Record<string, string>;
}

/** Everything known about a rule; the catalog, the docs, SARIF and the dashboard are generated from it. */
export interface RuleMeta {
  id: string;
  title: string;
  version: string;
  scanner: ScannerId;
  category: VulnerabilityCategory;
  severity: Severity;
  confidence: Confidence;
  kind: FindingKind;
  cwe: string[];
  owasp: string[];
  owaspApi?: string[];
  description: string;
  impact: string;
  remediation: string;
  references: string[];
  /** Frameworks the rule applies to; absent means any JavaScript or TypeScript project. */
  frameworks?: string[];
  fix: FixAvailability;
  /** What the rule cannot see; shown in the rule reference. */
  limitations: string[];
  /** Code that must trigger the rule and code that must not. Used by the conformance tests and the docs. */
  examples?: { vulnerable: RuleExample; secure: RuleExample };
}

export interface SourceFile {
  path: string;
  text: string;
}

/** Read access to the files a scan may look at. Applies include/exclude globs, size and count limits. */
export interface SourceIndex {
  /** Project-relative POSIX paths of every scannable file (all text file types), sorted. */
  list(): string[];
  /** Paths matching a predicate. */
  filter(predicate: (relPath: string) => boolean): string[];
  /** File content, or undefined when missing, too large, binary or excluded. */
  read(relPath: string): Promise<string | undefined>;
  /** Files that were skipped, with the reason (size, binary, excluded...). Nothing is skipped silently. */
  skipped(): Array<{ path: string; reason: string }>;
  /** True when the number of files hit `maxFiles`. */
  truncated(): boolean;
}

export interface ProjectFacts {
  /** Detected frameworks, for example `express`, `nest`, `next`, `react`, `vue`, `node`. */
  frameworks: string[];
  /** Every declared dependency across the root and workspace packages (name to range). */
  dependencies: Map<string, string>;
  /** Names of dependencies declared in `dependencies`, not `devDependencies`, anywhere in the project. */
  runtimeDependencies: Set<string>;
  workspaces: Array<{ name: string; dir: string }>;
  packageManager: string;
}

export interface ScanOptions {
  /** Restrict rule evaluation to these rule ids. */
  rules?: string[];
  /** Restrict scanning to these project-relative files (incremental / `--changed`). */
  files?: string[];
  /** Overrides `security.dependencies.online`. */
  online?: boolean;
  /** Hosts approved for remote DAST / ZAP baseline via `--approve-remote`. */
  approvedRemoteHosts?: string[];
}

export interface ScanContext {
  rootDir: string;
  fs: ProjectFileSystem;
  exec: CommandExecutor;
  config: SecurityConfig;
  files: SourceIndex;
  facts: ProjectFacts;
  logger?: Logger;
  signal?: AbortSignal;
  env: NodeJS.ProcessEnv;
  options: ScanOptions;
  /** Injected for tests; defaults to the global `fetch`. */
  fetch?: typeof fetch;
  now?: () => Date;
}

/** What a scanner learned about the data it relied on, so reports never overstate what was checked. */
export interface IntelligenceStatus {
  source: string;
  /** False when a database or tool could not be consulted; the reason is in `detail`. */
  queried: boolean;
  detail: string;
}

export interface ScannerOutput {
  findings: Finding[];
  /** Human readable remarks: skipped checks, limitations, what could not be analysed. */
  notes: string[];
  intelligence?: IntelligenceStatus[];
  stats?: Record<string, number>;
}

export interface Scanner {
  id: ScannerId;
  title: string;
  run(context: ScanContext): Promise<ScannerOutput>;
}

export type ScannerStatus = 'completed' | 'failed' | 'skipped' | 'cancelled';

export interface ScannerReport {
  id: ScannerId;
  title: string;
  status: ScannerStatus;
  durationMs: number;
  findingCount: number;
  notes: string[];
  /** Why the scanner failed or was skipped. */
  error?: string;
  intelligence: IntelligenceStatus[];
  stats: Record<string, number>;
}

export interface SuppressionMatch {
  rule?: string;
  finding?: string;
  path?: string;
  reason: string;
  expires?: string;
  owner?: string;
  /** `config` or `inline` (a `kuwasafe-ignore` comment). */
  origin: 'config' | 'inline';
}

export interface SuppressedFinding {
  finding: Finding;
  suppression: SuppressionMatch;
}

export interface SuppressionProblem {
  message: string;
  file?: string;
  line?: number;
}

export interface ScanResult {
  schemaVersion: 1;
  startedAt: string;
  durationMs: number;
  rootDir: string;
  /** Findings that count: not suppressed and not part of the baseline. */
  findings: Finding[];
  suppressed: SuppressedFinding[];
  /** Findings accepted through the baseline file. */
  baselined: Finding[];
  /** Suppressions that expired or are malformed; they do not suppress anything. */
  suppressionProblems: SuppressionProblem[];
  scanners: ScannerReport[];
  /** Files that were not scanned and why. */
  skippedFiles: Array<{ path: string; reason: string }>;
  frameworks: string[];
  filesScanned: number;
  /** Always present so a report can state what was and was not checked. */
  limitations: string[];
  cancelled: boolean;
  kuwasafeVersion: string;
}

export function isSeverity(value: string): value is Severity {
  return (SEVERITIES as readonly string[]).includes(value);
}
