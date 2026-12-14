import type { RuleMeta } from '@kuwasafe/security-core';

const secretRule = (
  id: string,
  title: string,
  extras: Partial<RuleMeta> & Pick<RuleMeta, 'description' | 'impact' | 'remediation'>,
): RuleMeta => ({
  id,
  title,
  version: '1.0.0',
  scanner: 'secrets',
  category: 'secrets',
  severity: 'critical',
  confidence: 'high',
  kind: 'confirmed',
  cwe: ['CWE-798', 'CWE-200'],
  owasp: ['A07:2021'],
  owaspApi: ['API2:2023'],
  references: ['https://owasp.org/www-community/vulnerabilities/Use_of_hard-coded_password'],
  fix: 'manual',
  limitations: [
    'Pattern-based detection; rotate any real credential that matches even if it is a fixture.',
  ],
  ...extras,
});

export const secretsRules: RuleMeta[] = [
  secretRule('secrets.aws-access-key', 'AWS access key id in source', {
    description: 'An AKIA/ASIA access key id appears in a text file.',
    impact: 'Cloud credentials can be used to access the associated AWS account.',
    remediation:
      'Revoke the key, remove it from history, and load credentials from a secret manager or environment.',
  }),
  secretRule('secrets.github-token', 'GitHub token in source', {
    description: 'A GitHub personal access token or fine-grained token appears in a text file.',
    impact: 'Repository and API access can be stolen.',
    remediation: 'Revoke the token in GitHub settings and store a replacement in a secret manager.',
  }),
  secretRule('secrets.npm-token', 'npm access token in source', {
    description: 'An npm automation or publish token appears in a text file.',
    impact: 'Packages can be published or downloaded as your account.',
    remediation: 'Revoke the token at npmjs.com and use trusted publishing or CI secrets instead.',
  }),
  secretRule('secrets.slack-token', 'Slack token in source', {
    description: 'A Slack bot or user token appears in a text file.',
    impact: 'Workspace data and messages may be accessible to an attacker.',
    remediation: 'Revoke the token in Slack and inject it via environment variables.',
  }),
  secretRule('secrets.stripe-key', 'Stripe secret key in source', {
    description: 'A Stripe secret key appears in a text file.',
    impact: 'Payment APIs can be called with your merchant credentials.',
    remediation: 'Roll the key in the Stripe dashboard and keep live keys out of the repository.',
  }),
  secretRule('secrets.google-api-key', 'Google API key in source', {
    description: 'A Google API key (AIza…) appears in a text file.',
    impact: 'Billable Google APIs may be abused.',
    remediation: 'Restrict or rotate the key in Google Cloud Console.',
  }),
  secretRule('secrets.openai-key', 'OpenAI-style API key in source', {
    description: 'A sk- API key appears in a text file.',
    impact: 'Paid model APIs may be abused under your account.',
    remediation: 'Revoke the key with the provider and load it from an environment variable.',
  }),
  secretRule('secrets.private-key', 'Private key material in source', {
    description: 'A PEM private key block appears in a text file.',
    impact: 'Anyone with the key can impersonate the service or decrypt protected data.',
    remediation: 'Remove the key, rotate it, and store replacements outside the repository.',
  }),
  secretRule('secrets.jwt', 'JWT credential in source', {
    severity: 'high',
    description: 'A three-part JWT appears as a literal in a text file.',
    impact: 'Bearer tokens can grant API access until they expire.',
    remediation: 'Do not commit JWTs; obtain them at runtime from a secure store.',
  }),
  secretRule('secrets.generic-assignment', 'Hard-coded secret assignment', {
    severity: 'high',
    confidence: 'medium',
    kind: 'suspicious',
    description: 'A password, token or apiKey is assigned a literal string.',
    impact: 'Credentials embedded in source are often leaked through git history and builds.',
    remediation: 'Replace the literal with an environment variable or secret manager reference.',
  }),
  secretRule('secrets.database-url', 'Database connection string with credentials', {
    severity: 'critical',
    description: 'A database URL embeds a username and password.',
    impact: 'Anyone with the repository or build logs can connect to the database.',
    remediation:
      'Move the connection string to a secret manager or environment variable and rotate the password.',
  }),
];

export function secretsRule(id: string): RuleMeta {
  const found = secretsRules.find((rule) => rule.id === id);
  if (!found) throw new Error(`Unknown secrets rule: ${id}`);
  return found;
}
