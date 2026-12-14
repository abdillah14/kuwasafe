import {
  createFinding,
  lineStarts,
  lineSnippet,
  maskSecret,
  positionAt,
  type Finding,
} from '@kuwasafe/security-core';
import { secretsRule } from './rules.js';

const PLACEHOLDER =
  /^(?:changeme|password|secret|token|xxx+|your[_-]?api[_-]?key|example|todo|fixme|dummy|null|undefined|true|false)$/i;

interface PatternRule {
  ruleId: string;
  pattern: RegExp;
}

const TOKEN_RULES: PatternRule[] = [
  { ruleId: 'secrets.aws-access-key', pattern: /\b((?:AKIA|ASIA)[0-9A-Z]{16})\b/g },
  {
    ruleId: 'secrets.github-token',
    pattern: /\b(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{50,})\b/g,
  },
  { ruleId: 'secrets.npm-token', pattern: /\b(npm_[A-Za-z0-9]{30,})\b/g },
  { ruleId: 'secrets.slack-token', pattern: /\b(xox[abprs]-[A-Za-z0-9-]{10,})\b/g },
  { ruleId: 'secrets.stripe-key', pattern: /\b([sr]k_(?:live|test)_[A-Za-z0-9]{16,})\b/g },
  { ruleId: 'secrets.google-api-key', pattern: /\b(AIza[0-9A-Za-z_-]{35})\b/g },
  { ruleId: 'secrets.openai-key', pattern: /\b(sk-[A-Za-z0-9_-]{32,})\b/g },
  {
    ruleId: 'secrets.jwt',
    pattern: /\b(eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})\b/g,
  },
];

const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g;

const ASSIGNMENT =
  /\b(?:const|let|var)?\s*([\w-]*(?:password|passwd|pwd|secret|token|api[_-]?key|apikey|auth|credential|private[_-]?key)[\w-]*)\s*=\s*['"`]([^'"`]{8,})['"`]/gi;

function isPlaceholder(value: string): boolean {
  if (PLACEHOLDER.test(value.trim())) return true;
  if (/^process\.env\./.test(value) || /^\$\{/.test(value)) return true;
  // All-caps names with underscores look like env var references, not credentials.
  if (/^[A-Z][A-Z0-9]*(_[A-Z0-9]+)+$/.test(value) && value.length < 40) return true;
  return false;
}

/** Detects secrets in a single text blob. Matched values are never stored — only a length hint. */
export function detectSecretsInText(text: string, file: string): Finding[] {
  const findings: Finding[] = [];
  const starts = lineStarts(text);

  const add = (ruleId: string, offset: number, value: string, keyExtra = ''): void => {
    if (isPlaceholder(value)) return;
    const { line, column } = positionAt(starts, offset);
    findings.push(
      createFinding({
        rule: secretsRule(ruleId),
        location: { file, line, column },
        evidence: {
          snippet: lineSnippet(text, line),
          details: { hint: maskSecret(value) },
        },
        key: `${file}|${ruleId}|${line}|${keyExtra}|${value.length}`,
      }),
    );
  };

  for (const { ruleId, pattern } of TOKEN_RULES) {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text))) {
      add(ruleId, match.index, match[1] ?? match[0]!);
    }
  }

  PRIVATE_KEY.lastIndex = 0;
  let pem: RegExpExecArray | null;
  while ((pem = PRIVATE_KEY.exec(text))) {
    add('secrets.private-key', pem.index, pem[0]!.slice(0, 40), 'pem');
  }

  const DB_URL =
    /\b((?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^\s:/@'"`]+:[^\s@'"`]+@[^\s'"`]+)/gi;
  DB_URL.lastIndex = 0;
  let db: RegExpExecArray | null;
  while ((db = DB_URL.exec(text))) {
    const value = db[1] ?? db[0]!;
    if (
      /example|localhost|127\.0\.0\.1|user:pass@/i.test(value) &&
      /example\.com|changeme/i.test(value)
    ) {
      continue;
    }
    if (/:(?:password|pass|secret|changeme)@/i.test(value)) continue;
    add('secrets.database-url', db.index, value, 'db');
  }

  ASSIGNMENT.lastIndex = 0;
  let assign: RegExpExecArray | null;
  while ((assign = ASSIGNMENT.exec(text))) {
    const value = assign[2] ?? '';
    if (isPlaceholder(value)) continue;
    // Prefer specific token rules when the value already matched one.
    if (
      TOKEN_RULES.some(({ pattern }) => {
        pattern.lastIndex = 0;
        return pattern.test(value);
      })
    )
      continue;
    add('secrets.generic-assignment', assign.index, value, assign[1] ?? 'key');
  }

  return findings;
}
