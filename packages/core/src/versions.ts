import semver from 'semver';

/**
 * Dependency ranges kuwasafe recommends when scaffolding. They are verified by the fixture
 * projects in `examples/` (see docs/compatibility).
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
