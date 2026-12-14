import type { RuleMeta } from '@kuwasafe/security-core';

const sast = (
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
  version: '1.1.0',
  scanner: 'sast',
  confidence: extras.confidence ?? 'medium',
  owaspApi: extras.owaspApi ?? [],
  references: extras.references ?? [],
  fix: extras.fix ?? 'manual',
  limitations: extras.limitations ?? [
    'Follows imports inside the scanned project, including workspace packages. Does not analyse node_modules, dynamic import() of computed paths, or runtime reflection.',
  ],
  ...extras,
});

export const sastRules: RuleMeta[] = [
  sast('sast.command-injection', 'Dynamic shell command execution', {
    category: 'process-execution',
    severity: 'critical',
    kind: 'potential',
    cwe: ['CWE-78'],
    owasp: ['A03:2021'],
    description: 'child_process is invoked with a non-literal command or shell:true.',
    impact: 'Attackers who control input can run arbitrary OS commands.',
    remediation:
      'Prefer execFile/spawn with argument arrays and never concatenate untrusted input into a shell string.',
  }),
  sast('sast.eval', 'Dynamic code execution', {
    category: 'injection',
    severity: 'high',
    kind: 'suspicious',
    cwe: ['CWE-95'],
    owasp: ['A03:2021'],
    description: 'eval, new Function, vm.runIn*, or a string timer callback executes code.',
    impact: 'Untrusted input reaching these sinks becomes remote code execution.',
    remediation: 'Remove eval/Function; parse data with JSON.parse or an allowlisted interpreter.',
  }),
  sast('sast.sql-concat', 'SQL built with string concatenation', {
    category: 'injection',
    severity: 'critical',
    kind: 'potential',
    cwe: ['CWE-89'],
    owasp: ['A03:2021'],
    description: 'A database query is built with template literals or + concatenation.',
    impact: 'Untrusted input can change the query structure (SQL injection).',
    remediation: 'Use parameterized queries or a query builder with bound parameters.',
    fix: 'suggested',
  }),
  sast('sast.nosql-injection', 'NoSQL query built from untrusted input', {
    category: 'injection',
    severity: 'high',
    kind: 'potential',
    cwe: ['CWE-943'],
    owasp: ['A03:2021'],
    description:
      'A Mongo-style find/update/delete is called with a filter taken from request data or built by concatenation.',
    impact:
      'Operators such as $gt/$ne in untrusted objects can bypass authentication or leak records.',
    remediation:
      'Validate types with a schema and never pass raw request objects as query filters.',
  }),
  sast('sast.ldap-injection', 'LDAP filter built from untrusted input', {
    category: 'injection',
    severity: 'high',
    kind: 'potential',
    cwe: ['CWE-90'],
    owasp: ['A03:2021'],
    description: 'An LDAP search filter is concatenated or interpolated with request data.',
    impact: 'Attackers can alter the filter and enumerate or bypass directory lookups.',
    remediation:
      'Escape LDAP special characters and bind parameters instead of concatenating filters.',
  }),
  sast('sast.template-injection', 'Server-side template compiled from untrusted input', {
    category: 'injection',
    severity: 'high',
    kind: 'potential',
    cwe: ['CWE-1336', 'CWE-94'],
    owasp: ['A03:2021'],
    description:
      'A template engine compiles or renders a template string that comes from request data.',
    impact: 'Server-side template injection can lead to remote code execution.',
    remediation:
      'Never compile user-controlled template source; pass data as template locals only.',
  }),
  sast('sast.xss-dangerouslySetInnerHTML', 'React dangerouslySetInnerHTML', {
    category: 'xss',
    severity: 'high',
    kind: 'potential',
    cwe: ['CWE-79'],
    owasp: ['A03:2021'],
    frameworks: ['react', 'next'],
    description: 'A React element sets dangerouslySetInnerHTML.',
    impact: 'Untrusted HTML becomes script execution in the browser.',
    remediation:
      'Avoid dangerouslySetInnerHTML or sanitize with a vetted library and a strict policy.',
  }),
  sast('sast.xss-vue-v-html', 'Vue v-html rendering', {
    category: 'xss',
    severity: 'high',
    kind: 'potential',
    cwe: ['CWE-79'],
    owasp: ['A03:2021'],
    frameworks: ['vue'],
    description: 'A Vue template uses v-html.',
    impact: 'Untrusted HTML becomes script execution in the browser.',
    remediation: 'Prefer text interpolation or sanitize HTML before binding to v-html.',
  }),
  sast('sast.xss-innerhtml', 'DOM innerHTML or document.write', {
    category: 'xss',
    severity: 'high',
    kind: 'potential',
    cwe: ['CWE-79'],
    owasp: ['A03:2021'],
    description:
      'innerHTML, outerHTML or document.write is assigned a non-literal or tainted value.',
    impact: 'Untrusted markup can execute in the page.',
    remediation: 'Use textContent or a sanitizer; never assign untrusted strings to innerHTML.',
  }),
  sast('sast.path-traversal', 'Filesystem path from request input', {
    category: 'path-traversal',
    severity: 'high',
    kind: 'potential',
    cwe: ['CWE-22'],
    owasp: ['A01:2021'],
    description: 'A filesystem call uses a path derived from request input.',
    impact: 'Attackers can read or write files outside the intended directory.',
    remediation:
      'Resolve paths under a fixed root and reject values containing .. or absolute paths.',
  }),
  sast('sast.ssrf', 'Server-side request with user-controlled URL', {
    category: 'ssrf',
    severity: 'high',
    kind: 'potential',
    cwe: ['CWE-918'],
    owasp: ['A10:2021'],
    owaspApi: ['API7:2023'],
    description: 'fetch/axios/http is called with a URL that comes from request input.',
    impact: 'The server can be made to call internal services or cloud metadata endpoints.',
    remediation: 'Allowlist hosts and schemes; never fetch arbitrary user-supplied URLs.',
  }),
  sast('sast.prototype-pollution', 'Object merge of untrusted data', {
    category: 'prototype-pollution',
    severity: 'high',
    kind: 'potential',
    cwe: ['CWE-1321'],
    owasp: ['A03:2021', 'A08:2021'],
    description: 'Object.assign or a deep merge combines untrusted input into an object.',
    impact: 'Attackers may override Object.prototype and bypass security checks.',
    remediation:
      'Avoid merging untrusted objects; use Object.create(null) maps or schema validation.',
  }),
  sast('sast.unsafe-deserialization', 'Unsafe deserialization of untrusted data', {
    category: 'deserialization',
    severity: 'high',
    kind: 'potential',
    cwe: ['CWE-502'],
    owasp: ['A08:2021'],
    description:
      'node-serialize, yaml.load (unsafe), or Function-based revive is used on untrusted data.',
    impact: 'Crafted payloads can execute code during deserialization.',
    remediation:
      'Use JSON.parse or a schema-validated parser; never deserialize untrusted executable formats.',
  }),
  sast('sast.file-upload', 'File upload without size or type limits', {
    category: 'file-upload',
    severity: 'medium',
    kind: 'suspicious',
    cwe: ['CWE-434'],
    owasp: ['A04:2021'],
    description:
      'multer or a similar upload middleware is created without limits or a file filter.',
    impact: 'Unbounded uploads can exhaust disk or store executable content.',
    remediation:
      'Set file size limits, allowlist MIME types, and store files outside the web root.',
  }),
  sast('sast.weak-crypto', 'Weak cryptography or insecure randomness', {
    category: 'cryptography',
    severity: 'medium',
    kind: 'suspicious',
    cwe: ['CWE-328', 'CWE-330'],
    owasp: ['A02:2021'],
    description: 'md5/sha1 hashing or Math.random is used in a security-sensitive way.',
    impact: 'Guessable tokens or broken integrity checks weaken authentication and storage.',
    remediation: 'Use sha256+ for integrity and crypto.randomBytes / randomUUID for secrets.',
    fix: 'auto',
  }),
  sast('sast.password-compare', 'Password compared or stored without a password hash', {
    category: 'cryptography',
    severity: 'high',
    kind: 'suspicious',
    cwe: ['CWE-256', 'CWE-916'],
    owasp: ['A02:2021'],
    owaspApi: ['API2:2023'],
    description:
      'A password is compared with === or hashed with a fast digest instead of bcrypt, scrypt or argon2.',
    impact: 'Stolen databases or timing differences weaken account security.',
    remediation: 'Hash passwords with bcrypt/scrypt/argon2 and compare with the library helper.',
  }),
  sast('sast.sensitive-log', 'Sensitive value written to logs', {
    category: 'logging',
    severity: 'medium',
    kind: 'suspicious',
    cwe: ['CWE-532'],
    owasp: ['A09:2021'],
    description: 'A password, token, secret or authorization header appears in a log call.',
    impact: 'Credentials leak into log stores, CI output and support tickets.',
    remediation: 'Log identifiers only; redact secrets before any logger call.',
  }),
  sast('sast.redos', 'Regular expression with nested quantifiers', {
    category: 'redos',
    severity: 'medium',
    kind: 'suspicious',
    cwe: ['CWE-1333'],
    owasp: ['A05:2021'],
    description: 'A regular expression literal contains nested quantifiers that can cause ReDoS.',
    impact: 'Crafted input can stall the event loop.',
    remediation:
      'Rewrite the expression without nested quantifiers or use a safe regex engine with timeouts.',
    fix: 'suggested',
  }),
  sast('sast.open-redirect', 'Redirect to request-controlled URL', {
    category: 'redirect',
    severity: 'medium',
    kind: 'potential',
    cwe: ['CWE-601'],
    owasp: ['A01:2021'],
    description: 'res.redirect is called with a value derived from the request.',
    impact: 'Users can be sent to a malicious site after an otherwise trusted redirect.',
    remediation: 'Allowlist redirect targets or restrict to relative paths on your origin.',
  }),
  sast('sast.hardcoded-jwt-secret', 'Hard-coded JWT secret', {
    category: 'authentication',
    severity: 'high',
    kind: 'suspicious',
    cwe: ['CWE-798'],
    owasp: ['A07:2021'],
    description: 'jwt.sign or jwt.verify uses a string literal as the secret.',
    impact: 'Anyone with the source can forge tokens.',
    remediation: 'Load the signing secret from an environment variable or KMS.',
  }),
  sast('sast.unbounded-body', 'Request body parser without a size limit', {
    category: 'denial-of-service',
    severity: 'medium',
    kind: 'configuration',
    cwe: ['CWE-770'],
    owasp: ['A05:2021'],
    owaspApi: ['API4:2023'],
    description: 'express.json / urlencoded / bodyParser is used without a limit option.',
    impact: 'Large payloads can exhaust memory.',
    remediation: 'Set a conservative limit, for example express.json({ limit: "100kb" }).',
    fix: 'suggested',
  }),
  sast('sast.client-secret', 'Secret-looking value exposed to the client bundle', {
    category: 'client-side',
    severity: 'high',
    kind: 'potential',
    cwe: ['CWE-200', 'CWE-798'],
    owasp: ['A02:2021'],
    frameworks: ['next', 'react', 'vue'],
    description:
      'A NEXT_PUBLIC_, VITE_ or NUXT_PUBLIC_ environment variable name looks like a secret, or a client module reads a server secret.',
    impact:
      'Anything shipped to the browser is public. Client-exposed secrets must be treated as compromised.',
    remediation: 'Keep secrets in server-only modules and never prefix them with public env names.',
  }),
  sast('sast.unsafe-html-template', 'Untrusted value interpolated into HTML', {
    category: 'xss',
    severity: 'high',
    kind: 'potential',
    cwe: ['CWE-79'],
    owasp: ['A03:2021'],
    description:
      'res.send / res.write builds HTML with a template literal that includes request data.',
    impact: 'Reflected XSS if the response is served as HTML.',
    remediation: 'Use a template engine with auto-escaping or encode the value for HTML context.',
  }),
];

export function sastRule(id: string): RuleMeta {
  const found = sastRules.find((rule) => rule.id === id);
  if (!found) throw new Error(`Unknown SAST rule: ${id}`);
  return found;
}
