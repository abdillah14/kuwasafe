import { readFileSync } from 'node:fs';
import { defineConfig, type Options } from 'tsup';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version: string;
};

/** Subpath entries that are part of the public API (each has an `exports` map entry). */
const publicEntries = {
  index: 'src/index.ts',
  mocking: 'src/mocking.ts',
  react: 'src/react.ts',
  vue: 'src/vue.ts',
  next: 'src/next.ts',
  nest: 'src/nest.ts',
  express: 'src/express.ts',
  node: 'src/node.ts',
};

const shared: Options = {
  // The oldest supported runtime; esbuild rejects syntax that cannot be expressed for it.
  target: 'node18.19',
  platform: 'node',
  sourcemap: false,
  treeshake: true,
  // The @kuwasafe/* workspace packages are private implementation details bundled into this package.
  // Everything listed in dependencies / peerDependencies stays external automatically.
  noExternal: [/^@kuwasafe\//],
  define: { __KUWASAFE_VERSION__: JSON.stringify(pkg.version) },
  tsconfig: 'tsconfig.json',
};

export default defineConfig([
  {
    ...shared,
    entry: { ...publicEntries, bin: 'src/bin.ts' },
    format: ['esm'],
    splitting: true,
    clean: true,
    dts: { entry: publicEntries, resolve: [/^@kuwasafe\//] },
  },
  {
    ...shared,
    entry: publicEntries,
    format: ['cjs'],
    splitting: false,
    clean: false,
    dts: { entry: publicEntries, resolve: [/^@kuwasafe\//] },
    outExtension: () => ({ js: '.cjs', dts: '.d.cts' }),
  },
]);
