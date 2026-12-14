/**
 * Redaction of secrets in text that is printed, stored or sent anywhere. The secret detectors in
 * `@kuwasafe/security-secrets` never keep a full secret in a finding; this module is the last line of
 * defence for everything else (log lines, evidence snippets, HTTP traces, AI prompts).
 */

const REDACTED = '[REDACTED]';

/** Value shapes that are credentials wherever they appear. */
const TOKEN_PATTERNS: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bASIA[0-9A-Z]{16}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{50,}\b/g,
  /\bnpm_[A-Za-z0-9]{30,}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g,
  /\b[sr]k_(?:live|test)_[A-Za-z0-9]{16,}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\bglpat-[A-Za-z0-9_-]{20,}\b/g,
  /\bsk-[A-Za-z0-9_-]{32,}\b/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
  /\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{16,}/gi,
];

/** `scheme://user:password@host` */
const URL_CREDENTIALS = /\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@'"`]+):([^\s@'"`]+)@/gi;

/** `password = "value"`, `"apiKey": "value"`, `token: value` */
const KEYED_VALUE =
  /\b((?:[\w-]*(?:password|passwd|pwd|secret|token|api[_-]?key|apikey|auth|credential|private[_-]?key)[\w-]*))(["']?\s*[:=]\s*)(["'`]?)([^\s"'`,;)}\]]{4,})\3/gi;

/** Replaces every credential-looking value in `text` with `[REDACTED]`. Idempotent. */
export function redactSecrets(text: string): string {
  let result = text;
  for (const pattern of TOKEN_PATTERNS) result = result.replace(pattern, REDACTED);
  result = result.replace(URL_CREDENTIALS, `$1:${REDACTED}@`);
  result = result.replace(
    KEYED_VALUE,
    (match, key: string, separator: string, quote: string, value: string) => {
      // Leave references and obvious non-secrets alone: process.env.X, ${VAR}, function calls, booleans.
      if (value === REDACTED || /^(?:process\.|\$\{|true$|false$|null$|undefined$)/.test(value)) {
        return match;
      }
      return `${key}${separator}${quote}${REDACTED}${quote}`;
    },
  );
  return result;
}

/** Shows that a secret exists without revealing it: its length and a two character hint at most. */
export function maskSecret(value: string): string {
  if (value.length <= 8) return `${'*'.repeat(value.length)} (${value.length} chars)`;
  return `${value.slice(0, 2)}${'*'.repeat(6)} (${value.length} chars)`;
}

/** Redacts a secret known to be in `text`, in addition to the generic patterns. */
export function redactKnown(text: string, secrets: readonly string[]): string {
  let result = text;
  for (const secret of secrets) {
    if (secret.length >= 4) result = result.split(secret).join(REDACTED);
  }
  return redactSecrets(result);
}

/** Header names whose values must never be stored or printed. */
const SENSITIVE_HEADERS = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'x-auth-token',
  'x-csrf-token',
  'x-xsrf-token',
]);

export function redactHeaders(
  headers: Record<string, string | string[] | undefined>,
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined) continue;
    const joined = Array.isArray(value) ? value.join(', ') : value;
    result[name] = SENSITIVE_HEADERS.has(name.toLowerCase()) ? REDACTED : redactSecrets(joined);
  }
  return result;
}

export { REDACTED };
