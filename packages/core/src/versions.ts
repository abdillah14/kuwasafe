import semver from 'semver';

/**
 * Dependency ranges kuwasafe recommends when scaffolding on a current Node.js (22.12 or newer). They
 * are verified by the fixture projects in `examples/` (see docs/compatibility).
 *
 * Older Node.js releases cannot run the newest tooling, so scaffolding there uses
 * {@link recommendedVersionsFor}.
 */
export const RECOMMENDED_VERSIONS = {
  vitest: '^5.1.0',
  '@vitest/coverage-v8': '^5.1.0',
  '@vitest/coverage-istanbul': '^5.1.0',
  jsdom: '^31.1.0',
  'happy-dom': '^21.0.4',
  '@testing-library/react': '^16.3.0',
  '@testing-library/dom': '^10.4.0',
  '@testing-library/jest-dom': '^8.0.0',
  '@testing-library/user-event': '^14.6.0',
  '@vitejs/plugin-react': '^6.3.0',
  '@vitejs/plugin-vue': '^6.1.0',
  '@vue/test-utils': '^2.6.0',
  supertest: '^7.1.0',
  '@types/supertest': '^7.2.0',
  '@nestjs/testing': '^11.1.0',
  'unplugin-swc': '^2.0.0',
  '@swc/core': '^1.15.0',
  jest: '^30.2.0',
  'ts-jest': '^29.4.0',
  '@types/jest': '^30.0.0',
  'jest-environment-jsdom': '^30.2.0',
} as const;

export type RecommendedPackage = keyof typeof RECOMMENDED_VERSIONS;
export type RecommendedVersions = { readonly [K in RecommendedPackage]: string };

/** The Node.js releases jsdom 31 supports (its `engines.node`). */
const JSDOM_31_NODE = '^22.22.2 || ^24.15.0 || >=26.0.0';

/** Node.js 22.12 up to 22.22.1: everything current except jsdom, which stays on 27. */
const NODE_22_12_VERSIONS: RecommendedVersions = {
  ...RECOMMENDED_VERSIONS,
  jsdom: '^27.4.0',
};

/**
 * Node.js 20.19 up to 22.11. Vitest 4 and Vite 7 run here, but Vitest 5 needs 22.12 or newer.
 */
const NODE_20_VERSIONS: RecommendedVersions = {
  ...RECOMMENDED_VERSIONS,
  vitest: '^4.1.0',
  '@vitest/coverage-v8': '^4.1.0',
  '@vitest/coverage-istanbul': '^4.1.0',
  jsdom: '^27.4.0',
  'happy-dom': '^20.0.0',
  '@testing-library/jest-dom': '~6.6.3',
  '@vitejs/plugin-react': '^5.2.0',
};

/**
 * Node.js 18.19 up to 20.18 (and 22.0 to 22.11). Vite 6 and earlier, Vitest 2, jsdom 26, Nest 10 and
 * happy-dom 15 are the newest majors that still run on these releases.
 */
const NODE_18_VERSIONS: RecommendedVersions = {
  ...RECOMMENDED_VERSIONS,
  vitest: '^2.1.9',
  '@vitest/coverage-v8': '^2.1.9',
  '@vitest/coverage-istanbul': '^2.1.9',
  jsdom: '^26.1.0',
  'happy-dom': '^15.11.0',
  '@testing-library/jest-dom': '~6.6.3',
  '@vitejs/plugin-react': '^4.3.4',
  '@vitejs/plugin-vue': '^5.2.0',
  '@nestjs/testing': '^10.4.0',
  'unplugin-swc': '^1.5.0',
};

/** The oldest Node.js release kuwasafe itself runs on. */
export const MIN_NODE_VERSION = '18.19.0';

/**
 * The versions to scaffold for the Node.js release that will run the tests. Using the newest tooling
 * on an old Node.js would install packages that fail at start-up, so the choice follows the runtime:
 *
 * - Node.js 22.12 or newer (including 24 and 26): the latest majors (jsdom 27 before 22.22.2 / 24.15).
 * - Node.js 20.19 up to 22.11: Vitest 4 / Vite 7.
 * - Node.js 18.19 up to 20.18 and 22.0 to 22.11: Vitest 2 / Vite 5, which support Node.js 18.
 *
 * Jest 30 and ts-jest support Node.js 18.14+ and are the same everywhere.
 */
export function recommendedVersionsFor(nodeVersion: string = process.version): RecommendedVersions {
  const version = semver.coerce(nodeVersion)?.version;
  if (!version) return RECOMMENDED_VERSIONS;
  if (semver.gte(version, '22.12.0')) {
    // jsdom 31 needs a newer patch release than Vitest 5 does (it fails to load on 22.12 to 22.22.1).
    return semver.satisfies(version, JSDOM_31_NODE) ? RECOMMENDED_VERSIONS : NODE_22_12_VERSIONS;
  }
  if (semver.gte(version, '20.19.0') && semver.lt(version, '21.0.0')) return NODE_20_VERSIONS;
  return NODE_18_VERSIONS;
}

/** True when `version` (e.g. an installed version) satisfies `range`. Invalid input yields false. */
export function satisfiesRange(version: string, range: string): boolean {
  const coerced = semver.valid(version) ?? semver.coerce(version)?.version;
  if (!coerced || semver.validRange(range) === null) return false;
  return semver.satisfies(coerced, range, { includePrerelease: true });
}

/** Major version number of a version or range minimum, e.g. `^18.2.0` -> 18. */
export function majorOf(versionOrRange: string): number | undefined {
  const exact = semver.valid(semver.coerce(versionOrRange));
  return exact ? semver.major(exact) : undefined;
}
