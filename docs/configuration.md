# Configuration

Configuration is optional; every key has a default. `kuwasafe config` prints the resolved result and
`kuwasafe config --schema` prints a JSON Schema for editor validation.

## Where configuration lives

kuwasafe looks in the project root (or the directory given with `--cwd`) for, in order:

1. `kuwasafe.config.ts`, `.mts`, `.js`, `.mjs`, `.cjs`
2. `kuwasafe.config.json`
3. a `"kuwasafe"` key in `package.json`

`--config <file>` selects a file explicitly. TypeScript config files are loaded with `jiti`; no build step
is required. Unknown keys and invalid values are rejected with the offending path, for example
`coverage.thresholds.lines: must be between 0 and 100`.

```ts
// kuwasafe.config.ts
import { defineConfig } from 'kuwasafe-js';

export default defineConfig({
  framework: 'auto',
  runner: 'vitest',
  coverage: { enabled: true, thresholds: { lines: 80, branches: 70 } },
});
```

`defineConfig` is an identity function that gives you type checking and completion. Importing it does not
load the rest of kuwasafe.

## Reference

### Top level

| Key           | Default  | Description                                                                                                                                                                                       |
| ------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `framework`   | `"auto"` | `auto`, `react`, `vue`, `next`, `nest`, `express`, `node` (aliases `javascript`, `typescript`) or the id of a registered custom adapter                                                           |
| `runner`      | `"auto"` | `auto`, `vitest` or `jest`. `auto` keeps the runner the project already uses, otherwise Vitest                                                                                                    |
| `environment` | `"auto"` | `auto`, `node`, `jsdom`, `happy-dom`. `auto` follows the framework (DOM for React/Vue/Next components)                                                                                            |
| `include`     | `[]`     | Test-file globs. When empty the defaults (`**/*.{test,spec}.{js,jsx,ts,tsx,mjs,cjs,mts,cts}` and `**/__tests__/**/*`) apply; when set they replace the defaults, also in generated runner configs |
| `exclude`     | `[]`     | Globs excluded from test discovery (added to `node_modules`, `dist`, ...)                                                                                                                         |
| `setupFiles`  | `[]`     | Project-relative setup files added to the generated runner config                                                                                                                                 |

### `testing`

| Key   | Default | Description                                                             |
| ----- | ------- | ----------------------------------------------------------------------- |
| `e2e` | `false` | Keep the Playwright folder (`e2e.directory`) out of unit-test discovery |

`e2e.directory` (default `e2e`) is where Playwright tests live. `kuwasafe test --e2e` forwards to an
installed `@playwright/test` (experimental) and does not need this switch.

### `execution`

| Key           | Default | Description                                                                             |
| ------------- | ------- | --------------------------------------------------------------------------------------- |
| `parallel`    | `true`  | Run test files in parallel (`--sequential` overrides)                                   |
| `retry`       | `0`     | Retry failed tests 0-10 times (done by the runner; retried passes are not marked flaky) |
| `rerunFailed` | `0`     | Re-run failed test files 0-5 times; tests that then pass are reported as flaky          |
| `failOnFlaky` | `false` | Exit with code 1 when a test passed only on a re-run                                    |
| `timeout`     | `10000` | Per-test timeout in milliseconds                                                        |
| `bail`        | `false` | Stop after the first failing file                                                       |

### `coverage`

| Key          | Default                                                                         | Description                                                           |
| ------------ | ------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `enabled`    | `false`                                                                         | Collect coverage on every `test` run                                  |
| `provider`   | `"auto"`                                                                        | `auto`, `v8`, `istanbul` (Vitest provider choice)                     |
| `reporters`  | `text, html, json, json-summary, lcov`                                          | Any of `text`, `text-summary`, `html`, `json`, `json-summary`, `lcov` |
| `directory`  | `"coverage"`                                                                    | Output folder (inside the project)                                    |
| `include`    | `[]`                                                                            | Globs that must be measured (also untested files)                     |
| `exclude`    | `node_modules`, `dist`, `*.d.ts`, tests, `__tests__`, `__mocks__`, `*.config.*` | Globs excluded from coverage                                          |
| `perFile`    | `false`                                                                         | Apply thresholds to every file                                        |
| `thresholds` | `{}`                                                                            | `lines`, `branches`, `functions`, `statements` (0-100)                |

Thresholds are evaluated by kuwasafe itself from the runner's coverage output, so Vitest and Jest behave
the same and the exit code is `3` when they are not met. See [coverage](coverage.md).

### `generator`

| Key               | Default       | Description                                                                                                                                                                                                                        |
| ----------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `overwrite`       | `false`       | Replace existing test files (same as `--overwrite`)                                                                                                                                                                                |
| `placement`       | `"adjacent"`  | `adjacent`: `<dir>/<outputDirectory>/<name>.test.ts` next to the source. `mirror`: `<outputDirectory>/<source path without the leading src/>/<name>.test.ts` at the project root. Vue single-file components get `.ts`/`.js` tests |
| `outputDirectory` | `"__tests__"` | Folder name used by `placement`                                                                                                                                                                                                    |
| `style`           | `"bdd"`       | `bdd` (`describe`/`it`) or `flat`                                                                                                                                                                                                  |
| `edgeCases`       | `true`        | Propose edge-case, null, invalid-input and exception tests derived from the source (`--no-edge-cases` turns it off per run). See [generation](generation.md#smart-test-proposals)                                                  |
| `ai`              | see below     | Optional AI refinement                                                                                                                                                                                                             |

### `ai`

Off by default. When enabled, the source of each file being processed and the deterministic scaffold are
sent to the configured endpoint, after confirmation (or `--yes`).

| Key               | Default                     | Description                                                          |
| ----------------- | --------------------------- | -------------------------------------------------------------------- |
| `enabled`         | `false`                     | Allow `generate --ai`                                                |
| `provider`        | `"openai-compatible"`       | The chat-completions API shape used by OpenAI and many local servers |
| `model`           | none                        | Model name (required to use AI)                                      |
| `baseUrl`         | `https://api.openai.com/v1` | Must be `https://`, or `http://localhost` / `127.0.0.1`              |
| `apiKeyEnv`       | `KUWASAFE_AI_API_KEY`       | **Name** of the environment variable holding the key                 |
| `maxOutputTokens` | `4000`                      | 1-32000                                                              |
| `timeoutMs`       | `60000`                     | Request timeout                                                      |

API keys are never read from config files (an `apiKey` key is rejected), never logged, and redacted from
error messages. URLs containing credentials are rejected.

### `reporting`

| Key               | Default             | Description                                        |
| ----------------- | ------------------- | -------------------------------------------------- |
| `formats`         | `["terminal"]`      | Any of `terminal`, `html`, `json`, `junit`         |
| `outputDirectory` | `"kuwasafe-report"` | Output folder (inside the project)                 |
| `history`         | `true`              | Record runs in `.kuwasafe/history.json` for trends |
| `historyLimit`    | `50`                | Entries kept (1-500)                               |

### `security`

Security scanning is configured under `security`. DAST stays off until `security.dast.enabled` is true and
targets are listed. See [security.md](security.md) for the full reference.

| Key                           | Default                              | Description                                                        |
| ----------------------------- | ------------------------------------ | ------------------------------------------------------------------ |
| `enabled`                     | `true`                               | Master switch for the security engine                              |
| `scanners.*`                  | all on except `dast`                 | Enable SAST, dependencies, secrets, configuration, API, auth, DAST |
| `severity.failOn`             | `"high"`                             | CI gate for `kuwasafe security`                                    |
| `dependencies.online`         | `true`                               | Query OSV, npm registry deprecation and GitHub advisories          |
| `dependencies.sources`        | osv, npm-registry, github-advisories | Advisory sources; package names/versions only                      |
| `integrations.autoDetect`     | `true`                               | Run Semgrep/Gitleaks/ZAP when those binaries are already on PATH   |
| `dast.enabled`                | `false`                              | Authorized dynamic checks; never implied                           |
| `ai.enabled`                  | `false`                              | Optional explanations; remote snippets require `includeSnippets`   |
| `remediation.requireApproval` | `true`                               | Fixes never apply without `--yes`                                  |

## Precedence

Command-line options override the config file, which overrides defaults. Paths in the configuration must
stay inside the project directory.

## Monorepos

Run kuwasafe in the package you want to test (`--cwd packages/web`). `detect` and `doctor` list the
workspaces discovered from `package.json#workspaces` and `pnpm-workspace.yaml`.
