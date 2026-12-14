# CLI reference

```
kuwasafe [options] <command>
```

Global options (valid for every command):

| Option            | Description                         |
| ----------------- | ----------------------------------- |
| `-v, --version`   | Print the version                   |
| `--cwd <dir>`     | Run as if started in `<dir>`        |
| `--config <file>` | Use a specific kuwasafe config file |
| `--verbose`       | Debug logging and stack traces      |
| `-h, --help`      | Help for the CLI or a command       |

`NO_COLOR` disables colours. Output meant for people goes to stderr or stdout depending on the command;
machine-readable output (`--json`) goes to stdout only.

## Exit codes

| Code | Meaning                                                                |
| ---- | ---------------------------------------------------------------------- |
| 0    | Success                                                                |
| 1    | One or more tests failed                                               |
| 2    | Usage or configuration error (including invalid flags)                 |
| 3    | Coverage thresholds not met                                            |
| 4    | Environment problem (runner missing, unsupported Node, install failed) |
| 130  | Cancelled (Ctrl+C / SIGTERM); child processes are terminated           |

## `init`

Detects the project and sets up testing. Never overwrites existing files.

| Option                           | Description                                                                        |
| -------------------------------- | ---------------------------------------------------------------------------------- |
| `-y, --yes`                      | Accept all defaults, including installing missing dev dependencies                 |
| `--dry-run`                      | Show what would happen; writes and runs nothing                                    |
| `--install` / `--no-install`     | Install missing dev dependencies / only print the command                          |
| `--scripts` / `--no-scripts`     | Add or skip `test` and `test:coverage` scripts                                     |
| `--gitignore` / `--no-gitignore` | Add or skip `.gitignore` entries                                                   |
| `--no-examples`                  | Skip setup and example test files                                                  |
| `--no-interactive`               | Never ask questions (unanswered questions use safe defaults: no install, no edits) |
| `--force`                        | Replace setup/example files kuwasafe created earlier                               |
| `--runner <vitest\|jest>`        | Runner to configure                                                                |
| `--framework <id>`               | Adapter to use instead of auto-detection                                           |

## `test [files...]`

Runs the project's runner and summarises the result. Arguments after `--` are passed to the runner:
`kuwasafe test src -- --reporter=verbose`.

| Option                                                   | Description                                                                                                        |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `-t, --filter <pattern>`                                 | Only run tests whose name matches                                                                                  |
| `-w, --watch`                                            | Watch mode                                                                                                         |
| `-c, --coverage` / `--no-coverage`                       | Force coverage on or off                                                                                           |
| `--changed`                                              | Only tests related to files changed according to git                                                               |
| `--sequential`                                           | Run test files one at a time                                                                                       |
| `--bail`                                                 | Stop after the first failing test file                                                                             |
| `--rerun-failed [n]`                                     | Run failed test files again (up to `n` times, default 1, max 5); tests that then pass are reported as flaky        |
| `--fail-on-flaky`                                        | Exit with code 1 when a test passed only on a re-run                                                               |
| `--json`                                                 | Print the report JSON to stdout (runner output is suppressed)                                                      |
| `--e2e`                                                  | Run Playwright tests (experimental, needs `@playwright/test`)                                                      |
| `-u, --update-snapshots`                                 | Update snapshots                                                                                                   |
| `--runner`, `--framework`                                | As for `init`                                                                                                      |
| `--threshold-lines/-branches/-functions/-statements <n>` | Coverage thresholds; checked whenever coverage runs (`--coverage`, `coverage.enabled`, or use `kuwasafe coverage`) |
| `--per-file`                                             | Apply thresholds to every file                                                                                     |

Reports are saved to `.kuwasafe/last-run.json` and appended to `.kuwasafe/history.json`.

## `generate [targets...]` (alias `gen`)

Targets are files or directories inside the project. Without targets the first of `src`, `app` or `lib` that
exists is used; if none exists the command asks you to name a target. Test files that already exist are
skipped.

| Option                    | Description                                                                                     |
| ------------------------- | ----------------------------------------------------------------------------------------------- |
| `--dry-run`               | Show the files that would be written                                                            |
| `--overwrite`             | Replace existing test files at the target path                                                  |
| `--ai`                    | Refine tests with the configured AI provider (opt-in, see [configuration](configuration.md#ai)) |
| `-y, --yes`               | Confirm prompts, including sending code to the AI provider                                      |
| `--verify`                | Run the tests just generated; failing ones become `it.todo` (see [generation](generation.md))   |
| `--no-edge-cases`         | Skip proposed edge-case, null and exception tests (basic scaffold only)                         |
| `--no-interactive`        | Never ask questions                                                                             |
| `--style <bdd\|flat>`     | Test file style (default from `generator.style`)                                                |
| `--json`                  | Machine-readable result                                                                         |
| `--runner`, `--framework` | As for `init`                                                                                   |

## `coverage`

Runs tests with coverage and checks thresholds. `--no-run` analyses the existing coverage output without
running anything. `--json` prints a machine-readable summary. Supports the same threshold options as `test`.
Exit code 3 means the thresholds were not met.

## `report`

Writes reports from the last run into `reporting.outputDirectory` (default `kuwasafe-report`):
`index.html`, `report.json`, `junit.xml` (according to `reporting.formats`; `-o, --output <dir>` overrides
the directory, which must stay inside the project). When a security scan has already been written, the
HTML dashboard includes a Security section from that last scan.

## `security`

Runs the Security Intelligence Engine (SAST, secrets, dependencies, configuration, API/auth, optional DAST).
See [security.md](security.md) for scanners, authorization rules, remediation and limitations.

| Subcommand / option                                                               | Description                                          |
| --------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `scan` / `sast` / `secrets` / `dependencies` / `config` / `api` / `auth` / `dast` | Run all or one scanner profile                       |
| `scan --all`                                                                      | Force every non-DAST scanner for this run            |
| `rules`                                                                           | List rule catalog (`--json`, `--scanner`)            |
| `report`                                                                          | Re-render the last scan                              |
| `fix` / `verify`                                                                  | Explain / preview / apply supported fixes; re-scan   |
| `explain`                                                                         | Optional AI explanations of the last scan            |
| `baseline`                                                                        | Write findings to the baseline file (`--yes`)        |
| `doctor`                                                                          | Check security configuration                         |
| `--fail-on`, `--format`, `--offline`, `--approve-remote`                          | CI gate, report formats, offline deps, DAST approval |

Exit code `5` means the severity gate failed; `6` means a scanner failed.

## `flaky`

Lists tests that fail intermittently, from the run history in `.kuwasafe/history.json` (it runs nothing).
`confirmed` means the same code both passed and failed the test; `suspected` means the test keeps flipping
but the code changed in between. See [Flaky tests](coverage.md#flaky-tests) for the exact rules.

| Option         | Description                                         |
| -------------- | --------------------------------------------------- |
| `--window <n>` | Number of most recent runs to analyse (default 30)  |
| `--fail`       | Exit with code 1 when a confirmed flaky test exists |
| `--json`       | Print the analysis as JSON                          |

## `doctor`

Checks Node version, package.json, framework detection, kuwasafe config, runner (installed, version,
configuration), adapter dependencies, coverage provider, test files, monorepo layout and AI settings. Exit
code 4 if any check fails. `--json` for machine-readable output.

## `detect`

Prints detected frameworks with confidence and evidence, language, package manager, workspaces. `--json`,
`--framework <id>`.

## `config`

Prints the resolved configuration (defaults applied). `--path` prints the config file in use;
`--schema` prints the JSON Schema for editor validation.

## `clean`

Removes coverage output and the report directory. `--all` also removes `.kuwasafe/` (run history).
`--dry-run` lists what would be removed. Source and test files are never touched.

## `list [what]`

`what` is `tests` (default), `adapters` or `generated` (test files carrying the `@kuwasafe-generated`
marker). `--json` for machine-readable output.
