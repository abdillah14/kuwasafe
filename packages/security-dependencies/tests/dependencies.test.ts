import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createMemoryFs } from '@kuwasafe/core';
import { parseConfig } from '@kuwasafe/config';
import { collectProjectFacts, createSourceIndex } from '@kuwasafe/security-core';
import {
  createDependenciesScanner,
  dependencyRules,
  parsePnpmLock,
  parseYarnLock,
} from '../src/index.js';

const root = path.resolve('/project');

function lockfile(): string {
  return JSON.stringify({
    name: 'app',
    lockfileVersion: 3,
    packages: {
      '': { name: 'app', version: '1.0.0' },
      'node_modules/left-pad': { version: '1.3.0' },
      'node_modules/safe-pkg': { version: '2.0.0' },
    },
  });
}

async function run(options: {
  files?: Record<string, string>;
  online?: boolean;
  fetchImpl?: typeof fetch;
  sources?: Array<'osv' | 'npm-audit'>;
}) {
  const fs = createMemoryFs(
    {
      'package.json': JSON.stringify({ name: 'app', dependencies: { 'left-pad': '1.3.0' } }),
      ...(options.files ?? { 'package-lock.json': lockfile() }),
    },
    root,
  );
  const config = parseConfig({
    security: {
      dependencies: {
        online: options.online ?? true,
        sources: options.sources ?? ['osv'],
      },
    },
  }).security;
  const scanner = createDependenciesScanner();
  return scanner.run({
    rootDir: root,
    fs,
    exec: async () => ({
      exitCode: 0,
      stdout: '',
      stderr: '',
      durationMs: 0,
      cancelled: false,
      timedOut: false,
    }),
    config,
    files: await createSourceIndex({ rootDir: root, fs }),
    facts: await collectProjectFacts(fs, root),
    env: {},
    options: { online: options.online },
    ...(options.fetchImpl ? { fetch: options.fetchImpl } : {}),
  });
}

describe('createDependenciesScanner', () => {
  it('raises an informational finding when there is no lockfile', async () => {
    const result = await run({ files: {}, online: false });
    expect(result.findings.map((f) => f.ruleId)).toEqual(['deps.unresolved-lockfile']);
    expect(result.findings[0]?.kind).toBe('informational');
    expect(result.intelligence?.[0]).toMatchObject({ source: 'osv', queried: false });
  });

  it('does not call the network in offline mode', async () => {
    let called = false;
    const result = await run({
      online: false,
      fetchImpl: async () => {
        called = true;
        return new Response('{}');
      },
    });
    expect(called).toBe(false);
    expect(result.findings.filter((f) => f.ruleId === 'deps.known-vuln')).toEqual([]);
    expect(result.intelligence?.some((i) => i.source === 'osv' && i.queried === false)).toBe(true);
  });

  it('creates confirmed findings from OSV querybatch results', async () => {
    const result = await run({
      online: true,
      fetchImpl: async (input, init) => {
        expect(String(input)).toContain('api.osv.dev');
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          queries: Array<{ package: { name: string }; version: string }>;
        };
        expect(body.queries.some((q) => q.package.name === 'left-pad')).toBe(true);
        expect(JSON.stringify(body)).not.toContain('eval');
        return Response.json({
          results: body.queries.map((query) =>
            query.package.name === 'left-pad'
              ? {
                  vulns: [
                    {
                      id: 'GHSA-test-leftpad',
                      summary: 'Example advisory for tests',
                      severity: [
                        {
                          type: 'CVSS_V3',
                          score: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H/9.8',
                        },
                      ],
                      affected: [
                        { ranges: [{ events: [{ introduced: '0' }, { fixed: '1.3.1' }] }] },
                      ],
                    },
                  ],
                }
              : { vulns: [] },
          ),
        });
      },
    });
    const vuln = result.findings.find((f) => f.ruleId === 'deps.known-vuln');
    expect(vuln?.kind).toBe('confirmed');
    expect(vuln?.package).toMatchObject({ name: 'left-pad', version: '1.3.0', fixedIn: ['1.3.1'] });
    expect(vuln?.source.externalId).toBe('GHSA-test-leftpad');
    expect(result.intelligence?.some((i) => i.source === 'osv' && i.queried)).toBe(true);
  });

  it('exports dependency rules', () => {
    expect(dependencyRules.map((r) => r.id)).toEqual([
      'deps.known-vuln',
      'deps.unresolved-lockfile',
      'deps.unpinned',
      'deps.malicious',
      'deps.deprecated',
    ]);
  });

  it('maps OSV MAL advisories to the malicious-package rule', async () => {
    const result = await run({
      online: true,
      fetchImpl: async (_input, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          queries: Array<{ package: { name: string } }>;
        };
        return Response.json({
          results: body.queries.map((query) =>
            query.package.name === 'left-pad'
              ? { vulns: [{ id: 'MAL-2024-0001', summary: 'Malicious package' }] }
              : { vulns: [] },
          ),
        });
      },
    });
    expect(result.findings.some((finding) => finding.ruleId === 'deps.malicious')).toBe(true);
  });
});

describe('lockfile parsers', () => {
  it('parses yarn classic and Berry lockfiles', () => {
    const classic = parseYarnLock(`
left-pad@^1.0.0:
  version "1.3.0"
  resolved "https://registry.yarnpkg.com/left-pad/-/left-pad-1.3.0.tgz"
`);
    expect(classic).toEqual([{ name: 'left-pad', version: '1.3.0', direct: false }]);
    const berry = parseYarnLock(`
"@scope/pkg@npm:^2.0.0":
  version: 2.1.0
  resolution: "@scope/pkg@npm:2.1.0"
`);
    expect(berry.some((pkg) => pkg.name === '@scope/pkg' && pkg.version === '2.1.0')).toBe(true);
  });

  it('parses pnpm v5 and v9 lockfiles', () => {
    const v5 = parsePnpmLock(`
packages:
  /left-pad/1.3.0:
    resolution: {integrity: sha512-x}
`);
    expect(v5.some((pkg) => pkg.name === 'left-pad' && pkg.version === '1.3.0')).toBe(true);
    const v9 = parsePnpmLock(`
importers:
  .:
    dependencies:
      left-pad:
        specifier: ^1.3.0
        version: 1.3.0
packages:
  left-pad@1.3.0:
    resolution: {integrity: sha512-x}
`);
    expect(v9.some((pkg) => pkg.name === 'left-pad' && pkg.version === '1.3.0' && pkg.direct)).toBe(
      true,
    );
  });
});
