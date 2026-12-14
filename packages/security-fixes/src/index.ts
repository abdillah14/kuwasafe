import path from 'node:path';
import { SafeWriter, type CommandExecutor, type ProjectFileSystem } from '@kuwasafe/core';
import type { Finding, ScanResult } from '@kuwasafe/security-core';
import { analyzeFile } from '@kuwasafe/security-sast';
import { detectSqlDialect, parameterizeSql } from './sql.js';

export interface FixPlan {
  findingId: string;
  ruleId: string;
  title: string;
  mode: 'explain' | 'suggest' | 'auto';
  explanation: string;
  /** Unified diff preview; empty when only an explanation is available. */
  diff: string;
  breakingChanges: string[];
  /** Relative file that would be changed. */
  file?: string;
  /** Full file contents after the fix, when a concrete patch exists. */
  nextContent?: string;
  /** Package-manager command that upgrades a dependency and refreshes the lockfile. */
  command?: { command: string; args: string[] };
  supported: boolean;
}

export interface PlanFixOptions {
  packageManager?: 'npm' | 'pnpm' | 'yarn';
  dependencies?: ReadonlyMap<string, string> | Record<string, string>;
}

export interface ApplyFixResult {
  plan: FixPlan;
  applied: boolean;
  rolledBack: boolean;
  verification: 'verified' | 'partially-verified' | 'unresolved' | 'unverified';
  detail: string;
}

const WEAK_HASH = /createHash\(\s*['"]md5['"]\s*\)/g;
const WEAK_SHA1 = /createHash\(\s*['"]sha1['"]\s*\)/g;
const MATH_RANDOM_TOKEN = /Math\.random\(\)/g;
const PACKAGE_NAME = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/i;
const PACKAGE_VERSION = /^[0-9A-Za-z.+~-]+$/;

function hasDep(options: PlanFixOptions, name: string): boolean {
  const deps = options.dependencies;
  if (!deps) return false;
  return deps instanceof Map ? deps.has(name) : name in deps;
}

function explain(finding: Finding): string {
  return `${finding.description}\n\nWhy it matters: ${finding.impact}\n\nRecommended fix: ${finding.remediation}`;
}

/**
 * Builds a remediation plan for a finding. Only a small set of mechanical fixes are auto-capable;
 * everything else is explain/suggest so authentication logic is never rewritten blindly.
 */
export function planFix(
  finding: Finding,
  fileContent?: string,
  options: PlanFixOptions = {},
): FixPlan {
  const base = {
    findingId: finding.id,
    ruleId: finding.ruleId,
    title: finding.title,
    explanation: explain(finding),
    breakingChanges: [] as string[],
    supported: false,
    diff: '',
  };

  if (finding.ruleId === 'sast.weak-crypto' && fileContent && finding.location?.file) {
    if (/createHash\(\s*['"]md5['"]\s*\)/.test(fileContent)) {
      const next = fileContent.replace(WEAK_HASH, "createHash('sha256')");
      return {
        ...base,
        mode: 'auto',
        supported: true,
        file: finding.location.file,
        nextContent: next,
        diff: unifiedDiff(finding.location.file, fileContent, next),
        breakingChanges: [
          'Checksums or stored hashes produced with md5 will no longer match sha256 digests.',
        ],
        explanation: `${base.explanation}\n\nProposed change: replace createHash('md5') with createHash('sha256').`,
      };
    }
    if (/createHash\(\s*['"]sha1['"]\s*\)/.test(fileContent)) {
      const next = fileContent.replace(WEAK_SHA1, "createHash('sha256')");
      return {
        ...base,
        mode: 'auto',
        supported: true,
        file: finding.location.file,
        nextContent: next,
        diff: unifiedDiff(finding.location.file, fileContent, next),
        breakingChanges: [
          'Checksums or stored hashes produced with sha1 will no longer match sha256 digests.',
        ],
        explanation: `${base.explanation}\n\nProposed change: replace createHash('sha1') with createHash('sha256').`,
      };
    }
    if (
      /Math\.random\(\)/.test(fileContent) &&
      /token|secret|password|session/i.test(fileContent)
    ) {
      const next = fileContent.replace(
        MATH_RANDOM_TOKEN,
        '(Number.parseInt(require("node:crypto").randomBytes(4).toString("hex"), 16) / 0x100000000)',
      );
      // Prefer a clearer replacement when the call is assigned to a token-like identifier.
      const cleaner = fileContent.replace(
        /Math\.random\(\)/g,
        'require("node:crypto").randomBytes(16).toString("hex")',
      );
      const chosen = /toString\(36\)|token\s*=/.test(fileContent) ? cleaner : next;
      return {
        ...base,
        mode: 'auto',
        supported: true,
        file: finding.location.file,
        nextContent: chosen,
        diff: unifiedDiff(finding.location.file, fileContent, chosen),
        breakingChanges: [
          'Token format changes from a float to a hex string; callers that expect a number must be updated.',
        ],
        explanation: `${base.explanation}\n\nProposed change: replace Math.random() used for a token with crypto.randomBytes.`,
      };
    }
  }

  if (finding.ruleId === 'config.cookie-insecure' && fileContent && finding.location?.file) {
    let next = fileContent;
    next = next.replace(/secure\s*:\s*false/g, 'secure: true');
    next = next.replace(/httpOnly\s*:\s*false/g, 'httpOnly: true');
    if (next !== fileContent) {
      return {
        ...base,
        mode: 'auto',
        supported: true,
        file: finding.location.file,
        nextContent: next,
        diff: unifiedDiff(finding.location.file, fileContent, next),
        breakingChanges: [
          'Cookies marked Secure are not sent on plain HTTP. Local HTTP development may need a separate config.',
        ],
        explanation: `${base.explanation}\n\nProposed change: set secure: true and httpOnly: true on cookie options.`,
      };
    }
  }

  if (finding.ruleId === 'sast.unbounded-body' && fileContent && finding.location?.file) {
    const next = fileContent
      .replace(/express\.json\(\s*\)/g, "express.json({ limit: '100kb' })")
      .replace(
        /express\.urlencoded\(\s*\)/g,
        "express.urlencoded({ extended: true, limit: '100kb' })",
      )
      .replace(/bodyParser\.json\(\s*\)/g, "bodyParser.json({ limit: '100kb' })")
      .replace(
        /bodyParser\.urlencoded\(\s*\)/g,
        "bodyParser.urlencoded({ extended: true, limit: '100kb' })",
      );
    if (next !== fileContent) {
      return {
        ...base,
        mode: 'auto',
        supported: true,
        file: finding.location.file,
        nextContent: next,
        diff: unifiedDiff(finding.location.file, fileContent, next),
        breakingChanges: ['Requests larger than 100kb will be rejected.'],
        explanation: `${base.explanation}\n\nProposed change: add a 100kb body size limit.`,
      };
    }
  }

  if (finding.ruleId === 'sast.sql-concat' && fileContent && finding.location?.file) {
    const dialect = detectSqlDialect(fileContent);
    const next = parameterizeSql(finding.location.file, fileContent, dialect);
    if (next) {
      return {
        ...base,
        mode: 'auto',
        supported: true,
        file: finding.location.file,
        nextContent: next,
        diff: unifiedDiff(finding.location.file, fileContent, next),
        breakingChanges: [
          `Query placeholders use ${dialect === 'pg' ? '$1-style' : '?-style'} bound parameters for the detected driver.`,
        ],
        explanation: `${base.explanation}\n\nProposed change: replace concatenated SQL with a parameterized query and a values array.`,
      };
    }
    return {
      ...base,
      mode: 'suggest',
      supported: true,
      file: finding.location.file,
      diff: '',
      explanation: `${base.explanation}\n\nkuwasafe could not rewrite this query automatically: either the database driver is not identifiable (pg uses $1, mysql2/sqlite use ?) or a dynamic fragment is not a simple identifier or property access. Parameterize the query and re-run security verify.`,
    };
  }

  if (finding.ruleId === 'auth.cookie-samesite' && fileContent && finding.location?.file) {
    const next = fileContent.replace(/cookie\s*:\s*\{([^}]*)\}/g, (full, inner: string) =>
      /sameSite/.test(inner)
        ? full
        : `cookie: {${inner}${inner.trim() ? ', ' : ''}sameSite: 'lax' }`,
    );
    if (next !== fileContent) {
      return {
        ...base,
        mode: 'auto',
        supported: true,
        file: finding.location.file,
        nextContent: next,
        diff: unifiedDiff(finding.location.file, fileContent, next),
        breakingChanges: [
          'Cross-site POST requests will no longer send cookies marked SameSite=lax.',
        ],
        explanation: `${base.explanation}\n\nProposed change: add sameSite: 'lax' to cookie options.`,
      };
    }
  }

  if (finding.ruleId === 'auth.missing-helmet' && fileContent && finding.location?.file) {
    if (!hasDep(options, 'helmet')) {
      return {
        ...base,
        mode: 'suggest',
        supported: true,
        explanation: `${base.explanation}\n\nInstall helmet and call app.use(helmet()). kuwasafe will not insert the middleware until helmet is a declared dependency.`,
      };
    }
    let next = fileContent;
    if (!/from ['"]helmet['"]|require\(['"]helmet['"]\)/.test(next)) {
      next = next.includes('import ')
        ? `import helmet from 'helmet';\n${next}`
        : `const helmet = require('helmet');\n${next}`;
    }
    if (!/\bhelmet\s*\(/.test(next)) {
      next = next.replace(
        /(const|let|var)\s+(\w+)\s*=\s*express\s*\(\s*\)\s*;?/,
        (_full, kind: string, name: string) =>
          `${kind} ${name} = express();\n${name}.use(helmet());`,
      );
    }
    if (next !== fileContent) {
      return {
        ...base,
        mode: 'auto',
        supported: true,
        file: finding.location.file,
        nextContent: next,
        diff: unifiedDiff(finding.location.file, fileContent, next),
        breakingChanges: ['Helmet default headers are added; a custom CSP still needs review.'],
        explanation: `${base.explanation}\n\nProposed change: import helmet and register helmet() on the Express app.`,
      };
    }
  }

  if (
    (finding.ruleId === 'deps.known-vuln' || finding.ruleId === 'deps.malicious') &&
    finding.package
  ) {
    const name = finding.package.name;
    const version = finding.package.fixedIn?.[0];
    const manager = options.packageManager ?? 'npm';
    if (!PACKAGE_NAME.test(name) || (version && !PACKAGE_VERSION.test(version))) {
      return {
        ...base,
        mode: 'explain',
        supported: false,
        explanation: `${base.explanation}\n\nThe package name or version is not a safe package-manager argument, so kuwasafe will not run an upgrade.`,
      };
    }
    const uninstall = finding.ruleId === 'deps.malicious' || !version;
    const args =
      manager === 'pnpm'
        ? uninstall
          ? ['remove', name]
          : ['add', `${name}@${version}`]
        : manager === 'yarn'
          ? uninstall
            ? ['remove', name]
            : ['add', `${name}@${version}`]
          : uninstall
            ? ['uninstall', name]
            : ['install', `${name}@${version}`, '--save'];
    return {
      ...base,
      mode: 'auto',
      supported: true,
      command: { command: manager, args },
      diff: version
        ? `--- package.json\n+++ package.json\n- "${name}": "${finding.package.version}"\n+ "${name}": "${version}"\n`
        : `--- package.json\n+++ package.json\n- "${name}"\n`,
      breakingChanges: [
        'Dependency upgrades can change APIs; run the project tests after installing.',
        'The package manager updates package.json and the lockfile. kuwasafe does not hand-edit lockfiles.',
      ],
      explanation: uninstall
        ? `${base.explanation}\n\nProposed change: run \`${manager} ${args.join(' ')}\` to remove the package and refresh the lockfile.`
        : `${base.explanation}\n\nProposed change: run \`${manager} ${args.join(' ')}\` so the package manager upgrades the dependency and rewrites the lockfile.`,
    };
  }

  if (finding.fix.availability === 'none') {
    return { ...base, mode: 'explain', supported: false };
  }
  return {
    ...base,
    mode: finding.fix.availability === 'auto' ? 'suggest' : 'explain',
    supported: false,
    explanation: `${base.explanation}\n\nNo automatic patch is available for this rule yet. Apply the remediation manually and re-run kuwasafe security verify.`,
  };
}

export function planFixes(
  result: ScanResult,
  files: Map<string, string>,
  options: PlanFixOptions = {},
): FixPlan[] {
  return result.findings.map((finding) =>
    planFix(
      finding,
      finding.location?.file ? files.get(finding.location.file) : undefined,
      options,
    ),
  );
}

export async function detectPackageManager(
  fs: ProjectFileSystem,
  rootDir: string,
): Promise<'npm' | 'pnpm' | 'yarn'> {
  if (await fs.exists(path.join(rootDir, 'pnpm-lock.yaml'))) return 'pnpm';
  if (await fs.exists(path.join(rootDir, 'yarn.lock'))) return 'yarn';
  return 'npm';
}

/**
 * Applies a previously reviewed auto-fix. Requires explicit approval from the caller. Writes through
 * SafeWriter so paths cannot escape the project. Does not claim verification by itself — call verifyFix.
 */
export async function applyFix(options: {
  rootDir: string;
  fs: ProjectFileSystem;
  plan: FixPlan;
  approved: boolean;
  dryRun?: boolean;
  exec?: CommandExecutor;
  signal?: AbortSignal;
}): Promise<ApplyFixResult> {
  if (!options.approved) {
    return {
      plan: options.plan,
      applied: false,
      rolledBack: false,
      verification: 'unverified',
      detail: 'Refused: fixes require explicit approval (--yes) and never run during scan.',
    };
  }
  if (options.plan.supported && options.plan.mode === 'auto' && options.plan.command) {
    if (options.dryRun) {
      return {
        plan: options.plan,
        applied: false,
        rolledBack: false,
        verification: 'unverified',
        detail: `Dry run: would execute ${options.plan.command.command} ${options.plan.command.args.join(' ')}`,
      };
    }
    if (!options.exec) {
      return {
        plan: options.plan,
        applied: false,
        rolledBack: false,
        verification: 'unresolved',
        detail: 'No command executor is available to run the package manager.',
      };
    }
    const result = await options.exec({
      command: options.plan.command.command,
      args: options.plan.command.args,
      cwd: options.rootDir,
      stdio: 'pipe',
      timeoutMs: 180_000,
      ...(options.signal ? { signal: options.signal } : {}),
    });
    if (result.exitCode !== 0) {
      return {
        plan: options.plan,
        applied: false,
        rolledBack: false,
        verification: 'unresolved',
        detail: `Package manager exited ${result.exitCode}. Lockfile was not rewritten by kuwasafe.`,
      };
    }
    return {
      plan: options.plan,
      applied: true,
      rolledBack: false,
      verification: 'partially-verified',
      detail:
        'Package manager finished. Re-run kuwasafe security dependencies to confirm the advisory is gone.',
    };
  }
  if (
    !options.plan.supported ||
    options.plan.mode !== 'auto' ||
    !options.plan.file ||
    !options.plan.nextContent
  ) {
    return {
      plan: options.plan,
      applied: false,
      rolledBack: false,
      verification: 'unresolved',
      detail: 'No auto-applicable patch for this finding.',
    };
  }
  if (options.dryRun) {
    return {
      plan: options.plan,
      applied: false,
      rolledBack: false,
      verification: 'unverified',
      detail: 'Dry run: patch not written.',
    };
  }
  const writer = new SafeWriter({ rootDir: options.rootDir, fs: options.fs });
  const absolute = path.join(options.rootDir, options.plan.file);
  const previous = await options.fs.readFileIfExists(absolute);
  const written = await writer.write(options.plan.file, options.plan.nextContent, {
    overwrite: true,
  });
  if (written.status === 'skipped-exists') {
    return {
      plan: options.plan,
      applied: false,
      rolledBack: false,
      verification: 'unresolved',
      detail: 'Refused to overwrite the existing file.',
    };
  }
  return {
    plan: options.plan,
    applied: true,
    rolledBack: false,
    verification: 'unverified',
    detail:
      previous === undefined
        ? 'File created.'
        : 'File updated. Re-run the matching security rule to verify.',
  };
}

export async function rollbackFix(options: {
  rootDir: string;
  fs: ProjectFileSystem;
  file: string;
  previousContent: string;
}): Promise<void> {
  const writer = new SafeWriter({ rootDir: options.rootDir, fs: options.fs });
  await writer.write(options.file, options.previousContent, { overwrite: true });
}

/** Re-runs the matching SAST rule on the patched file. A patch is not verified until this check passes. */
export function verifyFix(plan: FixPlan, nextContent: string): ApplyFixResult['verification'] {
  if (!plan.file || !plan.supported) return 'unresolved';
  const remaining = analyzeFile(plan.file, nextContent).filter(
    (finding) => finding.ruleId === plan.ruleId,
  );
  return remaining.length === 0 ? 'verified' : 'unresolved';
}

export async function runProjectTests(options: {
  rootDir: string;
  fs: ProjectFileSystem;
  exec: CommandExecutor;
  signal?: AbortSignal;
}): Promise<{ ok: boolean; detail: string }> {
  const manifest = await options.fs.readFileIfExists(path.join(options.rootDir, 'package.json'));
  if (!manifest) return { ok: true, detail: 'No package.json; tests were not run.' };
  let scripts: Record<string, string>;
  try {
    scripts = (JSON.parse(manifest) as { scripts?: Record<string, string> }).scripts ?? {};
  } catch {
    return { ok: true, detail: 'package.json could not be parsed; tests were not run.' };
  }
  if (!scripts['test'])
    return { ok: true, detail: 'No test script; verification is limited to the security rule.' };
  const result = await options.exec({
    command: 'npm',
    args: ['test', '--silent'],
    cwd: options.rootDir,
    stdio: 'pipe',
    timeoutMs: 120_000,
    ...(options.signal ? { signal: options.signal } : {}),
  });
  if (result.exitCode === 0) return { ok: true, detail: 'Project tests passed after the fix.' };
  return {
    ok: false,
    detail: `Project tests failed after the fix (exit ${result.exitCode}). The original file should be restored.`,
  };
}

function unifiedDiff(file: string, before: string, after: string): string {
  if (before === after) return '';
  const a = before.split(/\r?\n/);
  const b = after.split(/\r?\n/);
  const lines = [`--- a/${file}`, `+++ b/${file}`];
  const max = Math.max(a.length, b.length);
  for (let i = 0; i < max; i += 1) {
    if (a[i] === b[i]) continue;
    if (a[i] !== undefined) lines.push(`-${a[i]}`);
    if (b[i] !== undefined) lines.push(`+${b[i]}`);
  }
  return `${lines.join('\n')}\n`;
}

export { WEAK_HASH, WEAK_SHA1, MATH_RANDOM_TOKEN };
export { detectSqlDialect, parameterizeSql } from './sql.js';
