# Security Policy

## Supported versions

Security fixes are released for the latest minor version of `kuwasafe-js`.

## Reporting a vulnerability

Please do **not** open a public issue. Use the repository's private vulnerability reporting
(GitHub: _Security_ > _Report a vulnerability_) or email the maintainers listed in `package.json`. Include
the affected version, a description, and steps to reproduce. You will receive an acknowledgement within
five working days.

## Security model

kuwasafe JS runs on a developer machine or CI runner with the permissions of the current user. It is
designed so that its own behaviour is predictable and bounded:

- **No telemetry.** Nothing is sent anywhere unless you enable the AI provider or approve a dependency
  installation.
- **No shell.** Test runners and package managers are started from an executable and an argument array
  (`execa`/`child_process` with `shell: false`). Configuration values are never concatenated into a command
  string.
- **Path containment.** Every file kuwasafe writes (tests, configs, reports, coverage) is resolved against
  the project root and rejected if it escapes it, including via `..`, absolute paths or symlinks.
- **Non-destructive by default.** Existing files are never overwritten; `generate --overwrite` and
  `init --force` are explicit, and `init --force` only replaces files kuwasafe created itself.
- **Explicit installs.** Dependencies are installed only with confirmation, `--yes` or `--install`.
- **Secrets.** The AI API key is read from an environment variable named in the config (default
  `KUWASAFE_AI_API_KEY`). Keys in config files are rejected by the schema. Keys are redacted from error
  messages and only sent over HTTPS (or `http://localhost` for local model servers). When AI is enabled,
  **source code of the files being processed is sent to the configured endpoint**; the CLI asks for
  confirmation (or `--yes`) before doing so.
- **Config files are code.** `kuwasafe.config.ts/js` is executed when loaded. Only run kuwasafe in
  projects you trust, exactly as you would for `vitest.config.ts`.
- **Supply chain.** Releases are published from CI with npm provenance. Run `npm audit signatures` to verify.
- **Security scans.** Static scanners read files only. Dependency lookups send package names and versions
  to OSV, the npm registry and (when enabled) the GitHub Advisory Database, never source code. Secret
  values are redacted in reports.
- **DAST.** Dynamic checks run only against explicitly configured targets. Loopback is allowed; remote hosts
  need `allowRemote` and `--approve-remote`. Only non-destructive GET/HEAD probes are sent.
- **Fixes.** Auto-fix never runs during scan. Applying a patch requires `--yes`. kuwasafe does not rewrite
  authentication or authorization logic. Dependency upgrades run the project's package manager so lockfiles
  are refreshed by that tool, not by hand-editing.
- **Tests are not a sandbox.** `security.remediation.runTestsAfterFix` runs the project's own test script,
  which executes project code with the current user's permissions.

## Out of scope

Vulnerabilities in the test runners, in your project's dependencies, or in code you execute through your own
tests are not kuwasafe vulnerabilities.
