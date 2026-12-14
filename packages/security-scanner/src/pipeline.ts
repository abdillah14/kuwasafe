import path from 'node:path';
import {
  KUWASAFE_VERSION,
  type CommandExecutor,
  type Logger,
  type ProjectFileSystem,
} from '@kuwasafe/core';
import type { SecurityConfig } from '@kuwasafe/config';
import {
  applyBaseline,
  applySuppressions,
  collectProjectFacts,
  compareFindings,
  createSourceIndex,
  dedupeFindings,
  readBaseline,
  runScanners,
  type ScanOptions,
  type ScanResult,
  type Scanner,
  type ScannerId,
} from '@kuwasafe/security-core';
import { createSastScanner } from '@kuwasafe/security-sast';
import { createSecretsScanner } from '@kuwasafe/security-secrets';
import { createDependenciesScanner } from '@kuwasafe/security-dependencies';
import { createConfigScanner } from '@kuwasafe/security-config';
import { createApiScanner } from '@kuwasafe/security-api';
import { createAuthScanner } from '@kuwasafe/security-auth';
import { createDastScanner } from '@kuwasafe/security-dast';
import { createIntegrationsScanner } from '@kuwasafe/security-integrations';
import { applyRuleConfig, getRule } from '@kuwasafe/security-rules';

export type SecurityProfile =
  | 'all'
  | 'sast'
  | 'dependencies'
  | 'secrets'
  | 'configuration'
  | 'api'
  | 'auth'
  | 'dast'
  | 'integrations';

export interface RunSecurityScanOptions {
  rootDir: string;
  fs: ProjectFileSystem;
  exec: CommandExecutor;
  config: SecurityConfig;
  env: NodeJS.ProcessEnv;
  logger?: Logger;
  signal?: AbortSignal;
  profile?: SecurityProfile;
  options?: ScanOptions;
  fetch?: typeof fetch;
  now?: () => Date;
  approvedRemoteHosts?: string[];
  /** When true, load and apply the baseline file. */
  useBaseline?: boolean;
  onEvent?: Parameters<typeof runScanners>[0]['onEvent'];
}

const PROFILE_SCANNERS: Record<SecurityProfile, ScannerId[]> = {
  all: ['sast', 'dependencies', 'secrets', 'configuration', 'api', 'auth', 'dast', 'integrations'],
  sast: ['sast'],
  dependencies: ['dependencies'],
  secrets: ['secrets'],
  configuration: ['configuration'],
  api: ['api'],
  auth: ['auth'],
  dast: ['dast'],
  integrations: ['integrations'],
};

function buildScanners(options: RunSecurityScanOptions): Scanner[] {
  const wanted = new Set(PROFILE_SCANNERS[options.profile ?? 'all']);
  const enabled = options.config.scanners;
  const scanners: Scanner[] = [];
  const include = (id: ScannerId, flag: boolean, factory: () => Scanner): void => {
    if (!wanted.has(id)) return;
    if (options.profile === 'all' && !flag && id !== 'integrations') return;
    if (id === 'dast' && options.profile === 'all' && !flag) return;
    scanners.push(factory());
  };
  include('sast', enabled.sast, createSastScanner);
  include('dependencies', enabled.dependencies, createDependenciesScanner);
  include('secrets', enabled.secrets, createSecretsScanner);
  include('configuration', enabled.configuration, createConfigScanner);
  include('api', enabled.api, createApiScanner);
  include('auth', enabled.auth, createAuthScanner);
  include('dast', enabled.dast || options.profile === 'dast', () =>
    createDastScanner({ approvedHosts: options.approvedRemoteHosts ?? [] }),
  );
  include('integrations', true, createIntegrationsScanner);
  return scanners;
}

export async function runSecurityScan(options: RunSecurityScanOptions): Promise<ScanResult> {
  const now = options.now ?? (() => new Date());
  const startedAt = now();
  const files = await createSourceIndex({
    rootDir: options.rootDir,
    fs: options.fs,
    include: options.config.include,
    exclusions: options.config.exclusions,
    maxFileSizeKb: options.config.maxFileSizeKb,
    maxFiles: options.config.maxFiles,
    ...(options.options?.files ? { only: options.options.files } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
  });
  const facts = await collectProjectFacts(options.fs, options.rootDir);
  const scanners = buildScanners(options);
  const { reports, findings: raw } = await runScanners({
    scanners,
    context: {
      rootDir: options.rootDir,
      fs: options.fs,
      exec: options.exec,
      config: options.config,
      files,
      facts,
      env: options.env,
      options: {
        ...(options.options ?? {}),
        ...(options.approvedRemoteHosts
          ? { approvedRemoteHosts: options.approvedRemoteHosts }
          : {}),
      },
      ...(options.logger ? { logger: options.logger } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.fetch ? { fetch: options.fetch } : {}),
      ...(options.now ? { now: options.now } : {}),
    },
    ...(options.onEvent ? { onEvent: options.onEvent } : {}),
  });

  const ruleOverrides = options.config.rules;
  const configured = applyRuleConfig(
    [...new Set(raw.map((finding) => finding.ruleId))]
      .map((id) => getRule(id))
      .filter((rule): rule is NonNullable<typeof rule> => rule !== undefined),
    ruleOverrides,
  );
  const enabledIds = new Set(configured.map((rule) => rule.id));
  const severityById = new Map(configured.map((rule) => [rule.id, rule.severity]));
  const filtered = raw
    .filter((finding) => enabledIds.has(finding.ruleId))
    .map((finding) => {
      const severity = severityById.get(finding.ruleId);
      return severity && severity !== finding.severity ? { ...finding, severity } : finding;
    });
  const deduped = dedupeFindings(filtered).sort(compareFindings);
  const suppression = await applySuppressions(deduped, {
    suppressions: options.config.suppressions,
    readFile: (file) => files.read(file),
    now: startedAt,
  });

  let baselined: typeof suppression.active = [];
  let active = suppression.active;
  if (options.useBaseline !== false) {
    const baselinePath = path.join(options.rootDir, options.config.baseline);
    const baseline = await readBaseline(options.fs, baselinePath);
    const split = applyBaseline(active, baseline);
    active = split.fresh;
    baselined = split.baselined;
  }

  const limitations = [
    'Static analysis does not execute the application and cannot prove exploitability.',
    'SAST follows static imports across the scanned project and workspace packages. It does not analyse node_modules or computed dynamic imports.',
    'Secret detection is pattern-based; rotate real credentials even when found in fixtures.',
    'API/auth checks use the TypeScript AST; uncertain authorization and CSRF cases stay manual-review.',
    'DAST stays non-destructive (GET/HEAD, observational canaries). Exploit payloads are not sent.',
    'Semgrep, Gitleaks and OWASP ZAP run only when already installed. They are not required dependencies.',
    ...(files.truncated()
      ? [`File list truncated at maxFiles=${options.config.maxFiles}; some paths were not scanned.`]
      : []),
  ];

  return {
    schemaVersion: 1,
    startedAt: startedAt.toISOString(),
    durationMs: now().getTime() - startedAt.getTime(),
    rootDir: options.rootDir,
    findings: active,
    suppressed: suppression.suppressed,
    baselined,
    suppressionProblems: suppression.problems,
    scanners: reports,
    skippedFiles: files.skipped(),
    frameworks: facts.frameworks,
    filesScanned: files.list().length,
    limitations,
    cancelled: Boolean(options.signal?.aborted),
    kuwasafeVersion: KUWASAFE_VERSION,
  };
}
