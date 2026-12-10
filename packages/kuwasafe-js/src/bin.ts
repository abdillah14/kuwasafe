#!/usr/bin/env node
import { fileURLToPath } from 'node:url';
import { createCliContext, run } from '@kuwasafe/cli';

// Config files import `defineConfig` from 'kuwasafe-js'. Resolving that to this very installation
// makes `kuwasafe` work even when the package is run through npx or installed globally.
const selfModule = fileURLToPath(new URL('./index.js', import.meta.url));

const code = await run(process.argv.slice(2), createCliContext({ selfModule }));
process.exitCode = code;
