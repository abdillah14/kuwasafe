import { readFileSync, writeFileSync } from 'node:fs';

const file = new URL('../packages/kuwasafe-js/package.json', import.meta.url);
const pkg = JSON.parse(readFileSync(file, 'utf8'));
const peers = {
  '@nestjs/common': '>=10',
  '@nestjs/testing': '>=10',
  '@testing-library/dom': '>=10',
  '@testing-library/react': '>=16',
  '@testing-library/user-event': '>=14',
  '@types/express': '>=4',
  '@vue/test-utils': '>=2',
  pinia: '>=2',
  react: '>=18',
  rxjs: '>=7',
  vue: '>=3',
  'vue-router': '>=4',
};
pkg.peerDependencies = peers;
pkg.peerDependenciesMeta = Object.fromEntries(
  Object.keys(peers).map((name) => [name, { optional: true }]),
);
writeFileSync(file, `${JSON.stringify(pkg, null, 2)}\n`);
