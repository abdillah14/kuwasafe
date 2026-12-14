import type { SecurityConfig } from '@kuwasafe/config';
import {
  createFinding,
  type Finding,
  type Scanner,
  type ScannerOutput,
  type ScanContext,
} from '@kuwasafe/security-core';
import { analyzeResponseHeaders } from '@kuwasafe/security-headers';
import { fetchOnce } from './client.js';
import { dastRule, dastRules } from './rules.js';
import { assertAuthorizedTarget } from './scope.js';

export interface DastScannerOptions {
  /** Hostnames approved on the CLI with `--approve-remote`. */
  approvedHosts?: string[];
}

function authHeaders(
  config: SecurityConfig['dast'],
  accountName?: string,
  env: NodeJS.ProcessEnv = {},
): Record<string, string> {
  if (!accountName) return {};
  const account = config.auth.accounts.find((entry) => entry.name === accountName);
  if (!account) return {};
  const token = env[account.tokenEnv];
  if (!token) return {};
  if (config.auth.type === 'cookie') {
    const name = config.auth.cookieName ?? 'session';
    return { cookie: `${name}=${token}` };
  }
  if (config.auth.type === 'header') {
    const name = config.auth.headerName ?? 'X-Auth-Token';
    return { [name]: token };
  }
  return { authorization: `Bearer ${token}` };
}

/**
 * Authorized DAST. Safe mode (default) only sends GET/HEAD, respects request budgets, and never attempts
 * destructive exploits. Remote hosts require both config.allowRemote and an explicit CLI approval.
 */
export function createDastScanner(options: DastScannerOptions = {}): Scanner {
  return {
    id: 'dast',
    title: 'Dynamic application security testing',
    async run(context: ScanContext): Promise<ScannerOutput> {
      const config = context.config.dast;
      const notes: string[] = [];
      const findings: Finding[] = [];
      if (!config.enabled && context.options.rules === undefined) {
        // When the pipeline includes this scanner explicitly, still require targets.
      }
      if (config.targets.length === 0) {
        return {
          findings: [],
          notes: [
            'DAST skipped: no security.dast.targets configured. Only scan systems you own or are authorized to test.',
          ],
          intelligence: [{ source: 'dast', queried: false, detail: 'no targets' }],
        };
      }
      if (!config.safeMode) {
        notes.push(
          'safeMode is false, but kuwasafe still refuses destructive methods; only GET/HEAD probes are sent.',
        );
      }

      let requests = 0;
      const budget = config.maxRequests;
      const approvedHosts = options.approvedHosts ?? [];
      const fetchImpl = context.fetch;

      const request = async (
        url: string,
        method: 'GET' | 'HEAD',
        headers?: Record<string, string>,
      ): Promise<Awaited<ReturnType<typeof fetchOnce>> | undefined> => {
        if (requests >= budget) return undefined;
        if (context.signal?.aborted) return undefined;
        requests += 1;
        try {
          return await fetchOnce({
            url,
            method,
            headers,
            timeoutMs: config.timeout,
            maxResponseKb: config.maxResponseKb,
            ...(context.signal ? { signal: context.signal } : {}),
            ...(fetchImpl ? { fetchImpl } : {}),
          });
        } catch (error) {
          notes.push(`Request to ${url} failed: ${(error as Error).message}`);
          return undefined;
        }
      };

      for (const target of config.targets) {
        const { url } = assertAuthorizedTarget(target, {
          allowRemote: config.allowRemote,
          approvedHosts,
        });
        const base = url.origin;
        for (const probePath of config.paths) {
          const response = await request(new URL(probePath, base).toString(), 'GET');
          if (!response) continue;
          findings.push(
            ...analyzeResponseHeaders(response.headers, {
              https: url.protocol === 'https:',
              target: response.url,
            }),
          );
          const cache = (
            response.headers['cache-control'] ??
            response.headers['Cache-Control'] ??
            ''
          ).toLowerCase();
          if (
            /\/(?:api|account|admin|user|me)(?:\/|$)/i.test(probePath) &&
            (!cache || /\bpublic\b/.test(cache) || !/\bno-store\b/.test(cache))
          ) {
            findings.push(
              createFinding({
                rule: dastRule('dast.cache-sensitive'),
                key: `${response.url}|cache`,
                evidence: {
                  details: { target: response.url, cacheControl: cache || '(absent)' },
                },
              }),
            );
          }
          const cors = await request(new URL(probePath, base).toString(), 'GET', {
            origin: 'https://kuwasafe-canary.invalid',
          });
          if (cors) {
            const acao = (
              cors.headers['access-control-allow-origin'] ??
              cors.headers['Access-Control-Allow-Origin'] ??
              ''
            ).trim();
            const creds = (
              cors.headers['access-control-allow-credentials'] ??
              cors.headers['Access-Control-Allow-Credentials'] ??
              ''
            )
              .trim()
              .toLowerCase();
            if (acao === 'https://kuwasafe-canary.invalid' || (acao === '*' && creds === 'true')) {
              findings.push(
                createFinding({
                  rule: dastRule('dast.cors-reflect'),
                  key: `${cors.url}|cors`,
                  evidence: {
                    details: { target: cors.url, allowOrigin: acao, credentials: creds },
                  },
                }),
              );
            }
          }
          for (const param of ['next', 'redirect', 'url', 'returnUrl']) {
            const redirectUrl = new URL(probePath, base);
            redirectUrl.searchParams.set(param, 'https://kuwasafe-canary.invalid/');
            const redirected = await request(redirectUrl.toString(), 'GET');
            if (!redirected) continue;
            const location = redirected.headers['location'] ?? redirected.headers['Location'] ?? '';
            if (/kuwasafe-canary\.invalid/i.test(location)) {
              findings.push(
                createFinding({
                  rule: dastRule('dast.open-redirect'),
                  key: `${redirected.url}|${param}`,
                  evidence: {
                    details: { target: redirected.url, param, location },
                  },
                }),
              );
              break;
            }
          }
          const marker = `kuwasafe-xss-${Date.now().toString(36)}`;
          const reflected = await request(
            new URL(
              `${probePath}${probePath.includes('?') ? '&' : '?'}q=${marker}`,
              base,
            ).toString(),
            'GET',
          );
          if (
            reflected &&
            reflected.body.includes(marker) &&
            /text\/html|application\/xhtml/i.test(
              reflected.headers['content-type'] ?? reflected.headers['Content-Type'] ?? '',
            )
          ) {
            findings.push(
              createFinding({
                rule: dastRule('dast.reflected-input'),
                key: reflected.url,
                evidence: { details: { target: reflected.url, marker: '[probe]' } },
              }),
            );
          }
          if (reflected && reflected.status >= 500) {
            findings.push(
              createFinding({
                rule: dastRule('dast.server-error'),
                key: `${reflected.url}|${reflected.status}`,
                evidence: { details: { target: reflected.url, status: reflected.status } },
              }),
            );
          }
        }

        for (const endpoint of config.endpoints) {
          const urlString = new URL(endpoint.path, base).toString();
          if (endpoint.requiresAuth) {
            const anon = await request(urlString, endpoint.method);
            if (anon && anon.status >= 200 && anon.status < 400) {
              findings.push(
                createFinding({
                  rule: dastRule('dast.auth-missing'),
                  key: urlString,
                  evidence: { details: { target: urlString, status: anon.status } },
                }),
              );
            }
          }
        }

        for (const idor of config.idor) {
          const headers = authHeaders(config, idor.account, context.env);
          if (Object.keys(headers).length === 0) {
            notes.push(
              `IDOR check skipped: account "${idor.account}" has no token in the environment.`,
            );
            continue;
          }
          const otherUrl = new URL(
            idor.path.replace('{id}', encodeURIComponent(idor.otherId)),
            base,
          ).toString();
          const response = await request(otherUrl, 'GET', headers);
          if (response && response.status >= 200 && response.status < 300) {
            findings.push(
              createFinding({
                rule: dastRule('dast.idor'),
                key: `${otherUrl}|${idor.account}`,
                evidence: {
                  details: {
                    target: otherUrl,
                    account: idor.account,
                    status: response.status,
                  },
                },
              }),
            );
          }
        }
      }

      notes.push(`DAST sent ${requests} request(s) (budget ${budget}).`);
      return {
        findings,
        notes,
        intelligence: [{ source: 'dast', queried: true, detail: `${requests} requests` }],
        stats: { requests },
      };
    },
  };
}

export { dastRules };
