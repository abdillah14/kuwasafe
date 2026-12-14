import type { RuleMeta } from '@kuwasafe/security-core';

const base = (
  id: string,
  title: string,
  extras: Partial<RuleMeta> &
    Pick<RuleMeta, 'category' | 'cwe' | 'owasp' | 'description' | 'impact' | 'remediation'>,
): RuleMeta => ({
  id,
  title,
  version: '1.0.0',
  scanner: 'dast',
  severity: 'medium',
  confidence: 'high',
  kind: 'confirmed',
  owaspApi: [],
  references: [],
  fix: 'suggested',
  limitations: [
    'Based on the HTTP response that was fetched; CDN or reverse-proxy headers may differ.',
  ],
  ...extras,
});

export const headerRules: RuleMeta[] = [
  base('headers.csp-missing', 'Content-Security-Policy is missing', {
    category: 'headers',
    cwe: ['CWE-693'],
    owasp: ['A05:2021'],
    description: 'The response has no Content-Security-Policy header.',
    impact: 'Browsers cannot restrict script and resource loading, which makes XSS more damaging.',
    remediation: 'Send a Content-Security-Policy that allowlists only the origins your pages need.',
  }),
  base('headers.hsts-missing', 'Strict-Transport-Security is missing', {
    category: 'headers',
    severity: 'low',
    cwe: ['CWE-319'],
    owasp: ['A02:2021', 'A05:2021'],
    description: 'The response has no Strict-Transport-Security header.',
    impact: 'Browsers may be tricked into using plain HTTP on later visits.',
    remediation: 'Send Strict-Transport-Security with a long max-age on HTTPS responses.',
  }),
  base('headers.xcto-missing', 'X-Content-Type-Options is missing', {
    category: 'headers',
    severity: 'low',
    cwe: ['CWE-693'],
    owasp: ['A05:2021'],
    description: 'The response has no X-Content-Type-Options header.',
    impact: 'Browsers may MIME-sniff responses and treat non-script content as executable.',
    remediation: 'Send X-Content-Type-Options: nosniff.',
  }),
  base('headers.frame-protection-missing', 'Clickjacking protection is missing', {
    category: 'clickjacking',
    cwe: ['CWE-1021'],
    owasp: ['A05:2021'],
    description: 'The response has neither X-Frame-Options nor a CSP frame-ancestors directive.',
    impact: 'The page can be embedded in a foreign frame and used for clickjacking.',
    remediation: 'Send X-Frame-Options: DENY (or SAMEORIGIN), or CSP frame-ancestors.',
  }),
  base('headers.referrer-policy-missing', 'Referrer-Policy is missing', {
    category: 'headers',
    severity: 'info',
    kind: 'informational',
    cwe: ['CWE-200'],
    owasp: ['A05:2021'],
    description: 'The response has no Referrer-Policy header.',
    impact: 'Full URLs may leak to third parties through the Referer header.',
    remediation: 'Send Referrer-Policy: no-referrer or strict-origin-when-cross-origin.',
  }),
  base('headers.cors-wildcard', 'CORS allows any origin on a live response', {
    category: 'cors',
    cwe: ['CWE-942'],
    owasp: ['A05:2021'],
    description: 'The response sends Access-Control-Allow-Origin: *.',
    impact:
      'Any website can read this response in a browser if the request is not credentialed, and credentials with * are rejected by browsers but still indicate a weak policy.',
    remediation: 'Allowlist exact origins instead of *.',
  }),
  base('headers.cookie-insecure', 'Set-Cookie is missing security attributes', {
    category: 'cookies',
    cwe: ['CWE-614', 'CWE-1004'],
    owasp: ['A05:2021'],
    description: 'A Set-Cookie header is missing Secure, HttpOnly and/or an explicit SameSite.',
    impact:
      'Session cookies can be stolen over HTTP, read by scripts, or sent on cross-site requests.',
    remediation: 'Set Secure; HttpOnly; SameSite=Lax (or Strict) on session cookies.',
  }),
];

export function headerRule(id: string): RuleMeta {
  const found = headerRules.find((rule) => rule.id === id);
  if (!found) throw new Error(`Unknown header rule: ${id}`);
  return found;
}
