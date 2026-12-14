import { createFinding, type Finding } from '@kuwasafe/security-core';
import { headerRule } from './rules.js';

function headerMap(headers: Record<string, string | string[] | undefined>): Map<string, string> {
  const map = new Map<string, string>();
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined) continue;
    map.set(name.toLowerCase(), Array.isArray(value) ? value.join(', ') : value);
  }
  return map;
}

function cookiesOf(headers: Map<string, string>): string[] {
  const values: string[] = [];
  for (const [name, value] of headers) {
    if (name === 'set-cookie') values.push(value);
  }
  // Node fetch may collapse Set-Cookie; also accept getSetCookie-style arrays already joined.
  return values.flatMap((value) => value.split(/,(?=[^;]+?=)/)).map((part) => part.trim());
}

/**
 * Analyses a real HTTP response's headers. Findings are `confirmed` because they describe what was
 * actually observed, not what the source code might send.
 */
export function analyzeResponseHeaders(
  headers: Record<string, string | string[] | undefined>,
  options: { https?: boolean; target?: string } = {},
): Finding[] {
  const map = headerMap(headers);
  const findings: Finding[] = [];
  const target = options.target ?? '';

  const push = (ruleId: string, detail: string, key: string): void => {
    findings.push(
      createFinding({
        rule: headerRule(ruleId),
        key: `${target}|${key}`,
        evidence: { details: { target, detail } },
        limitations: [
          'Based on one HTTP response; a CDN or reverse proxy may add different headers for other paths.',
        ],
      }),
    );
  };

  if (!map.has('content-security-policy') && !map.has('content-security-policy-report-only')) {
    push('headers.csp-missing', 'Content-Security-Policy header absent', 'csp');
  }
  if (options.https !== false && !map.has('strict-transport-security')) {
    push('headers.hsts-missing', 'Strict-Transport-Security header absent', 'hsts');
  }
  if ((map.get('x-content-type-options') ?? '').toLowerCase() !== 'nosniff') {
    push('headers.xcto-missing', 'X-Content-Type-Options is not nosniff', 'xcto');
  }
  const csp = map.get('content-security-policy') ?? '';
  const hasFrameAncestors = /frame-ancestors/i.test(csp);
  if (!map.has('x-frame-options') && !hasFrameAncestors) {
    push('headers.frame-protection-missing', 'No X-Frame-Options or CSP frame-ancestors', 'frame');
  }
  if (!map.has('referrer-policy')) {
    push('headers.referrer-policy-missing', 'Referrer-Policy header absent', 'referrer');
  }
  if ((map.get('access-control-allow-origin') ?? '') === '*') {
    push('headers.cors-wildcard', 'Access-Control-Allow-Origin is *', 'cors');
  }

  for (const cookie of cookiesOf(map)) {
    if (!cookie) continue;
    const lower = cookie.toLowerCase();
    const missing: string[] = [];
    if (!/;\s*secure\b/i.test(cookie)) missing.push('Secure');
    if (!/;\s*httponly\b/i.test(cookie)) missing.push('HttpOnly');
    if (!/;\s*samesite\s*=/i.test(cookie)) missing.push('SameSite');
    if (missing.length === 0) continue;
    if (/samesite\s*=\s*none/i.test(lower) && !/;\s*secure\b/i.test(cookie)) {
      missing.push('Secure (required with SameSite=None)');
    }
    const name = cookie.split('=')[0] ?? 'cookie';
    findings.push(
      createFinding({
        rule: headerRule('headers.cookie-insecure'),
        key: `${target}|cookie|${name}|${missing.join(',')}`,
        evidence: {
          details: {
            target,
            cookie: name,
            missing: missing.join(', '),
          },
        },
      }),
    );
  }

  return findings;
}
