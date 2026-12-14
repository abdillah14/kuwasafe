import { describe, expect, it } from 'vitest';
import { SecurityError } from '@kuwasafe/core';
import { assertAuthorizedTarget, createDastScanner, isLoopbackHost } from '../src/index.js';
import { parseConfig } from '@kuwasafe/config';
import { createMemoryFs } from '@kuwasafe/core';
import { createSourceIndex, collectProjectFacts } from '@kuwasafe/security-core';
import path from 'node:path';

describe('DAST scope', () => {
  it('allows loopback and refuses remote without approval', () => {
    expect(isLoopbackHost('127.0.0.1')).toBe(true);
    expect(
      assertAuthorizedTarget('http://127.0.0.1:3000', { allowRemote: false, approvedHosts: [] })
        .remote,
    ).toBe(false);
    expect(() =>
      assertAuthorizedTarget('https://example.com', { allowRemote: false, approvedHosts: [] }),
    ).toThrow(SecurityError);
    expect(() =>
      assertAuthorizedTarget('https://example.com', { allowRemote: true, approvedHosts: [] }),
    ).toThrow(/approve-remote/);
    expect(
      assertAuthorizedTarget('https://example.com', {
        allowRemote: true,
        approvedHosts: ['example.com'],
      }).remote,
    ).toBe(true);
  });
});

describe('createDastScanner', () => {
  it('checks headers on an authorized local target via injected fetch', async () => {
    const root = path.resolve('/project');
    const fs = createMemoryFs({ 'package.json': '{"name":"x"}' }, root);
    const config = parseConfig({
      security: {
        dast: {
          enabled: true,
          targets: ['http://127.0.0.1:3999'],
          paths: ['/'],
          maxRequests: 10,
        },
      },
    }).security;
    let calls = 0;
    const scanner = createDastScanner();
    const result = await scanner.run({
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
      options: {},
      fetch: async () => {
        calls += 1;
        return new Response('<html>ok</html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      },
    });
    expect(calls).toBeGreaterThan(0);
    expect(result.findings.some((finding) => finding.ruleId.startsWith('headers.'))).toBe(true);
    expect(result.stats?.['requests']).toBeGreaterThan(0);
  });

  it('flags CORS reflection and open-redirect Location canaries', async () => {
    const root = path.resolve('/project');
    const fs = createMemoryFs({ 'package.json': '{"name":"x"}' }, root);
    const config = parseConfig({
      security: {
        dast: {
          enabled: true,
          targets: ['http://127.0.0.1:3999'],
          paths: ['/login'],
          maxRequests: 20,
        },
      },
    }).security;
    const scanner = createDastScanner();
    const result = await scanner.run({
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
      options: {},
      fetch: async (input, init) => {
        const url = String(input);
        const headers = (init?.headers ?? {}) as Record<string, string>;
        if (headers.origin === 'https://kuwasafe-canary.invalid') {
          return new Response('ok', {
            status: 200,
            headers: {
              'content-type': 'text/plain',
              'access-control-allow-origin': 'https://kuwasafe-canary.invalid',
            },
          });
        }
        if (url.includes('next=') || url.includes('redirect=')) {
          return new Response('', {
            status: 302,
            headers: { location: 'https://kuwasafe-canary.invalid/' },
          });
        }
        return new Response('ok', { status: 200, headers: { 'content-type': 'text/plain' } });
      },
    });
    const ids = result.findings.map((finding) => finding.ruleId);
    expect(ids).toContain('dast.cors-reflect');
    expect(ids).toContain('dast.open-redirect');
  });
});
