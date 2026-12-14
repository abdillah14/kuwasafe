import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

const root = path.dirname(fileURLToPath(import.meta.url));
const packagesDir = path.join(root, 'packages');
const packageNames = readdirSync(packagesDir).filter((name) => name !== 'kuwasafe-js');

const alias = [
  {
    find: /^@kuwasafe\/([\w-]+)\/(testing|plan|define)$/,
    replacement: `${packagesDir}/$1/src/$2.ts`,
  },
  { find: /^@kuwasafe\/([\w-]+)$/, replacement: `${packagesDir}/$1/src/index.ts` },
];

/** esbuild does not emit decorator metadata; NestJS needs it for constructor injection. */
const decoratorMetadata = () => [
  swc.vite({
    jsc: {
      target: 'es2022',
      parser: { syntax: 'typescript', decorators: true },
      transform: { legacyDecorator: true, decoratorMetadata: true },
    },
  }),
];

export default defineConfig({
  resolve: { alias },
  test: {
    globals: false,
    environment: 'node',
    testTimeout: 30_000,
    hookTimeout: 30_000,
    projects: [
      ...packageNames.map((name) => ({
        extends: true as const,
        ...(name === 'adapter-nest' ? { plugins: decoratorMetadata() } : {}),
        test: { name, include: [`packages/${name}/tests/**/*.test.ts`] },
      })),
      {
        extends: true as const,
        plugins: decoratorMetadata(),
        test: {
          name: 'integration',
          include: ['tests/integration/**/*.test.ts', 'packages/kuwasafe-js/tests/**/*.test.ts'],
        },
      },
    ],
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**/*.ts'],
      exclude: [
        'packages/*/src/**/*.d.ts',
        'packages/kuwasafe-js/**',
        // Security packages have dedicated tests; keep the existing 75% gate on the testing platform.
        'packages/security-*/**',
      ],
      reporter: ['text-summary', 'lcov', 'json-summary', 'html'],
      reportsDirectory: 'coverage',
      thresholds: { lines: 75, functions: 75, branches: 65, statements: 75 },
    },
  },
});
