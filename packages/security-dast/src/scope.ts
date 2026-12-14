import { SecurityError } from '@kuwasafe/core';

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (LOOPBACK.has(host)) return true;
  if (host.startsWith('127.')) return true;
  return false;
}

export interface TargetCheck {
  url: URL;
  remote: boolean;
}

/**
 * Validates that a DAST target is an http(s) URL and, for remote hosts, that the operator has both
 * configured `allowRemote` and passed `--approve-remote <host>` for that exact host.
 */
export function assertAuthorizedTarget(
  raw: string,
  options: { allowRemote: boolean; approvedHosts: readonly string[] },
): TargetCheck {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SecurityError(`DAST target is not a valid URL: ${raw}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new SecurityError(`DAST only supports http and https targets (got ${url.protocol}).`);
  }
  if (url.username || url.password) {
    throw new SecurityError(
      'DAST targets must not embed credentials in the URL; use security.dast.auth.',
    );
  }
  const remote = !isLoopbackHost(url.hostname);
  if (!remote) return { url, remote };
  if (!options.allowRemote) {
    throw new SecurityError(
      `Refusing to scan remote host "${url.hostname}". Set security.dast.allowRemote and pass --approve-remote ${url.hostname} only for systems you own or are authorized to test.`,
    );
  }
  const approved = options.approvedHosts.map((host) => host.toLowerCase());
  if (!approved.includes(url.hostname.toLowerCase())) {
    throw new SecurityError(
      `Remote host "${url.hostname}" is not approved. Pass --approve-remote ${url.hostname} to confirm authorization.`,
    );
  }
  return { url, remote };
}
