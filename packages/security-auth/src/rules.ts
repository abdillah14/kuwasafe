import type { RuleMeta } from '@kuwasafe/security-core';

const auth = (
  id: string,
  title: string,
  extras: Partial<RuleMeta> &
    Pick<
      RuleMeta,
      'category' | 'severity' | 'kind' | 'cwe' | 'owasp' | 'description' | 'impact' | 'remediation'
    >,
): RuleMeta => ({
  id,
  title,
  version: '1.2.0',
  scanner: 'auth',
  confidence: extras.confidence ?? 'medium',
  owaspApi: extras.owaspApi ?? [],
  references: extras.references ?? [],
  fix: extras.fix ?? 'manual',
  limitations: extras.limitations ?? [
    'Presence of middleware is not treated as proof that authorization is correct.',
  ],
  ...extras,
});

export const authRules: RuleMeta[] = [
  auth('auth.token-in-localstorage', 'Auth token stored in localStorage', {
    category: 'authentication',
    severity: 'medium',
    kind: 'suspicious',
    cwe: ['CWE-922'],
    owasp: ['A07:2021'],
    owaspApi: ['API2:2023'],
    description: 'A JWT or access token is written to window.localStorage.',
    impact: 'Any XSS bug can steal the session token from localStorage.',
    remediation: 'Prefer httpOnly secure cookies for session tokens.',
    frameworks: ['react', 'vue', 'next'],
  }),
  auth('auth.session-secret-literal', 'Session secret hard-coded', {
    category: 'session',
    severity: 'high',
    confidence: 'high',
    kind: 'suspicious',
    cwe: ['CWE-798'],
    owasp: ['A07:2021'],
    description: 'express-session or a JWT/session helper uses a string literal secret.',
    impact: 'Attackers who read the source can forge sessions.',
    remediation: 'Load the secret from an environment variable.',
  }),
  auth(
    'auth.nest-unguarded-mutation',
    'NestJS mutating route without a guard in the same decorator block',
    {
      category: 'authorization',
      severity: 'medium',
      confidence: 'low',
      kind: 'manual-review',
      cwe: ['CWE-862'],
      owasp: ['A01:2021'],
      owaspApi: ['API5:2023'],
      description:
        'A NestJS @Post/@Put/@Patch/@Delete handler has no @UseGuards or @Roles on the method or class.',
      impact: 'Missing authorization on mutating routes is a common broken-access-control bug.',
      remediation:
        'Apply @UseGuards (and role checks) at class or method level and verify they actually deny anonymous callers.',
      frameworks: ['nest'],
    },
  ),
  auth(
    'auth.password-reset-token',
    'Password reset token generated with Math.random or a short literal',
    {
      category: 'authentication',
      severity: 'high',
      kind: 'suspicious',
      cwe: ['CWE-640', 'CWE-330'],
      owasp: ['A07:2021'],
      description: 'A reset or recovery token is derived from Math.random or a predictable value.',
      impact: 'Attackers can guess reset tokens and take over accounts.',
      remediation:
        'Generate reset tokens with crypto.randomBytes and store only a hash of the token.',
    },
  ),
  auth('auth.csrf-missing', 'Cookie session without a CSRF check', {
    category: 'csrf',
    severity: 'medium',
    confidence: 'low',
    kind: 'manual-review',
    cwe: ['CWE-352'],
    owasp: ['A01:2021'],
    description:
      'express-session or cookie-based auth is used, but no csrf/csurf/csrf-csrf middleware was found in scanned sources.',
    impact:
      'Browsers automatically send cookies, so a cross-site form can trigger state-changing requests.',
    remediation:
      'Use SameSite cookies plus a CSRF token (or equivalent) for cookie-authenticated mutations.',
    limitations: ['A reverse proxy or framework CSRF helper may exist outside scanned files.'],
  }),
  auth('auth.missing-helmet', 'Express app without helmet or equivalent security headers', {
    category: 'headers',
    severity: 'info',
    kind: 'informational',
    cwe: ['CWE-693'],
    owasp: ['A05:2021'],
    description:
      'An Express application is created, but helmet (or explicit security headers) was not found.',
    impact: 'Default responses often omit CSP, frame protection and nosniff.',
    remediation: 'Use helmet() with a CSP tailored to the app, or set the headers explicitly.',
    frameworks: ['express'],
    fix: 'suggested',
  }),
  auth('auth.jwt-verify-algorithms', 'JWT verified without an algorithms allowlist', {
    category: 'authentication',
    severity: 'high',
    kind: 'potential',
    cwe: ['CWE-347'],
    owasp: ['A02:2021'],
    description: 'jwt.verify is called without an algorithms option.',
    impact: 'Algorithm confusion can let an attacker forge tokens.',
    remediation: 'Pass `{ algorithms: ["HS256"] }` (or the algorithms you actually issue).',
  }),
  auth('auth.cookie-samesite', 'Session cookie without SameSite', {
    category: 'csrf',
    severity: 'medium',
    kind: 'configuration',
    cwe: ['CWE-1275'],
    owasp: ['A01:2021'],
    description: 'A session or cookie helper sets cookie options without a SameSite attribute.',
    impact: 'Cross-site requests may send the cookie, enabling CSRF.',
    remediation: "Set sameSite: 'lax' or 'strict' on session cookies.",
    fix: 'auto',
  }),
];

export function authRule(id: string): RuleMeta {
  const found = authRules.find((entry) => entry.id === id);
  if (!found) throw new Error(`Unknown auth rule: ${id}`);
  return found;
}
