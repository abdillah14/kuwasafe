# Publishing `kuwasafe-js` (maintainers)

Nothing in this repository publishes automatically. A release always needs a maintainer decision.

## One-time setup

1. **Repository URL.** `repository`, `homepage` and `bugs` in `packages/kuwasafe-js/package.json`, and the
   `Docs:` link in `packages/cli/src/program.ts`, point to `https://github.com/abdillah14/kuwasafe`. Npm
   provenance verifies that the publishing workflow runs in the repository named there, so push this project
   to that repository before releasing. If you move or rename the repository, update all four places.
   `npm run verify:package` prints a warning if the old `kuwasafe-js/kuwasafe-js` placeholder URL comes back.
2. **npm name.** Check that `kuwasafe-js` is available (`npm view kuwasafe-js`). If the name is taken,
   rename the package (and the `bin`, docs and `scripts/verify-package.mjs`), or publish under a scope
   (`@your-scope/kuwasafe-js`; scoped packages need `--access public`, already set in `publishConfig`).
3. **npm token.** Create an automation token (or a granular token limited to this package) and store it as
   the repository secret `NPM_TOKEN`.
4. **Approval gate.** In GitHub: _Settings > Environments > New environment_ named `npm-release`, add
   _Required reviewers_. The `publish` job in `.github/workflows/release.yml` will wait for approval.
5. Make sure 2FA is enabled on the npm account.

## Release checklist

```bash
# 1. Clean install and the full local gate
npm ci
npm run validate            # typecheck, lint, format, tests with coverage thresholds, build, verify:package
npm run test:e2e            # real example projects (needs network)

# 2. Version and changelog
#    - bump "version" in packages/kuwasafe-js/package.json
#    - move the CHANGELOG "Unreleased" entries under the new version and date
#    - commit: git commit -am "Release vX.Y.Z"

# 3. Inspect exactly what will be published
npm pack -w kuwasafe-js --dry-run
npm pack -w kuwasafe-js --pack-destination .tarballs   # creates kuwasafe-js-X.Y.Z.tgz
```

## Publishing from CI (recommended)

```bash
git tag vX.Y.Z
git push origin main --tags
```

The `Release` workflow checks that the tag equals the package version, runs typecheck, lint, formatting,
tests with coverage thresholds, build and package verification on Ubuntu, Windows and macOS with Node 22, 24 and 26, runs the end-to-end example projects (also with the CLI running on Node 18.19 and 20.19), and then waits for a reviewer to approve the `npm-release`
environment before running

```bash
npm publish -w kuwasafe-js --access public --provenance
```

A manual run (_Actions > Release > Run workflow_) with `dry_run` left on only performs
`npm publish --dry-run`.

## Publishing manually

Only if CI publishing is unavailable. Run the full local gate first, then:

```bash
npm login
npm run build
npm publish -w kuwasafe-js --access public
# provenance is only available from supported CI providers; add --provenance there
```

## After publishing

```bash
npm view kuwasafe-js version
mkdir /tmp/tf-check && cd /tmp/tf-check && npm init -y && npm install --save-dev kuwasafe-js
npx kuwasafe --version
npx kuwasafe --help
git tag -l                       # make sure the tag exists
```

Create a GitHub release from the tag using the CHANGELOG entry. To withdraw a bad release use
`npm deprecate kuwasafe-js@X.Y.Z "reason"` (unpublishing is only possible within 72 hours and discouraged).

## What `verify:package` guarantees

`npm run verify:package` (also part of `validate` and CI) builds, then checks the package without
publishing: metadata and `exports`/`bin` targets, `npm pack --dry-run` contents (only `dist`, `README.md`,
`LICENSE`, `CHANGELOG.md`, `package.json`; no sources, tests, source maps or env files), absence of secrets
and `@kuwasafe/*` references, installation of the tarball into a clean project together with the optional
peer dependencies, `kuwasafe --version` and `--help`, ESM and CommonJS imports of every subpath, and
TypeScript type resolution under `node16`, `nodenext`, `bundler` and classic `node10`.
