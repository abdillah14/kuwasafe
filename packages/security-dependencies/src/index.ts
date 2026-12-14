import path from 'node:path';
import { coerce, satisfies, valid } from 'semver';
import {
  createFinding,
  severityFromCvss,
  type Finding,
  type IntelligenceStatus,
  type RuleMeta,
  type Scanner,
  type ScannerOutput,
  type ScanContext,
} from '@kuwasafe/security-core';
import {
  markDirect,
  parsePackageLock,
  parsePnpmLock,
  parseYarnLock,
  type LockedPackage,
} from './lockfiles.js';

export const dependencyRules: RuleMeta[] = [
  {
    id: 'deps.known-vuln',
    title: 'Known vulnerable dependency',
    version: '1.1.0',
    scanner: 'dependencies',
    category: 'dependency',
    severity: 'high',
    confidence: 'high',
    kind: 'confirmed',
    cwe: ['CWE-1395'],
    owasp: ['A06:2021'],
    owaspApi: [],
    description: 'An installed package version is listed in a vulnerability database.',
    impact: 'Known exploits against this version may apply to the application.',
    remediation: 'Upgrade to a fixed version listed in the advisory.',
    references: ['https://osv.dev/'],
    fix: 'suggested',
    limitations: ['Requires a resolved version from a lockfile and a successful advisory lookup.'],
  },
  {
    id: 'deps.unresolved-lockfile',
    title: 'Dependency versions are not locked',
    version: '1.1.0',
    scanner: 'dependencies',
    category: 'dependency',
    severity: 'info',
    confidence: 'high',
    kind: 'informational',
    cwe: [],
    owasp: ['A06:2021'],
    owaspApi: [],
    description: 'No usable lockfile was found, so installed versions cannot be confirmed.',
    impact: 'Vulnerability scanning cannot confirm whether vulnerable versions are installed.',
    remediation: 'Commit a package-lock.json, yarn.lock or pnpm-lock.yaml and re-run the scan.',
    references: [],
    fix: 'manual',
    limitations: [],
  },
  {
    id: 'deps.unpinned',
    title: 'Dependency range is unpinned or floating',
    version: '1.1.0',
    scanner: 'dependencies',
    category: 'supply-chain',
    severity: 'low',
    confidence: 'high',
    kind: 'informational',
    cwe: ['CWE-1104'],
    owasp: ['A06:2021'],
    owaspApi: [],
    description: 'A package.json dependency uses *, latest, or an empty range.',
    impact:
      'A later install may pull a different (and possibly vulnerable) version than you reviewed.',
    remediation: 'Pin versions or rely on a committed lockfile and review upgrades.',
    references: [],
    fix: 'manual',
    limitations: ['This is not a confirmed vulnerability; it is a supply-chain hygiene issue.'],
  },
  {
    id: 'deps.malicious',
    title: 'Package flagged as malicious',
    version: '1.2.0',
    scanner: 'dependencies',
    category: 'supply-chain',
    severity: 'critical',
    confidence: 'high',
    kind: 'confirmed',
    cwe: ['CWE-506'],
    owasp: ['A06:2021'],
    owaspApi: [],
    description: 'OSV returned a malware advisory (MAL-…) for this installed package version.',
    impact:
      'Malicious packages can steal credentials or execute attacker code at install or runtime.',
    remediation: 'Remove the package immediately, rotate secrets, and inspect install scripts.',
    references: ['https://osv.dev/'],
    fix: 'suggested',
    limitations: [
      'Only reported when OSV was queried and returned a MAL advisory. No other malware feed is claimed.',
    ],
  },
  {
    id: 'deps.deprecated',
    title: 'Deprecated npm package',
    version: '1.2.0',
    scanner: 'dependencies',
    category: 'supply-chain',
    severity: 'low',
    confidence: 'high',
    kind: 'informational',
    cwe: ['CWE-1104'],
    owasp: ['A06:2021'],
    owaspApi: [],
    description: 'The npm registry marks this package version as deprecated.',
    impact: 'Deprecated packages may stop receiving security fixes.',
    remediation: 'Replace the package with a maintained alternative.',
    references: [
      'https://docs.npmjs.com/deprecating-and-undeprecating-packages-or-package-versions',
    ],
    fix: 'manual',
    limitations: ['Deprecation is not itself a confirmed vulnerability.'],
  },
];

async function queryOsv(
  packages: LockedPackage[],
  options: { fetchImpl: typeof fetch; timeoutMs: number; signal?: AbortSignal },
): Promise<Array<{ pkg: LockedPackage; vulns: Array<Record<string, unknown>> }>> {
  const results: Array<{ pkg: LockedPackage; vulns: Array<Record<string, unknown>> }> = [];
  const batchSize = 100;
  for (let i = 0; i < packages.length; i += batchSize) {
    if (options.signal?.aborted) break;
    const slice = packages.slice(i, i + batchSize);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs);
    const onAbort = (): void => controller.abort();
    options.signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const response = await options.fetchImpl('https://api.osv.dev/v1/querybatch', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          queries: slice.map((pkg) => ({
            package: { name: pkg.name, ecosystem: 'npm' },
            version: pkg.version,
          })),
        }),
      });
      if (!response.ok) throw new Error(`OSV HTTP ${response.status}`);
      const body = (await response.json()) as {
        results?: Array<{ vulns?: Array<Record<string, unknown>> }>;
      };
      (body.results ?? []).forEach((entry, index) => {
        const pkg = slice[index];
        if (pkg && entry.vulns && entry.vulns.length > 0) results.push({ pkg, vulns: entry.vulns });
      });
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
    }
  }
  return results;
}

function cvssScore(raw: string): { score: number; version: string; vector: string } | undefined {
  const numeric = /(?:^|\/)(\d+\.\d+)(?:$)/.exec(raw) ?? /(\d+\.\d+)\s*$/.exec(raw);
  if (!numeric) return undefined;
  const score = Number(numeric[1]);
  if (!Number.isFinite(score)) return undefined;
  const version = raw.includes('CVSS:4') ? '4.0' : raw.includes('CVSS:3.0') ? '3.0' : '3.1';
  return { score, version, vector: raw };
}

function findingFromOsv(pkg: LockedPackage, vuln: Record<string, unknown>): Finding {
  const id = String(vuln.id ?? 'OSV');
  const summary = String(vuln.summary ?? vuln.details ?? id).slice(0, 300);
  const severityEntries = Array.isArray(vuln.severity)
    ? (vuln.severity as Array<Record<string, string>>)
    : [];
  const cvss = severityEntries.find((entry) => typeof entry.score === 'string');
  const parsed = cvss?.score ? cvssScore(cvss.score) : undefined;
  const affected = Array.isArray(vuln.affected)
    ? (vuln.affected as Array<Record<string, unknown>>)
    : [];
  const ranges = affected.flatMap((entry) =>
    Array.isArray(entry.ranges) ? entry.ranges : [],
  ) as Array<{
    events?: Array<{ fixed?: string }>;
  }>;
  const fixedIn = ranges
    .flatMap((range) => range.events ?? [])
    .map((event) => event.fixed)
    .filter((value): value is string => Boolean(value));
  const malware = /^MAL-/i.test(id) || /malware|malicious/i.test(summary);
  return createFinding({
    rule: malware
      ? dependencyRules.find((rule) => rule.id === 'deps.malicious')!
      : dependencyRules[0]!,
    engine: 'osv',
    externalId: id,
    title: `${pkg.name}@${pkg.version} is affected by ${id}`,
    description: summary,
    key: `${pkg.name}|${pkg.version}|${id}`,
    package: {
      name: pkg.name,
      version: pkg.version,
      ecosystem: 'npm',
      direct: pkg.direct,
      ...(fixedIn.length > 0 ? { fixedIn } : {}),
    },
    ...(parsed
      ? {
          cvss: { score: parsed.score, version: parsed.version, vector: parsed.vector },
          severity: severityFromCvss(parsed.score),
        }
      : {}),
    references: [`https://osv.dev/vulnerability/${id}`],
    evidence: {
      details: { package: pkg.name, version: pkg.version, advisory: id, direct: pkg.direct },
    },
    fixSummary: fixedIn[0] ? `Upgrade ${pkg.name} to ${fixedIn[0]} or later.` : undefined,
  });
}

async function loadLockedPackages(
  context: ScanContext,
  includeDev: boolean,
): Promise<{ packages: LockedPackage[]; source: string; notes: string[] }> {
  const notes: string[] = [];
  const npmLock = await context.fs.readFileIfExists(
    path.join(context.rootDir, 'package-lock.json'),
  );
  if (npmLock) {
    try {
      return {
        packages: markDirect(parsePackageLock(npmLock, includeDev), context.facts.dependencies),
        source: 'package-lock.json',
        notes,
      };
    } catch {
      notes.push('package-lock.json could not be parsed.');
    }
  }
  const yarn = await context.fs.readFileIfExists(path.join(context.rootDir, 'yarn.lock'));
  if (yarn) {
    return {
      packages: markDirect(parseYarnLock(yarn), context.facts.dependencies),
      source: 'yarn.lock',
      notes,
    };
  }
  const pnpm = await context.fs.readFileIfExists(path.join(context.rootDir, 'pnpm-lock.yaml'));
  if (pnpm) {
    return {
      packages: markDirect(parsePnpmLock(pnpm), context.facts.dependencies),
      source: 'pnpm-lock.yaml',
      notes,
    };
  }
  return { packages: [], source: 'none', notes };
}

export function createDependenciesScanner(): Scanner {
  return {
    id: 'dependencies',
    title: 'Dependency vulnerability scanning',
    async run(context: ScanContext): Promise<ScannerOutput> {
      const findings: Finding[] = [];
      const notes: string[] = [];
      const intelligence: IntelligenceStatus[] = [];
      const includeDev = context.config.dependencies.includeDevDependencies;

      for (const [name, range] of context.facts.dependencies) {
        if (range === '*' || range === 'latest' || range.trim() === '') {
          findings.push(
            createFinding({
              rule: dependencyRules[2]!,
              key: `unpinned|${name}|${range}`,
              evidence: { details: { package: name, range } },
              title: `${name} is declared as "${range || '(empty)'}"`,
            }),
          );
        }
      }

      const loaded = await loadLockedPackages(context, includeDev);
      notes.push(...loaded.notes);
      if (loaded.packages.length === 0) {
        findings.push(
          createFinding({
            rule: dependencyRules[1]!,
            key: 'no-lockfile',
            evidence: { details: { reason: 'no parseable lockfile' } },
          }),
        );
        intelligence.push({ source: 'osv', queried: false, detail: 'no lockfile' });
        return {
          findings,
          notes: [...notes, 'No usable lockfile found; only informational findings were raised.'],
          intelligence,
        };
      }

      const packages = loaded.packages;
      notes.push(`Resolved ${packages.length} package version(s) from ${loaded.source}.`);

      const online = context.options.online ?? context.config.dependencies.online;
      const sources = context.config.dependencies.sources;
      if (online && sources.includes('osv')) {
        try {
          const hits = await queryOsv(packages, {
            fetchImpl: context.fetch ?? fetch,
            timeoutMs: context.config.dependencies.timeoutMs,
            ...(context.signal ? { signal: context.signal } : {}),
          });
          for (const hit of hits)
            for (const vuln of hit.vulns) findings.push(findingFromOsv(hit.pkg, vuln));
          intelligence.push({
            source: 'osv',
            queried: true,
            detail: `queried ${packages.length} package version(s); ${hits.length} had advisories`,
          });
        } catch (error) {
          intelligence.push({
            source: 'osv',
            queried: false,
            detail: (error as Error).message,
          });
          notes.push(
            'OSV lookup failed; dependency findings from OSV are unavailable for this run.',
          );
        }
      } else {
        intelligence.push({
          source: 'osv',
          queried: false,
          detail: online ? 'osv not in sources' : 'offline mode',
        });
      }

      if (sources.includes('npm-audit') && online) {
        try {
          const args = ['audit', '--json'];
          if (!includeDev) args.push('--omit=dev');
          const result = await context.exec({
            command: 'npm',
            args,
            cwd: context.rootDir,
            stdio: 'pipe',
            timeoutMs: context.config.dependencies.timeoutMs,
            ...(context.signal ? { signal: context.signal } : {}),
          });
          const parsed = JSON.parse(result.stdout || '{}') as {
            vulnerabilities?: Record<
              string,
              {
                via?: Array<string | { source?: number | string; title?: string; url?: string }>;
                range?: string;
                fixAvailable?: unknown;
              }
            >;
          };
          for (const [name, info] of Object.entries(parsed.vulnerabilities ?? {})) {
            for (const via of info.via ?? []) {
              if (typeof via === 'string') continue;
              findings.push(
                createFinding({
                  rule: dependencyRules[0]!,
                  engine: 'npm-audit',
                  externalId: String(via.source ?? via.title ?? name),
                  title: `${name}: ${via.title ?? 'npm audit finding'}`,
                  description: via.title ?? 'Vulnerability reported by npm audit.',
                  key: `npm-audit|${name}|${via.source ?? via.title}`,
                  package: {
                    name,
                    version: info.range ?? 'unknown',
                    ecosystem: 'npm',
                    direct: context.facts.dependencies.has(name),
                  },
                  references: via.url ? [via.url] : [],
                  evidence: { details: { package: name } },
                }),
              );
            }
          }
          intelligence.push({
            source: 'npm-audit',
            queried: true,
            detail: `exit ${result.exitCode}`,
          });
        } catch (error) {
          intelligence.push({
            source: 'npm-audit',
            queried: false,
            detail: (error as Error).message,
          });
        }
      } else {
        intelligence.push({
          source: 'npm-audit',
          queried: false,
          detail: sources.includes('npm-audit') ? 'offline mode' : 'not enabled',
        });
      }

      if (online && sources.includes('npm-registry')) {
        const direct = packages.filter((pkg) => pkg.direct).slice(0, 80);
        let queried = 0;
        try {
          for (const pkg of direct) {
            if (context.signal?.aborted) break;
            const response = await (context.fetch ?? fetch)(
              `https://registry.npmjs.org/${encodeURIComponent(pkg.name)}/${encodeURIComponent(pkg.version)}`,
              { signal: context.signal },
            );
            queried += 1;
            if (!response.ok) continue;
            const body = (await response.json()) as { deprecated?: string };
            if (body.deprecated) {
              findings.push(
                createFinding({
                  rule: dependencyRules.find((rule) => rule.id === 'deps.deprecated')!,
                  engine: 'npm-registry',
                  title: `${pkg.name}@${pkg.version} is deprecated`,
                  description: String(body.deprecated).slice(0, 300),
                  key: `deprecated|${pkg.name}|${pkg.version}`,
                  package: {
                    name: pkg.name,
                    version: pkg.version,
                    ecosystem: 'npm',
                    direct: true,
                  },
                  evidence: { details: { package: pkg.name, version: pkg.version } },
                }),
              );
            }
          }
          intelligence.push({
            source: 'npm-registry',
            queried: true,
            detail: `checked ${queried} direct package version(s) for deprecation`,
          });
        } catch (error) {
          intelligence.push({
            source: 'npm-registry',
            queried: false,
            detail: (error as Error).message,
          });
        }
      } else {
        intelligence.push({
          source: 'npm-registry',
          queried: false,
          detail: sources.includes('npm-registry') ? 'offline mode' : 'not enabled',
        });
      }

      if (online && sources.includes('github-advisories')) {
        const direct = packages.filter((pkg) => pkg.direct).slice(0, 40);
        let queried = 0;
        let hits = 0;
        try {
          for (const pkg of direct) {
            if (context.signal?.aborted) break;
            const response = await (context.fetch ?? fetch)(
              `https://api.github.com/advisories?ecosystem=npm&affects=${encodeURIComponent(`${pkg.name}@${pkg.version}`)}`,
              {
                headers: { accept: 'application/vnd.github+json', 'user-agent': 'kuwasafe' },
                ...(context.signal ? { signal: context.signal } : {}),
              },
            );
            queried += 1;
            if (response.status === 403 || response.status === 429) {
              intelligence.push({
                source: 'github-advisories',
                queried: true,
                detail: `GitHub Advisory Database rate-limited after ${queried} lookup(s); remaining packages were not queried`,
              });
              break;
            }
            if (!response.ok) continue;
            const body = (await response.json()) as Array<Record<string, unknown>>;
            if (!Array.isArray(body)) continue;
            for (const advisory of body) {
              const id = String(advisory['ghsa_id'] ?? advisory['cve_id'] ?? 'GHSA');
              if (findings.some((finding) => finding.source.externalId === id)) continue;
              const vulns = Array.isArray(advisory['vulnerabilities'])
                ? (advisory['vulnerabilities'] as Array<Record<string, unknown>>)
                : [];
              const match = vulns.find((entry) => {
                const pack = entry['package'] as { name?: string; ecosystem?: string } | undefined;
                return pack?.name === pkg.name;
              });
              const range = String(match?.['vulnerable_version_range'] ?? '');
              const version = valid(pkg.version) ?? coerce(pkg.version)?.version;
              if (range && version) {
                const normalized = range.replace(/,/g, ' ');
                try {
                  if (!satisfies(version, normalized, { includePrerelease: true })) continue;
                } catch {
                  // Unreadable ranges are reported as potential rather than dropped.
                }
              }
              const patched = match?.['first_patched_version'];
              const patchedVersion =
                typeof patched === 'string'
                  ? patched
                  : patched && typeof patched === 'object' && 'identifier' in (patched as object)
                    ? String((patched as { identifier?: string }).identifier ?? '')
                    : '';
              hits += 1;
              findings.push(
                createFinding({
                  rule: dependencyRules[0]!,
                  engine: 'github-advisories',
                  externalId: id,
                  title: `${pkg.name}@${pkg.version} is affected by ${id}`,
                  description: String(advisory['summary'] ?? id).slice(0, 300),
                  key: `ghsa|${pkg.name}|${pkg.version}|${id}`,
                  package: {
                    name: pkg.name,
                    version: pkg.version,
                    ecosystem: 'npm',
                    direct: true,
                    ...(patchedVersion ? { fixedIn: [patchedVersion] } : {}),
                  },
                  references: [`https://github.com/advisories/${id}`],
                  evidence: { details: { package: pkg.name, version: pkg.version, advisory: id } },
                  ...(typeof advisory['severity'] === 'string'
                    ? {
                        severity:
                          advisory['severity'] === 'critical'
                            ? 'critical'
                            : advisory['severity'] === 'high'
                              ? 'high'
                              : advisory['severity'] === 'medium'
                                ? 'medium'
                                : 'low',
                      }
                    : {}),
                }),
              );
            }
          }
          if (!intelligence.some((item) => item.source === 'github-advisories')) {
            intelligence.push({
              source: 'github-advisories',
              queried: true,
              detail: `checked ${queried} direct package version(s); ${hits} advisory hit(s)`,
            });
          }
        } catch (error) {
          intelligence.push({
            source: 'github-advisories',
            queried: false,
            detail: (error as Error).message,
          });
        }
      } else {
        intelligence.push({
          source: 'github-advisories',
          queried: false,
          detail: sources.includes('github-advisories') ? 'offline mode' : 'not enabled',
        });
      }

      return {
        findings,
        notes,
        intelligence,
        stats: { packages: packages.length, findings: findings.length },
      };
    },
  };
}

export { parsePackageLock, parsePnpmLock, parseYarnLock } from './lockfiles.js';
