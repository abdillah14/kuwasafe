# Security scanning

`kuwasafe security` adds a Security Intelligence Engine beside the existing test workflow:

**DETECT → ANALYZE → CLASSIFY → PRIORITIZE → EXPLAIN → RECOMMEND → FIX → VERIFY → REPORT**

It is bundled in `kuwasafe-js` (no second package). Scanning never executes your application code (except authorized DAST, which is off by default).

## Quick start

```bash
npx kuwasafe security scan
npx kuwasafe security scan --all              # force every non-DAST scanner
npx kuwasafe security scan --offline          # skip OSV / npm audit
npx kuwasafe security secrets
npx kuwasafe security sast
npx kuwasafe security dependencies
npx kuwasafe security rules --json
npx kuwasafe security doctor
```

Exit codes: `0` clean, `5` findings at or above `security.severity.failOn`, `6` a scanner failed (incomplete), `130` cancelled.

## What is scanned

| Scanner         | Default | What it does                                                                                                                                  |
| --------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `sast`          | on      | TypeScript/JavaScript AST, intra-file taint, and interprocedural taint across relative imports, barrel re-exports and workspace packages      |
| `secrets`       | on      | API keys, tokens, PEM keys; values are redacted in all output                                                                                 |
| `dependencies`  | on      | npm/yarn/pnpm lockfiles → OSV (including MAL malware advisories), npm registry deprecation, optional GitHub Advisory Database and `npm audit` |
| `configuration` | on      | CORS `*`, insecure cookies, TLS verify disabled, debug flags                                                                                  |
| `api` / `auth`  | on      | TypeScript AST for password leakage, mass assignment, IDOR, CSRF, admin routes, JWT algorithms, SameSite cookies and Nest guards              |
| `dast`          | **off** | Authorized GET/HEAD probes: headers, cookies, CORS Origin canary, open-redirect Location canary, cache headers, reflected markers             |
| `integrations`  | on      | Auto-detects Semgrep / Gitleaks / ZAP on PATH. Missing tools are reported honestly and never invented                                         |

Findings are labeled `confirmed`, `potential`, `suspicious`, `configuration`, `informational`, or `manual-review`. Reports never present the weaker kinds as confirmed exploits.

## Configuration

```ts
import { defineConfig } from 'kuwasafe-js';

export default defineConfig({
  security: {
    severity: { failOn: 'high' },
    scanners: { dast: false },
    dependencies: { online: true, sources: ['osv', 'npm-registry', 'github-advisories'] },
    suppressions: [
      {
        rule: 'sast.eval',
        path: 'src/legacy/**',
        reason: 'Legacy sandbox; scheduled removal in Q3',
        owner: '@security',
        expires: '2027-09-01',
      },
    ],
    dast: {
      enabled: false,
      targets: ['http://127.0.0.1:3000'],
      allowRemote: false,
      safeMode: true,
      maxRequests: 100,
    },
    reporting: { formats: ['terminal', 'json', 'html', 'sarif'], output: '.kuwasafe/security' },
  },
});
```

Inline suppressions (reason required):

```ts
eval(code); // kuwasafe-ignore sast.eval -- temporary demo harness only expires:2027-01-01
```

## DAST authorization

DAST is refused unless:

1. `security.dast.enabled` is true (or you run `kuwasafe security dast`), and
2. targets are listed, and
3. remote hosts also have `allowRemote: true` **and** `--approve-remote <host>`.

Only non-destructive GET/HEAD probes are sent. Do not point DAST at systems you do not own or are not authorized to test.

## Remediation

```bash
npx kuwasafe security fix --dry-run
npx kuwasafe security fix --yes --rule sast.weak-crypto
npx kuwasafe security verify
```

Auto-fix covers mechanical cases: `createHash('md5'|'sha1')` → sha256, cookie flags, SameSite, body limits, Math.random tokens, helmet when it is already a dependency, and concatenated SQL when the driver dialect is known (`pg` → `$1`, mysql/sqlite → `?`). Known-vulnerable or malicious packages are upgraded or removed by running the project's package manager (`npm` / `yarn` / `pnpm`), which refreshes the lockfile. kuwasafe never hand-edits lockfiles. Authentication and authorization logic is never rewritten automatically. A patch is not “verified” until the matching rule is re-run.

## Reports

Written under `.kuwasafe/security/` (configurable): `index.html`, `report.json`, `report.sarif`, `junit.xml`, `last-scan.json`. Secret values are redacted. HTML is self-contained with a strict CSP.

## Rule catalog

`kuwasafe security rules` lists every native rule with severity and scanner. Each rule has tests for a
vulnerable sample and, where practical, a secure sample. Rules never invent findings when a database or
optional tool was not queried.

Covered categories include injection (SQL, NoSQL, command, LDAP, template, eval), XSS, CSRF hygiene,
CORS, clickjacking headers, cookies, redirects, auth/session, SSRF, path traversal, uploads,
prototype pollution, deserialization, DoS/body limits, process execution, secrets, crypto, dependency
advisories, ReDoS and error disclosure.

## Framework notes

- **Express:** body parser limits, helmet absence (informational), CORS and cookies.
- **NestJS:** mutating handlers without a nearby `@UseGuards`/`@Roles` are `manual-review` because class-level guards may still apply.
- **React / Vue:** `dangerouslySetInnerHTML` and `v-html`.
- **Next.js:** `NEXT_PUBLIC_*` secret-like names and client modules that read server secrets.
- **Node:** child process, filesystem, crypto and deserialization patterns.

## Limitations (honest)

- SAST follows static relative imports, re-exports and workspace package names. It does not analyse `node_modules`, computed `import()`, or runtime reflection. Findings stay `potential` or `suspicious` unless a rule says otherwise.
- Secret detection is pattern-based; treat hits in fixtures as reminders to use clearly fake values.
- Dependency scanning needs a lockfile. yarn classic/Berry and pnpm v5–v9 lockfiles are parsed; unreadable blocks are skipped, never guessed. Online sources (OSV, npm registry, GitHub Advisory Database, optional `npm audit`) send package names and versions only.
- Malware findings come from OSV `MAL-…` advisories. There is no commercial threat-intel feed.
- API/auth checks use the TypeScript AST. Broken access control that depends on runtime data stays `manual-review`.
- Semgrep, Gitleaks and OWASP ZAP are optional binaries. `integrations.autoDetect` runs them when they are already on PATH. Missing tools never fail the scan.
- AI explanations (`security.ai` / `kuwasafe security explain`) are off by default, redact secrets, and are never treated as findings.
- DAST does not send exploit payloads. It inspects headers, cookies, CORS reflection of a canary Origin, Location headers for a canary redirect URL, cache headers, reflected markers, auth requirements and configured object access with approved test accounts.
- The HTML test dashboard includes the last security scan when `.kuwasafe/security/last-scan.json` exists. The dedicated security HTML report is still written under `.kuwasafe/security/`.
- Running `security fix` with `runTestsAfterFix` executes the project's `npm test` script. That is not a sandbox.

## Related

- [CLI](cli.md)
- [Configuration](configuration.md)
- [SECURITY.md](../SECURITY.md) for reporting issues in kuwasafe itself
