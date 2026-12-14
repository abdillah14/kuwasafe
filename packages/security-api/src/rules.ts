import type { RuleMeta } from '@kuwasafe/security-core';

const api = (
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
  scanner: 'api',
  confidence: extras.confidence ?? 'medium',
  owaspApi: extras.owaspApi ?? [],
  references: extras.references ?? [],
  fix: extras.fix ?? 'manual',
  limitations: extras.limitations ?? [
    'API analysis uses the TypeScript AST. Uncertain authorization cases stay manual-review.',
  ],
  ...extras,
});

export const apiRules: RuleMeta[] = [
  api('api.password-in-response', 'Password field returned in a response payload', {
    category: 'data-exposure',
    severity: 'high',
    kind: 'potential',
    cwe: ['CWE-200'],
    owasp: ['A01:2021'],
    owaspApi: ['API3:2023'],
    description: 'A response appears to include a password or passwordHash property.',
    impact: 'Credential material or password hashes may be disclosed to clients.',
    remediation: 'Omit password fields from DTOs and serializers.',
  }),
  api('api.unvalidated-body', 'Request body used without an obvious validator', {
    category: 'injection',
    severity: 'low',
    confidence: 'low',
    kind: 'manual-review',
    cwe: ['CWE-20'],
    owasp: ['A03:2021'],
    owaspApi: ['API3:2023'],
    description:
      'req.body is used in a handler that does not call a schema parser or validation pipe.',
    impact: 'Missing input validation often enables injection and mass-assignment bugs.',
    remediation: 'Validate bodies with zod/joi/class-validator (Nest pipes) before use.',
  }),
  api('api.stack-in-error', 'Error handler may return a stack trace', {
    category: 'error-handling',
    severity: 'medium',
    kind: 'suspicious',
    cwe: ['CWE-209'],
    owasp: ['A05:2021'],
    owaspApi: ['API8:2023'],
    description: 'An error response includes err.stack or error.stack.',
    impact: 'Stack traces disclose internals that help an attacker map the application.',
    remediation: 'Return a generic error message to clients and log the stack server-side.',
  }),
  api('api.missing-rate-limit', 'No rate-limiting middleware detected', {
    category: 'denial-of-service',
    severity: 'info',
    kind: 'informational',
    cwe: ['CWE-770'],
    owasp: ['A04:2021'],
    owaspApi: ['API4:2023'],
    description:
      'The project exposes HTTP routes but no rate-limit library or middleware was found.',
    impact: 'Unauthenticated clients can consume unbounded request capacity.',
    remediation: 'Add express-rate-limit, Nest throttler, or an equivalent gateway limit.',
    limitations: ['Absence of a library is not proof that a reverse proxy does not rate-limit.'],
  }),
  api('api.idor-lookup', 'Object loaded by request id without an ownership check', {
    category: 'authorization',
    severity: 'medium',
    confidence: 'low',
    kind: 'manual-review',
    cwe: ['CWE-639'],
    owasp: ['A01:2021'],
    owaspApi: ['API1:2023'],
    description:
      'A findById/findUnique call uses req.params or a route param, and the handler has no obvious ownership comparison.',
    impact:
      "Broken object-level authorization lets a caller read or change another user's records.",
    remediation: 'Authorize the record against the authenticated principal before returning it.',
  }),
  api('api.mass-assignment', 'Request body assigned onto a persistence object', {
    category: 'injection',
    severity: 'medium',
    kind: 'potential',
    cwe: ['CWE-915'],
    owasp: ['A04:2021'],
    owaspApi: ['API3:2023'],
    description: 'req.body (or a spread of it) is passed to create/update/save.',
    impact: 'Clients may set fields such as role or isAdmin that the API never intended to accept.',
    remediation: 'Copy only an allowlisted set of fields after schema validation.',
  }),
  api('api.csrf-mutation', 'Cookie-authenticated mutation without a CSRF check', {
    category: 'csrf',
    severity: 'medium',
    confidence: 'medium',
    kind: 'manual-review',
    cwe: ['CWE-352'],
    owasp: ['A01:2021'],
    description:
      'A POST/PUT/PATCH/DELETE route lives in a cookie-session file that does not call CSRF middleware.',
    impact: 'Browsers send cookies automatically, so a cross-site form can trigger the mutation.',
    remediation: 'Add CSRF tokens (or equivalent) for cookie-authenticated state changes.',
    limitations: ['A reverse proxy or a global middleware in another file may still apply.'],
  }),
  api('api.admin-route', 'Admin route without an obvious role check', {
    category: 'authorization',
    severity: 'medium',
    confidence: 'low',
    kind: 'manual-review',
    cwe: ['CWE-285'],
    owasp: ['A01:2021'],
    owaspApi: ['API5:2023'],
    description:
      'A route path contains /admin (or similar) and the handler has no obvious role or admin check.',
    impact: 'Broken function-level authorization can expose privileged operations.',
    remediation:
      'Enforce an admin/role guard on every privileged route and verify it fails closed.',
  }),
];

export function apiRule(id: string): RuleMeta {
  const found = apiRules.find((entry) => entry.id === id);
  if (!found) throw new Error(`Unknown API rule: ${id}`);
  return found;
}
