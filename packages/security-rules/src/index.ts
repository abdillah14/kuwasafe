import type { SecurityConfig } from '@kuwasafe/config';
import type { RuleMeta, ScannerId, Severity } from '@kuwasafe/security-core';
import { sastRules } from '@kuwasafe/security-sast';
import { secretsRules } from '@kuwasafe/security-secrets';
import { dependencyRules } from '@kuwasafe/security-dependencies';
import { configRules } from '@kuwasafe/security-config';
import { headerRules } from '@kuwasafe/security-headers';
import { apiRules } from '@kuwasafe/security-api';
import { authRules } from '@kuwasafe/security-auth';
import { dastRules } from '@kuwasafe/security-dast';
import { integrationRules } from '@kuwasafe/security-integrations';

export function allRules(): RuleMeta[] {
  return [
    ...sastRules,
    ...secretsRules,
    ...dependencyRules,
    ...configRules,
    ...headerRules,
    ...apiRules,
    ...authRules,
    ...dastRules,
    ...integrationRules,
  ];
}

export function getRule(id: string): RuleMeta | undefined {
  return allRules().find((rule) => rule.id === id);
}

export function listRules(filter: { scanner?: ScannerId; category?: string } = {}): RuleMeta[] {
  return allRules().filter((rule) => {
    if (filter.scanner && rule.scanner !== filter.scanner) return false;
    if (filter.category && rule.category !== filter.category) return false;
    return true;
  });
}

export function validateRule(rule: RuleMeta): string[] {
  const problems: string[] = [];
  if (!rule.id) problems.push('id is required');
  if (!rule.title) problems.push('title is required');
  if (!rule.version) problems.push('version is required');
  if (!rule.description) problems.push('description is required');
  if (!rule.remediation) problems.push('remediation is required');
  return problems;
}

/** Applies per-rule enable/severity overrides from config. Disabled rules are dropped. */
export function applyRuleConfig(
  rules: readonly RuleMeta[],
  configRules: SecurityConfig['rules'],
): RuleMeta[] {
  return rules
    .map((rule) => {
      const override = configRules[rule.id];
      if (!override) return rule;
      if (override.enabled === false) return undefined;
      if (!override.severity) return rule;
      return { ...rule, severity: override.severity as Severity };
    })
    .filter((rule): rule is RuleMeta => rule !== undefined);
}
