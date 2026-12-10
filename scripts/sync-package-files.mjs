#!/usr/bin/env node
/**
 * Copies README.md, LICENSE and CHANGELOG.md from the repository root into packages/kuwasafe-js so that
 * they are included in the published tarball. The copies are git-ignored; the root files are the source
 * of truth. Relative links to docs/ are rewritten to absolute repository URLs for the npm page.
 */
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = path.join(root, 'packages', 'kuwasafe-js');
const manifest = JSON.parse(readFileSync(path.join(target, 'package.json'), 'utf8'));
const repository = (
  typeof manifest.repository === 'string' ? manifest.repository : manifest.repository.url
)
  .replace(/^git\+/, '')
  .replace(/\.git$/, '');

copyFileSync(path.join(root, 'LICENSE'), path.join(target, 'LICENSE'));
copyFileSync(path.join(root, 'CHANGELOG.md'), path.join(target, 'CHANGELOG.md'));

const readme = readFileSync(path.join(root, 'README.md'), 'utf8').replace(
  /\]\((docs\/[^)]+|examples\/[^)]+|CONTRIBUTING\.md|SECURITY\.md|LICENSE)\)/g,
  (_match, link) => `](${repository}/blob/main/${link})`,
);
writeFileSync(path.join(target, 'README.md'), readme);
process.stdout.write('Synced README.md, LICENSE and CHANGELOG.md into packages/kuwasafe-js\n');
