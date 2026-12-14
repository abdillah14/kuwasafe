import type { RuleMeta } from '@kuwasafe/security-core';

const rule = (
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
  version: '1.0.0',
  scanner: 'dast',
  confidence: 'medium',
  owaspApi: extras.owaspApi ?? [],
  references: [],
  fix: 'manual',
  limitations: [
    'Safe-mode DAST: non-destructive GET/HEAD only, limited requests, no exploit payloads that mutate data.',
  ],
  ...extras,
});

export const dastRules: RuleMeta[] = [
  rule('dast.auth-missing', 'Endpoint accepted an unauthenticated request', {
    category: 'authentication',
    severity: 'high',
    kind: 'confirmed',
    cwe: ['CWE-306'],
    owasp: ['A07:2021'],
    owaspApi: ['API2:2023'],
    description:
      'An endpoint marked as requiring authentication returned success without credentials.',
    impact: 'Anyone who can reach the URL can use a protected capability.',
    remediation: 'Reject unauthenticated requests with 401/403 before running business logic.',
  }),
  rule('dast.idor', "Endpoint returned another account's object", {
    category: 'authorization',
    severity: 'high',
    kind: 'confirmed',
    cwe: ['CWE-639'],
    owasp: ['A01:2021'],
    owaspApi: ['API1:2023'],
    description: 'A test account could read an object id that belongs to another account.',
    impact: "Broken object-level authorization lets users access other people's data.",
    remediation:
      "Authorize every object access against the authenticated principal's ownership or role.",
  }),
  rule('dast.reflected-input', 'User input was reflected in the response body', {
    category: 'xss',
    severity: 'medium',
    kind: 'potential',
    cwe: ['CWE-79'],
    owasp: ['A03:2021'],
    description:
      'A safe marker sent in a query string appeared unchanged in the HTML/text response.',
    impact: 'If the application reflects unsanitized input, reflected XSS may be possible.',
    remediation: 'Encode output for the response context; do not echo raw query values into HTML.',
    confidence: 'low',
  }),
  rule('dast.server-error', 'Probe triggered a 5xx response', {
    category: 'error-handling',
    severity: 'low',
    kind: 'suspicious',
    cwe: ['CWE-755'],
    owasp: ['A05:2021'],
    description: 'A non-destructive probe caused the server to return a 5xx status.',
    impact: 'Unhandled errors can disclose internals and reduce availability.',
    remediation: 'Validate input and return controlled 4xx responses instead of crashing.',
  }),
  rule('dast.cors-reflect', 'CORS reflects an untrusted Origin', {
    category: 'cors',
    severity: 'high',
    kind: 'confirmed',
    cwe: ['CWE-942'],
    owasp: ['A05:2021'],
    description:
      'A GET with Origin https://kuwasafe-canary.invalid received Access-Control-Allow-Origin for that origin or * with credentials.',
    impact: 'A malicious site can read authenticated responses from a victim browser.',
    remediation: 'Allowlist exact origins and never reflect arbitrary Origin values.',
  }),
  rule('dast.open-redirect', 'Redirect Location follows a canary URL', {
    category: 'redirect',
    severity: 'medium',
    kind: 'confirmed',
    cwe: ['CWE-601'],
    owasp: ['A01:2021'],
    description:
      'A GET with next/redirect/url set to https://kuwasafe-canary.invalid/ caused Location to point at that host.',
    impact: 'Users can be sent to an attacker-controlled site after a trusted redirect.',
    remediation: 'Allowlist redirect targets or restrict redirects to same-origin relative paths.',
  }),
  rule('dast.cache-sensitive', 'Sensitive path is cacheable', {
    category: 'headers',
    severity: 'medium',
    kind: 'configuration',
    cwe: ['CWE-525'],
    owasp: ['A04:2021'],
    description:
      'An API, account or admin path omitted Cache-Control: no-store, or advertised public caching.',
    impact: 'Shared caches or browsers may store authenticated responses.',
    remediation: 'Send Cache-Control: no-store on authenticated and sensitive responses.',
  }),
];

export function dastRule(id: string): RuleMeta {
  const found = dastRules.find((entry) => entry.id === id);
  if (!found) throw new Error(`Unknown DAST rule: ${id}`);
  return found;
}
