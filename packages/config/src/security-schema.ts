import { z } from 'zod';

export const SECURITY_SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'] as const;
export type SecuritySeverityName = (typeof SECURITY_SEVERITIES)[number];

export const SECURITY_REPORT_FORMATS = ['terminal', 'json', 'html', 'sarif', 'junit'] as const;
export type SecurityReportFormat = (typeof SECURITY_REPORT_FORMATS)[number];

const relativePath = z
  .string()
  .min(1)
  .refine((value) => !value.includes('\0'), 'must not contain NUL characters');

const envName = z
  .string()
  .regex(/^[A-Z_][A-Z0-9_]*$/, 'must be an environment variable name such as KUWASAFE_DAST_TOKEN');

/**
 * A documented, reviewable decision to accept a finding. A reason is mandatory so that every suppression
 * explains itself, and `expires` lets a team revisit it. Suppressed findings still appear in reports.
 */
export const suppressionSchema = z
  .strictObject({
    rule: z.string().min(1).optional(),
    finding: z.string().min(1).optional(),
    path: z.string().min(1).optional(),
    reason: z
      .string()
      .trim()
      .min(10, 'explain why the finding is accepted (at least 10 characters)'),
    expires: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be a date such as 2027-03-31')
      .optional(),
    owner: z.string().min(1).optional(),
  })
  .refine((value) => value.rule || value.finding || value.path, {
    message: 'a suppression needs at least one of "rule", "finding" or "path"',
  });

const dastEndpointSchema = z.strictObject({
  path: z.string().regex(/^\//, 'must start with "/"'),
  method: z.enum(['GET', 'HEAD']).default('GET'),
  /** The endpoint must reject requests without credentials. */
  requiresAuth: z.boolean().default(false),
  /** The endpoint must reject requests from non-admin test accounts. */
  adminOnly: z.boolean().default(false),
});

const dastAccountSchema = z.strictObject({
  name: z.string().regex(/^[\w.-]+$/),
  /** Environment variable that holds this test account's token or session cookie value. */
  tokenEnv: envName,
  admin: z.boolean().default(false),
});

const dastIdorSchema = z.strictObject({
  /** Path with a `{id}` placeholder, for example `/api/orders/{id}`. */
  path: z.string().regex(/^\/.*\{id\}/, 'must start with "/" and contain {id}'),
  /** Account that owns `ownId` and is used to request `otherId` (an object it must not access). */
  account: z.string().min(1),
  ownId: z.string().min(1),
  otherId: z.string().min(1),
});

export const dastSchema = z.strictObject({
  enabled: z.boolean().default(false),
  /** Base URLs that may be tested, for example `http://localhost:3000`. Nothing else is ever contacted. */
  targets: z.array(z.url()).default([]),
  /**
   * Remote (non-loopback) targets are refused unless this is true AND the run is approved with
   * `--approve-remote <host>`. Only scan systems you own or are explicitly authorized to test.
   */
  allowRemote: z.boolean().default(false),
  safeMode: z.boolean().default(true),
  maxRequests: z.number().int().min(1).max(5000).default(100),
  concurrency: z.number().int().min(1).max(10).default(2),
  /** Per-request timeout in milliseconds. */
  timeout: z.number().int().min(100).max(120000).default(5000),
  maxResponseKb: z.number().int().min(1).max(10240).default(512),
  /** Paths requested for header, cookie and reflection checks. */
  paths: z.array(z.string().regex(/^\//)).default(['/']),
  auth: z
    .strictObject({
      type: z.enum(['bearer', 'cookie', 'header']).default('bearer'),
      headerName: z.string().min(1).optional(),
      cookieName: z.string().min(1).optional(),
      accounts: z.array(dastAccountSchema).default([]),
    })
    .prefault({}),
  endpoints: z.array(dastEndpointSchema).default([]),
  idor: z.array(dastIdorSchema).default([]),
});

export const securitySchema = z.strictObject({
  enabled: z.boolean().default(true),
  scanners: z
    .strictObject({
      sast: z.boolean().default(true),
      dependencies: z.boolean().default(true),
      secrets: z.boolean().default(true),
      configuration: z.boolean().default(true),
      api: z.boolean().default(true),
      auth: z.boolean().default(true),
      dast: z.boolean().default(false),
    })
    .prefault({}),
  severity: z
    .strictObject({
      /** The CI gate: findings at or above this severity make `kuwasafe security` exit with code 5. */
      failOn: z.enum(['critical', 'high', 'medium', 'low']).default('high'),
    })
    .prefault({}),
  /** Only scan these paths (globs, project-relative). Empty means the whole project. */
  include: z.array(z.string().min(1)).default([]),
  /** Paths (globs) that are not scanned. Excluded paths are listed in the report. */
  exclusions: z.array(z.string().min(1)).default([]),
  maxFileSizeKb: z.number().int().min(1).max(10240).default(1024),
  maxFiles: z.number().int().min(1).max(200000).default(20000),
  secrets: z
    .strictObject({
      /** Secret values are never printed or written to reports; this cannot be switched off. */
      redact: z.literal(true, { error: 'secret redaction cannot be disabled' }).default(true),
    })
    .prefault({}),
  dependencies: z
    .strictObject({
      includeDevDependencies: z.boolean().default(true),
      /**
       * Look up known vulnerabilities in the OSV database (api.osv.dev). Only package names and versions
       * are sent, never source code. When false, dependency findings are limited to what the lockfile says.
       */
      online: z.boolean().default(true),
      sources: z
        .array(z.enum(['osv', 'npm-audit', 'npm-registry', 'github-advisories']))
        .min(1)
        .default(['osv', 'npm-registry', 'github-advisories']),
      timeoutMs: z.number().int().min(1000).max(300000).default(30000),
    })
    .prefault({}),
  /** Per-rule overrides: switch a rule off or change its severity. */
  rules: z
    .record(
      z.string().min(1),
      z.strictObject({
        enabled: z.boolean().optional(),
        severity: z.enum(SECURITY_SEVERITIES).optional(),
      }),
    )
    .default({}),
  suppressions: z.array(suppressionSchema).default([]),
  baseline: relativePath.default('.kuwasafe/security/baseline.json'),
  dast: dastSchema.prefault({}),
  remediation: z
    .strictObject({
      /**
       * Allow `kuwasafe security fix --yes` to apply fixes without an interactive prompt (for example in CI).
       * Fixes are never applied without approval, and never during `scan`.
       */
      automaticChanges: z.boolean().default(false),
      requireApproval: z
        .literal(true, { error: 'security fixes always require approval' })
        .default(true),
      runTestsAfterFix: z.boolean().default(true),
      /** Restore the changed files when the project's tests fail after a fix. */
      rollbackOnTestFailure: z.boolean().default(true),
    })
    .prefault({}),
  reporting: z
    .strictObject({
      formats: z.array(z.enum(SECURITY_REPORT_FORMATS)).min(1).default(['terminal']),
      output: relativePath.default('.kuwasafe/security'),
      historyLimit: z.number().int().min(1).max(500).default(50),
    })
    .prefault({}),
  integrations: z
    .strictObject({
      /**
       * When true, run Semgrep or Gitleaks if they are already on PATH. Missing tools never fail the scan
       * and never invent findings. These tools are not npm dependencies of kuwasafe.
       */
      autoDetect: z.boolean().default(true),
      semgrep: z
        .strictObject({
          enabled: z.boolean().default(false),
          /** Rule sources passed to `semgrep --config`. A local path or a registry id such as `p/security-audit`. */
          configs: z.array(z.string().min(1)).default([]),
        })
        .prefault({}),
      gitleaks: z.strictObject({ enabled: z.boolean().default(false) }).prefault({}),
      zap: z
        .strictObject({
          reportFile: relativePath.optional(),
          /**
           * Run `zap-baseline.py` against authorized DAST targets when the binary is on PATH.
           * Baseline is passive. Active/exploit scans are never started.
           */
          runBaseline: z.boolean().default(false),
        })
        .prefault({}),
    })
    .prefault({}),
  ai: z
    .strictObject({
      enabled: z.boolean().default(false),
      model: z.string().min(1).optional(),
      baseUrl: z.url().default('https://api.openai.com/v1'),
      apiKeyEnv: envName.default('KUWASAFE_AI_API_KEY'),
      /** Send (redacted) code snippets to the provider. When false only finding metadata is sent. */
      includeSnippets: z.boolean().default(false),
      maxFindings: z.number().int().min(1).max(25).default(5),
      timeoutMs: z.number().int().min(1000).default(60000),
      maxOutputTokens: z.number().int().min(100).max(8000).default(1500),
    })
    .prefault({}),
});

export type SecurityConfig = z.output<typeof securitySchema>;
export type SecuritySuppressionConfig = z.output<typeof suppressionSchema>;
