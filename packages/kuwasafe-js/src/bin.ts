#!/usr/bin/env node

// This check must run before anything else is loaded: the rest of the CLI uses syntax and APIs that
// older Node.js releases cannot parse, which would otherwise end in an unhelpful stack trace.
const [major = 0, minor = 0] = process.versions.node.split('.').map(Number);
if (major < 18 || (major === 18 && minor < 19)) {
  process.stderr.write(
    `kuwasafe requires Node.js 18.19 or newer (this is ${process.version}). ` +
      'Install a current Node.js release from https://nodejs.org and try again.\n',
  );
  process.exit(4);
}

const { fileURLToPath } = await import('node:url');
const { createCliContext, run } = await import('@kuwasafe/cli');

// Config files import `defineConfig` from 'kuwasafe-js'. Resolving that to this very installation
// makes `kuwasafe` work even when the package is run through npx or installed globally.
const selfModule = fileURLToPath(new URL('./index.js', import.meta.url));

const code = await run(process.argv.slice(2), createCliContext({ selfModule }));
process.exitCode = code;
