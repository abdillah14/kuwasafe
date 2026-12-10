# Troubleshooting

Start with `npx kuwasafe doctor`; it checks the environment and explains each problem with a suggested fix.
Add `--verbose` to any command for debug output and stack traces.

| Symptom                                                                                                      | Cause and fix                                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `doctor` flags the Node.js version                                                                           | kuwasafe needs Node.js 22.12 or newer. Upgrade Node.                                                                                                                                   |
| `No test files were found` (exit 2)                                                                          | Create tests, run `kuwasafe generate src`, or check `include`/`exclude` in the config.                                                                                                 |
| `vitest is not installed in this project` / `jest is not installed ...` (exit 4)                             | Run `kuwasafe init` (offers to install) or install the runner as a dev dependency.                                                                                                     |
| Config error such as `coverage.thresholds.lines: must be between 0 and 100` (exit 2)                         | Fix the value; unknown keys are rejected too. `kuwasafe config --schema` prints the schema.                                                                                            |
| `Refusing to write ... outside the project`                                                                  | A target, `--output` or config path escaped the project directory (via `..`, an absolute path or a symlink). Use a path inside the project.                                            |
| `generate` reports `skipped`                                                                                 | The test file already exists. Use `--overwrite` to replace it deliberately, or delete it.                                                                                              |
| `init` printed "manual steps" and did not change `vitest.config.*` / `jest.config.*`                         | kuwasafe never edits an existing runner config. Apply the printed changes yourself.                                                                                                    |
| `Invalid Chai property: toBeInTheDocument` (React/Vue/Next)                                                  | `@testing-library/jest-dom` must be a Vitest-compatible version (v8 for Vitest 5) and imported as `@testing-library/jest-dom/vitest` in the setup file. `init` installs the right one. |
| Nest: `Cannot read properties of undefined` in constructors / `Nest can't resolve dependencies` under Vitest | esbuild does not emit decorator metadata. Use the generated config with `unplugin-swc` and `@swc/core`, and keep `emitDecoratorMetadata` on in `tsconfig.json`.                        |
| `kuwasafe mocking could not find the test runner API`                                                        | In Jest call `configureMocking(jest)`; in Vitest enable `globals: true` or call `configureMocking(vi)`.                                                                                |
| `Cannot find module 'kuwasafe-js/mocking'` in TypeScript with `moduleResolution: node`                       | Use `kuwasafe-js` 0.1.0 or newer (ships `typesVersions`), or switch to `node16`/`nodenext`/`bundler`.                                                                                  |
| Two copies of Vitest in a project on Windows                                                                 | Reproducible with 8.3 short paths such as `C:\Users\NAME~1\...`. kuwasafe canonicalises the project root; if you start the runner yourself, run it from the real path.                 |
| Coverage thresholds fail with exit 3                                                                         | Read the listed metric and files; add tests or lower the threshold in `coverage.thresholds`. `--per-file` applies the limit to every file.                                             |
| `coverage --no-run` says there is no coverage output                                                         | Run `kuwasafe test --coverage` first and keep `json-summary` or `lcov` in `coverage.reporters`.                                                                                        |
| `report` says to run `kuwasafe test` first                                                                   | Reports are generated from `.kuwasafe/last-run.json`, which `kuwasafe test` writes.                                                                                                    |
| No report after `test --watch`                                                                               | Watch mode hands the terminal to the runner and does not collect results; run `kuwasafe test` for a report.                                                                            |
| Colours in logs                                                                                              | Set `NO_COLOR=1`.                                                                                                                                                                      |
| Jest + ESM (`"type": "module"`)                                                                              | Jest ESM mode is not scaffolded. Use Vitest, or configure Jest for ESM yourself and run it through `kuwasafe test`.                                                                    |
| Config file is TypeScript but the project has no `tsconfig`                                                  | Loading uses jiti and does not need one. Use `.mjs` or `.json` if you want no transpilation.                                                                                           |

## Cancelling

Ctrl+C (SIGINT) or SIGTERM aborts the run, stops the runner process and exits with code 130. The
temporary directory holding the runner's JSON output is removed afterwards.

## Safe to delete

`coverage/`, `kuwasafe-report/` and `.kuwasafe/` are generated. `kuwasafe clean` removes the first two
(`--all` also `.kuwasafe/`) and never touches sources or tests.

## Still stuck?

Run `kuwasafe doctor --json` and `kuwasafe detect --json` and attach the output to an issue.
