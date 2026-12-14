import { describe, expect, it } from 'vitest';
import { analyzeResponseHeaders, headerRules } from '../src/index.js';

describe('analyzeResponseHeaders', () => {
  it('flags missing security headers on a bare response', () => {
    const findings = analyzeResponseHeaders(
      { 'content-type': 'text/html' },
      {
        https: true,
        target: 'http://127.0.0.1/',
      },
    );
    const ids = findings.map((finding) => finding.ruleId).sort();
    expect(ids).toContain('headers.csp-missing');
    expect(ids).toContain('headers.hsts-missing');
    expect(ids).toContain('headers.xcto-missing');
    expect(ids).toContain('headers.frame-protection-missing');
    expect(ids).toContain('headers.referrer-policy-missing');
    expect(
      findings.every((finding) => finding.kind === 'confirmed' || finding.kind === 'informational'),
    ).toBe(true);
  });

  it('accepts a hardened response and still flags weak cookies', () => {
    const clean = analyzeResponseHeaders(
      {
        'content-security-policy': "default-src 'self'; frame-ancestors 'none'",
        'strict-transport-security': 'max-age=63072000; includeSubDomains',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
      },
      { https: true, target: 'https://127.0.0.1/' },
    );
    expect(clean.filter((finding) => finding.kind === 'confirmed')).toEqual([]);

    const cookies = analyzeResponseHeaders(
      {
        'content-security-policy': "default-src 'self'; frame-ancestors 'none'",
        'strict-transport-security': 'max-age=1',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
        'set-cookie': 'sid=abc; Path=/',
      },
      { https: true, target: 'https://127.0.0.1/' },
    );
    expect(cookies.some((finding) => finding.ruleId === 'headers.cookie-insecure')).toBe(true);
  });

  it('exports a complete rule catalog', () => {
    expect(headerRules.length).toBeGreaterThanOrEqual(6);
    expect(new Set(headerRules.map((rule) => rule.id)).size).toBe(headerRules.length);
  });
});
