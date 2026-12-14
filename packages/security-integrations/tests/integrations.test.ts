import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createMemoryFs } from '@kuwasafe/core';
import { parseConfig } from '@kuwasafe/config';
import { collectProjectFacts, createSourceIndex } from '@kuwasafe/security-core';
import { createIntegrationsScanner } from '../src/index.js';

describe('integrations autoDetect', () => {
  it('reports missing optional tools without inventing findings', async () => {
    const root = path.resolve('/project');
    const fs = createMemoryFs({ 'package.json': '{"name":"x"}' }, root);
    const result = await createIntegrationsScanner().run({
      rootDir: root,
      fs,
      exec: async () => ({
        exitCode: 1,
        stdout: '',
        stderr: '',
        durationMs: 0,
        cancelled: false,
        timedOut: false,
      }),
      config: parseConfig({}).security,
      files: await createSourceIndex({ rootDir: root, fs }),
      facts: await collectProjectFacts(fs, root),
      env: {},
      options: {},
    });
    expect(result.findings).toEqual([]);
    expect(result.intelligence?.some((item) => item.source === 'semgrep' && !item.queried)).toBe(
      true,
    );
    expect(result.intelligence?.some((item) => item.source === 'gitleaks' && !item.queried)).toBe(
      true,
    );
  });
});
