import {
  createFinding,
  lineSnippet,
  type Finding,
  type RuleMeta,
  type Scanner,
  type ScannerOutput,
  type ScanContext,
} from '@kuwasafe/security-core';

export const configRules: RuleMeta[] = [
  {
    id: 'config.tls-reject-unauthorized-disabled',
    title: 'TLS certificate validation disabled',
    version: '1.0.0',
    scanner: 'configuration',
    category: 'configuration',
    severity: 'high',
    confidence: 'high',
    kind: 'configuration',
    cwe: ['CWE-295'],
    owasp: ['A02:2021', 'A05:2021'],
    owaspApi: [],
    description: 'NODE_TLS_REJECT_UNAUTHORIZED is set to 0.',
    impact: 'Man-in-the-middle attacks against outbound HTTPS are not detected.',
    remediation: 'Remove the override and fix certificate trust properly.',
    references: [],
    fix: 'manual',
    limitations: [],
  },
  {
    id: 'config.cors-origin-star',
    title: 'CORS allows any origin',
    version: '1.0.0',
    scanner: 'configuration',
    category: 'cors',
    severity: 'medium',
    confidence: 'high',
    kind: 'configuration',
    cwe: ['CWE-942'],
    owasp: ['A05:2021'],
    owaspApi: ['API8:2023'],
    description: 'cors is configured with origin: true or origin: "*".',
    impact:
      'Any website can make credentialed or anonymous cross-origin requests to the API, depending on other options.',
    remediation: 'Allowlist specific origins instead of reflecting or starring all origins.',
    references: [],
    fix: 'suggested',
    limitations: [],
  },
  {
    id: 'config.cookie-insecure',
    title: 'Insecure cookie or session options in source',
    version: '1.0.0',
    scanner: 'configuration',
    category: 'cookies',
    severity: 'medium',
    confidence: 'medium',
    kind: 'configuration',
    cwe: ['CWE-614'],
    owasp: ['A05:2021'],
    owaspApi: [],
    description:
      'Cookie or session options disable Secure/HttpOnly or use SameSite=None without Secure.',
    impact: 'Session cookies may leak on HTTP or to scripts.',
    remediation: 'Set secure: true, httpOnly: true and an explicit SameSite in production.',
    references: [],
    fix: 'suggested',
    limitations: ['Heuristic on source literals; runtime config may differ.'],
  },
  {
    id: 'config.debug-exposure',
    title: 'Debug mode enabled in configuration',
    version: '1.0.0',
    scanner: 'configuration',
    category: 'configuration',
    severity: 'low',
    confidence: 'medium',
    kind: 'configuration',
    cwe: ['CWE-489'],
    owasp: ['A05:2021'],
    owaspApi: [],
    description: 'Debug or development mode appears forced on in configuration.',
    impact: 'Verbose errors and development middleware may ship to production.',
    remediation: 'Drive debug flags from NODE_ENV and keep them off in production.',
    references: [],
    fix: 'manual',
    limitations: [],
  },
  {
    id: 'config.cors-credentials-star',
    title: 'CORS reflects any origin with credentials',
    version: '1.1.0',
    scanner: 'configuration',
    category: 'cors',
    severity: 'high',
    confidence: 'high',
    kind: 'configuration',
    cwe: ['CWE-942'],
    owasp: ['A05:2021'],
    owaspApi: ['API8:2023'],
    description: 'cors is configured with credentials: true together with origin: true or "*".',
    impact: 'A malicious site can make credentialed requests and read the responses.',
    remediation: 'Allowlist exact origins when credentials are enabled.',
    references: [],
    fix: 'suggested',
    limitations: [],
  },
];

function rule(id: string): RuleMeta {
  return configRules.find((entry) => entry.id === id)!;
}

function scanText(file: string, text: string): Finding[] {
  const findings: Finding[] = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((content, index) => {
    const line = index + 1;
    const add = (id: string, key: string): void => {
      findings.push(
        createFinding({
          rule: rule(id),
          location: { file, line, column: 1 },
          evidence: { snippet: lineSnippet(text, line) },
          key: `${file}|${key}|${line}`,
        }),
      );
    };
    if (/NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0['"]?/.test(content)) {
      add('config.tls-reject-unauthorized-disabled', 'tls');
    }
    if (/origin\s*:\s*(?:true|['"]\*['"])/.test(content) && /cors/i.test(text)) {
      add('config.cors-origin-star', 'cors');
      if (/credentials\s*:\s*true/.test(text)) add('config.cors-credentials-star', 'cors-cred');
    }
    if (
      /(secure\s*:\s*false|httpOnly\s*:\s*false|sameSite\s*:\s*['"]none['"])/i.test(content) &&
      /(cookie|session)/i.test(text)
    ) {
      add('config.cookie-insecure', 'cookie');
    }
    if (
      /(DEBUG\s*=\s*['"]?true['"]?|app\.set\(\s*['"]env['"]\s*,\s*['"]development['"])/.test(
        content,
      )
    ) {
      add('config.debug-exposure', 'debug');
    }
  });
  return findings;
}

export function createConfigScanner(): Scanner {
  return {
    id: 'configuration',
    title: 'Configuration security',
    async run(context: ScanContext): Promise<ScannerOutput> {
      const findings: Finding[] = [];
      const files = context.files.filter(
        (file) =>
          /\.(?:[cm]?[jt]sx?|json|ya?ml|env(?:\..+)?)$/.test(file) ||
          file.endsWith('Dockerfile') ||
          file.includes('config'),
      );
      for (const file of files) {
        const text = await context.files.read(file);
        if (text) findings.push(...scanText(file, text));
      }
      return { findings, notes: [], stats: { files: files.length } };
    },
  };
}
