# Getting started

## Requirements

- Node.js **18.19 or newer** (checked by `kuwasafe doctor`). The test runner that `init` installs depends
  on your Node.js: Vitest 5 on 22.12+, Vitest 4 on 20.19+, Vitest 2 on older releases (Jest 30 everywhere).
- A project with a `package.json`. kuwasafe works with npm, pnpm and Yarn projects and detects the package
  manager from the lockfile.

## Install

```bash
npm install --save-dev kuwasafe-js
npx kuwasafe --version
```

`kuwasafe-js` is a single package: the CLI, the programmatic API and the helper subpaths
(`kuwasafe-js/mocking`, `/react`, `/vue`, `/next`, `/nest`, `/express`, `/node`). You can also run it
without installing, for example `npx kuwasafe-js@latest detect`.

## 1. See what kuwasafe detects

```bash
npx kuwasafe detect
```

Prints each detected framework with a confidence score and the evidence (dependencies, config files, folder
conventions), the language, the package manager and any workspaces. Nothing is written.

## 2. Set up testing

```bash
npx kuwasafe init --dry-run   # show the plan only
npx kuwasafe init             # interactive: asks before installing or editing package.json/.gitignore
```

`init` will:

1. choose a runner (Vitest unless you already use Jest or pass `--runner jest`),
2. write a runner configuration **only if none exists** (an existing `vitest.config.*` or `jest.config.*`
   is left alone and the required changes are printed as manual steps),
3. write setup files and a runnable example test for your framework,
4. write `kuwasafe.config.ts` (or `.js` for JavaScript projects),
5. install missing dev dependencies after confirmation (`--install`/`--yes` to accept, `--no-install` to
   only print the command),
6. optionally add `test` / `test:coverage` scripts and `.gitignore` entries.

Running `init` twice changes nothing the second time. In CI or scripts use
`npx kuwasafe init --yes --runner vitest`.

## 3. Generate tests

```bash
npx kuwasafe generate src --dry-run   # list the files that would be created
npx kuwasafe generate src
```

Tests are written next to the sources in `__tests__` folders. Files that already exist are skipped (use
`--overwrite` to replace them deliberately). Open the generated files and replace the `it.todo` items with
real assertions; see [generation](generation.md).

## 4. Run tests and coverage

```bash
npx kuwasafe test
npx kuwasafe coverage --threshold-lines 80
npx kuwasafe test --watch
npx kuwasafe test --changed         # only tests related to files changed in git
npx kuwasafe test src/math --filter "adds"
```

Exit codes: `0` success, `1` test failures, `2` usage/configuration error, `3` coverage threshold not met,
`4` environment problem (missing runner, Node too old), `130` cancelled.

## 5. Reports

```bash
npx kuwasafe report            # kuwasafe-report/index.html, report.json, junit.xml
npx kuwasafe coverage --no-run # analyse the coverage output of the last run
```

## Next steps

- [Configuration](configuration.md)
- [Frameworks](frameworks.md)
- [CLI reference](cli.md)
- [Coverage](coverage.md)
- [Migrating from plain Jest or Vitest](migration.md)
- [Troubleshooting](troubleshooting.md)
