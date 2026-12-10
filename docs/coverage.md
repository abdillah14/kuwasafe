# Coverage

kuwasafe asks the runner to collect coverage, reads the result, evaluates your thresholds itself and
reports the outcome.

```bash
npx kuwasafe test --coverage
npx kuwasafe coverage                       # same, dedicated command
npx kuwasafe coverage --threshold-lines 80 --threshold-branches 70 --per-file
npx kuwasafe coverage --no-run              # analyse coverage/ from the last run
```

## Providers

| Runner | Provider                                                                                                        |
| ------ | --------------------------------------------------------------------------------------------------------------- |
| Vitest | `v8` (default, `@vitest/coverage-v8`) or `istanbul` (`@vitest/coverage-istanbul`), set with `coverage.provider` |
| Jest   | Jest's built-in coverage (`--coverage`)                                                                         |

`init` installs the matching provider package for Vitest.

## Reporters and output

`coverage.reporters` selects any of `text`, `text-summary`, `html`, `json`, `json-summary`, `lcov`; files go
to `coverage.directory` (default `coverage/`). kuwasafe reads `coverage-summary.json` (the `json-summary` reporter) and falls back to `lcov.info` for
lines, branches, functions and statements, in total and per file. Keep at least one of
`json-summary` or `lcov` in `coverage.reporters`, otherwise there is nothing for kuwasafe to read.

## Thresholds

```ts
export default defineConfig({
  coverage: {
    enabled: true,
    perFile: false,
    thresholds: { lines: 80, branches: 70, functions: 80, statements: 80 },
  },
});
```

- Thresholds are evaluated by kuwasafe, not by the runner, so they behave identically for Vitest and Jest.
- With `perFile: true` (or `--per-file`) every file must meet the thresholds.
- When a threshold is not met the report lists the metric, the actual value and the files below the limit,
  and the exit code is **3** (so CI fails). Test failures take precedence with exit code 1.
- `coverage.include` makes untested files count towards the totals; `coverage.exclude` removes files
  (tests, configs, generated output) from the totals.

## Trends

Each run is appended to `.kuwasafe/history.json` (when `reporting.history` is true, last
`reporting.historyLimit` entries). The terminal summary and the HTML report show the change in coverage
and pass counts compared with the previous run. Delete the history with `kuwasafe clean --all`.
`init` offers to add `.kuwasafe`, `coverage` and `kuwasafe-report` to `.gitignore`.

## Reports

`kuwasafe report` writes `kuwasafe-report/index.html`, `report.json` (stable `schemaVersion`) and
`junit.xml` (for CI systems) from the last run.

### The HTML dashboard

`index.html` is a single self-contained file: no network requests, no external scripts, fonts or images
(a strict Content-Security-Policy is embedded), so it can be opened from disk, attached to a CI run or
mailed around. It has light and dark themes (follows the system, with a toggle) and prints cleanly. All
text from your tests (names, error messages, file paths) is escaped, and ANSI colour codes are removed.

- **Overview**: totals, pass-rate donut, duration, line coverage, change since the previous run, slowest
  tests and files.
- **Failures**: every failed test with its message and stack, expandable.
- **Coverage**: gauges for lines, statements, functions and branches; the threshold verdict with each
  violation; the files that need the most attention; a filterable per-file table (text filter, "only
  below 80% lines").
- **Tests**: a test explorer grouped by file with text filter, status filter, sorting (failed first, path,
  slowest, most tests) and expand/collapse all.
- **History**: charts of tests per run, duration per run and coverage over time; new failures compared
  with the previous run, and tests that failed repeatedly in the last 10 runs; a table of recent runs.

The theme toggle and the filters need JavaScript; the charts are inline SVG. History comes from
`.kuwasafe/history.json` (see Trends). Each entry stores the names of up to 20 failed tests, which is what
feeds "new" and "recurring" failures; entries recorded by earlier versions simply have none. With
`reporting.history: false`, or before enough runs exist, the History section says how trends build up.
