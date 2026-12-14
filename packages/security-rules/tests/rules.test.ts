import { describe, expect, it } from 'vitest';
import { allRules, applyRuleConfig, getRule, listRules, validateRule } from '../src/index.js';

describe('security-rules catalog', () => {
  it('aggregates unique rules from every scanner package', () => {
    const rules = allRules();
    expect(rules.length).toBeGreaterThan(40);
    expect(new Set(rules.map((r) => r.id)).size).toBe(rules.length);
    expect(getRule('sast.eval')?.scanner).toBe('sast');
    expect(getRule('secrets.npm-token')?.scanner).toBe('secrets');
    expect(getRule('deps.known-vuln')?.scanner).toBe('dependencies');
    expect(getRule('config.cors-origin-star')?.scanner).toBe('configuration');
  });

  it('filters by scanner and validates metadata', () => {
    expect(listRules({ scanner: 'sast' }).every((r) => r.scanner === 'sast')).toBe(true);
    for (const rule of allRules()) expect(validateRule(rule)).toEqual([]);
    expect(validateRule({ ...getRule('sast.eval')!, title: '' })).toContain('title is required');
  });

  it('applies enable and severity overrides from config', () => {
    const base = [getRule('sast.eval')!, getRule('sast.weak-crypto')!];
    const filtered = applyRuleConfig(base, {
      'sast.eval': { enabled: false },
      'sast.weak-crypto': { severity: 'critical' },
    });
    expect(filtered.map((r) => r.id)).toEqual(['sast.weak-crypto']);
    expect(filtered[0]?.severity).toBe('critical');
  });
});
