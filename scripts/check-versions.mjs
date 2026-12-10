// Prints the latest published version of every package kuwasafe recommends,
// next to the range in RECOMMENDED_VERSIONS. Used when reconciling the compatibility matrix.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../packages/core/src/versions.ts', import.meta.url), 'utf8');
const entries = [...source.matchAll(/^\s*'?([@\w/.-]+)'?: '([^']+)',$/gm)];
for (const [, name, range] of entries) {
  if (!name || !range || name === 'RECOMMENDED_VERSIONS') continue;
  try {
    const out = execFileSync(
      process.platform === 'win32' ? 'npm.cmd' : 'npm',
      ['view', name, 'version'],
      {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        shell: process.platform === 'win32',
      },
    ).trim();
    console.log(`${name.padEnd(32)} recommended ${range.padEnd(10)} latest ${out}`);
  } catch {
    console.log(`${name.padEnd(32)} recommended ${range.padEnd(10)} latest (lookup failed)`);
  }
}
