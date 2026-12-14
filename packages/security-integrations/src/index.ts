import path from 'node:path';
import type { CommandExecutor, ProjectFileSystem } from '@kuwasafe/core';
import {
  createFinding,
  type Finding,
  type IntelligenceStatus,
  type RuleMeta,
  type Scanner,
  type ScannerOutput,
  type ScanContext,
} from '@kuwasafe/security-core';
import { assertAuthorizedTarget } from '@kuwasafe/security-dast';

const importRule = (id: string, title: string, scanner: RuleMeta['scanner']): RuleMeta => ({
  id,
  title,
  version: '1.1.0',
  scanner,
  category: 'supply-chain',
  severity: 'medium',
  confidence: 'medium',
  kind: 'potential',
  cwe: [],
  owasp: [],
  owaspApi: [],
  description: title,
  impact: "Imported from an optional third-party tool; treat according to that tool's confidence.",
  remediation: 'Review the original tool finding and remediate in the source.',
  references: [],
  fix: 'manual',
  limitations: ['Normalized from a third-party report; kuwasafe did not re-validate the claim.'],
});

export const integrationRules: RuleMeta[] = [
  importRule('integrations.semgrep', 'Semgrep finding', 'integrations'),
  importRule('integrations.gitleaks', 'Gitleaks secret finding', 'integrations'),
  importRule('integrations.zap', 'OWASP ZAP finding', 'integrations'),
];

async function which(
  exec: CommandExecutor,
  command: string,
  cwd: string,
  signal?: AbortSignal,
): Promise<boolean> {
  try {
    const probe = process.platform === 'win32' ? 'where' : 'which';
    const result = await exec({
      command: probe,
      args: [command],
      cwd,
      stdio: 'pipe',
      timeoutMs: 10_000,
      ...(signal ? { signal } : {}),
    });
    return result.exitCode === 0;
  } catch {
    return false;
  }
}

async function firstOnPath(
  exec: CommandExecutor,
  commands: string[],
  cwd: string,
  signal?: AbortSignal,
): Promise<string | undefined> {
  for (const command of commands) {
    if (await which(exec, command, cwd, signal)) return command;
  }
  return undefined;
}

/**
 * Optional integrations. Tools are never required npm dependencies. When autoDetect is true, a tool
 * found on PATH is run. Missing tools never fail the scan and never invent findings.
 */
export function createIntegrationsScanner(): Scanner {
  return {
    id: 'integrations',
    title: 'Optional security tool integrations',
    async run(context: ScanContext): Promise<ScannerOutput> {
      const findings: Finding[] = [];
      const notes: string[] = [];
      const intelligence: IntelligenceStatus[] = [];
      const { integrations } = context.config;
      const autoDetect = integrations.autoDetect !== false;
      const offline = context.options.online === false;

      const semgrepWanted = integrations.semgrep.enabled || autoDetect;
      if (semgrepWanted) {
        const installed = await which(context.exec, 'semgrep', context.rootDir, context.signal);
        if (!installed) {
          intelligence.push({
            source: 'semgrep',
            queried: false,
            detail: integrations.semgrep.enabled
              ? 'semgrep is not installed on PATH. Install it and re-run, or disable security.integrations.semgrep.'
              : 'semgrep not on PATH (autoDetect)',
          });
        } else if (
          offline &&
          (integrations.semgrep.configs.length === 0 ||
            integrations.semgrep.configs.every(
              (entry) => entry.startsWith('p/') || entry.startsWith('r/'),
            ))
        ) {
          intelligence.push({
            source: 'semgrep',
            queried: false,
            detail: 'offline mode skips Semgrep registry configs',
          });
        } else {
          const configs =
            integrations.semgrep.configs.length > 0
              ? integrations.semgrep.configs
              : ['p/security-audit'];
          const args = [
            '--json',
            '--quiet',
            ...configs.flatMap((entry) => ['--config', entry]),
            '.',
          ];
          try {
            const result = await context.exec({
              command: 'semgrep',
              args,
              cwd: context.rootDir,
              stdio: 'pipe',
              timeoutMs: 300_000,
              ...(context.signal ? { signal: context.signal } : {}),
            });
            findings.push(...parseSemgrep(result.stdout));
            intelligence.push({
              source: 'semgrep',
              queried: true,
              detail: `exit ${result.exitCode}`,
            });
          } catch (error) {
            intelligence.push({
              source: 'semgrep',
              queried: false,
              detail: (error as Error).message,
            });
          }
        }
      } else {
        intelligence.push({ source: 'semgrep', queried: false, detail: 'disabled' });
      }

      const gitleaksWanted = integrations.gitleaks.enabled || autoDetect;
      if (gitleaksWanted) {
        const installed = await which(context.exec, 'gitleaks', context.rootDir, context.signal);
        if (!installed) {
          intelligence.push({
            source: 'gitleaks',
            queried: false,
            detail: integrations.gitleaks.enabled
              ? 'gitleaks is not installed on PATH.'
              : 'gitleaks not on PATH (autoDetect)',
          });
        } else {
          const reportRel = '.kuwasafe/security/gitleaks.json';
          const reportAbs = path.join(context.rootDir, reportRel);
          try {
            const result = await context.exec({
              command: 'gitleaks',
              args: [
                'detect',
                '--no-banner',
                '--report-format',
                'json',
                '--report-path',
                reportAbs,
                '--source',
                '.',
              ],
              cwd: context.rootDir,
              stdio: 'pipe',
              timeoutMs: 300_000,
              ...(context.signal ? { signal: context.signal } : {}),
            });
            const fromFile = await context.fs.readFileIfExists(reportAbs);
            findings.push(...parseGitleaks(fromFile ?? result.stdout));
            intelligence.push({
              source: 'gitleaks',
              queried: true,
              detail: `exit ${result.exitCode}`,
            });
          } catch (error) {
            intelligence.push({
              source: 'gitleaks',
              queried: false,
              detail: (error as Error).message,
            });
          }
        }
      } else {
        intelligence.push({ source: 'gitleaks', queried: false, detail: 'disabled' });
      }

      if (integrations.zap.reportFile) {
        const imported = await importZapReport(
          context.fs,
          context.rootDir,
          integrations.zap.reportFile,
        );
        findings.push(...imported.findings);
        notes.push(...imported.notes);
        intelligence.push({
          source: 'zap',
          queried: imported.findings.length > 0,
          detail: imported.notes.join('; ') || 'imported',
        });
      }

      const zapWanted =
        integrations.zap.runBaseline ||
        (autoDetect && context.config.dast.enabled && context.config.dast.targets.length > 0);
      if (zapWanted) {
        if (!context.config.dast.enabled || context.config.dast.targets.length === 0) {
          intelligence.push({
            source: 'zap',
            queried: false,
            detail: 'ZAP baseline requires security.dast.enabled and authorized targets',
          });
        } else {
          const zap = await firstOnPath(
            context.exec,
            ['zap-baseline.py', 'zap-baseline', 'zap.sh', 'zap.bat'],
            context.rootDir,
            context.signal,
          );
          if (!zap) {
            intelligence.push({
              source: 'zap',
              queried: false,
              detail: 'OWASP ZAP is not installed on PATH. Baseline was not started.',
            });
          } else {
            for (const target of context.config.dast.targets) {
              try {
                assertAuthorizedTarget(target, {
                  allowRemote: context.config.dast.allowRemote,
                  approvedHosts: context.options.approvedRemoteHosts ?? [],
                });
              } catch (error) {
                notes.push(`ZAP skipped for ${target}: ${(error as Error).message}`);
                continue;
              }
              const reportRel = `.kuwasafe/security/zap-baseline.json`;
              const reportAbs = path.join(context.rootDir, reportRel);
              try {
                const args =
                  zap === 'zap-baseline.py' || zap === 'zap-baseline'
                    ? ['-t', target, '-J', reportAbs, '-I']
                    : ['-cmd', '-quickurl', target, '-quickout', reportAbs];
                const result = await context.exec({
                  command: zap,
                  args,
                  cwd: context.rootDir,
                  stdio: 'pipe',
                  timeoutMs: 300_000,
                  ...(context.signal ? { signal: context.signal } : {}),
                });
                const imported = await importZapReport(context.fs, context.rootDir, reportRel);
                findings.push(...imported.findings);
                notes.push(...imported.notes);
                intelligence.push({
                  source: 'zap',
                  queried: true,
                  detail: `baseline ${zap} exit ${result.exitCode}`,
                });
              } catch (error) {
                intelligence.push({
                  source: 'zap',
                  queried: false,
                  detail: (error as Error).message,
                });
              }
            }
          }
        }
      } else if (!integrations.zap.reportFile) {
        intelligence.push({
          source: 'zap',
          queried: false,
          detail: 'no reportFile configured and baseline not requested',
        });
      }

      return { findings, notes, intelligence };
    },
  };
}

function parseSemgrep(stdout: string): Finding[] {
  try {
    const parsed = JSON.parse(stdout) as {
      results?: Array<{
        check_id?: string;
        path?: string;
        start?: { line?: number; col?: number };
        extra?: { message?: string; severity?: string };
      }>;
    };
    return (parsed.results ?? []).map((entry, index) =>
      createFinding({
        rule: integrationRules[0]!,
        engine: 'semgrep',
        externalId: entry.check_id,
        title: entry.extra?.message ?? entry.check_id ?? 'Semgrep finding',
        description: entry.extra?.message ?? 'Finding imported from Semgrep.',
        key: `${entry.check_id}|${entry.path}|${entry.start?.line}|${index}`,
        location: entry.path
          ? {
              file: entry.path.replace(/\\/g, '/'),
              line: entry.start?.line ?? 1,
              column: entry.start?.col ?? 1,
            }
          : undefined,
        severity:
          entry.extra?.severity === 'ERROR'
            ? 'high'
            : entry.extra?.severity === 'WARNING'
              ? 'medium'
              : 'low',
      }),
    );
  } catch {
    return [];
  }
}

function parseGitleaks(stdout: string): Finding[] {
  try {
    const parsed = JSON.parse(stdout) as Array<{
      RuleID?: string;
      File?: string;
      StartLine?: number;
      Description?: string;
    }>;
    if (!Array.isArray(parsed)) return [];
    return parsed.map((entry, index) =>
      createFinding({
        rule: integrationRules[1]!,
        engine: 'gitleaks',
        externalId: entry.RuleID,
        kind: 'confirmed',
        severity: 'high',
        title: entry.Description ?? entry.RuleID ?? 'Secret detected by Gitleaks',
        description:
          entry.Description ?? 'Secret finding imported from Gitleaks (value not included).',
        key: `${entry.RuleID}|${entry.File}|${entry.StartLine}|${index}`,
        location: entry.File
          ? { file: entry.File.replace(/\\/g, '/'), line: entry.StartLine ?? 1, column: 1 }
          : undefined,
      }),
    );
  } catch {
    return [];
  }
}

async function importZapReport(
  fs: ProjectFileSystem,
  rootDir: string,
  relative: string,
): Promise<{ findings: Finding[]; notes: string[] }> {
  const text = await fs.readFileIfExists(path.join(rootDir, relative));
  if (text === undefined) {
    return { findings: [], notes: [`ZAP report not found: ${relative}`] };
  }
  try {
    const parsed = JSON.parse(text) as {
      site?: Array<{
        alerts?: Array<{
          pluginid?: string;
          alert?: string;
          riskcode?: string;
          desc?: string;
          instances?: Array<{ uri?: string }>;
        }>;
      }>;
    };
    const findings: Finding[] = [];
    for (const site of parsed.site ?? []) {
      for (const alert of site.alerts ?? []) {
        const risk = Number(alert.riskcode ?? 0);
        findings.push(
          createFinding({
            rule: integrationRules[2]!,
            engine: 'zap',
            externalId: alert.pluginid,
            title: alert.alert ?? 'ZAP alert',
            description: (
              alert.desc ??
              alert.alert ??
              'Finding imported from an OWASP ZAP JSON report.'
            )
              .replace(/<[^>]+>/g, ' ')
              .trim(),
            key: `${alert.pluginid}|${alert.alert}|${alert.instances?.[0]?.uri ?? ''}`,
            severity: risk >= 3 ? 'high' : risk === 2 ? 'medium' : risk === 1 ? 'low' : 'info',
            evidence: {
              details: { uri: alert.instances?.[0]?.uri ?? '' },
            },
          }),
        );
      }
    }
    return { findings, notes: [`Imported ${findings.length} alert(s) from ${relative}.`] };
  } catch {
    return { findings: [], notes: [`ZAP report is not valid JSON: ${relative}`] };
  }
}
