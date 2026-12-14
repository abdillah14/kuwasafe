import { redactSecrets, type Finding } from '@kuwasafe/security-core';

export interface SecurityAiOptions {
  enabled: boolean;
  baseUrl: string;
  apiKeyEnv: string;
  model?: string;
  includeSnippets: boolean;
  maxFindings: number;
  timeoutMs: number;
  maxOutputTokens: number;
  env: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

export interface SecurityAiExplanation {
  findingId: string;
  /** Plain-language explanation. Never a confirmed finding by itself. */
  explanation: string;
  /** Suggested remediation steps; still require human approval before any file change. */
  suggestions: string[];
}

/**
 * Optional AI assistant for explaining findings. Disabled by default. Secrets are redacted. Remote
 * transmission of snippets requires `includeSnippets`. AI output is never treated as a scanner finding.
 */
export async function explainFindingsWithAi(
  findings: readonly Finding[],
  options: SecurityAiOptions,
): Promise<{ explanations: SecurityAiExplanation[]; notes: string[] }> {
  const notes: string[] = [];
  if (!options.enabled) {
    return {
      explanations: [],
      notes: ['AI explanations are disabled (security.ai.enabled is false).'],
    };
  }
  const key = options.env[options.apiKeyEnv];
  if (!key) {
    return {
      explanations: [],
      notes: [`AI skipped: environment variable ${options.apiKeyEnv} is not set.`],
    };
  }
  const selected = findings.slice(0, options.maxFindings);
  if (selected.length === 0) return { explanations: [], notes: ['No findings to explain.'] };

  const payload = selected.map((finding) => ({
    id: finding.id,
    ruleId: finding.ruleId,
    title: finding.title,
    severity: finding.severity,
    kind: finding.kind,
    description: redactSecrets(finding.description),
    remediation: redactSecrets(finding.remediation),
    file: finding.location?.file,
    snippet: options.includeSnippets ? redactSecrets(finding.evidence.snippet ?? '') : undefined,
  }));

  const baseUrl = options.baseUrl.replace(/\/$/, '');
  const isLocal =
    /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(baseUrl) ||
    baseUrl.startsWith('http://127.') ||
    baseUrl.startsWith('http://localhost');
  if (!baseUrl.startsWith('https://') && !isLocal) {
    return {
      explanations: [],
      notes: ['AI skipped: baseUrl must be HTTPS or a localhost endpoint.'],
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);
  const onAbort = (): void => controller.abort();
  options.signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const fetchImpl = options.fetchImpl ?? fetch;
    const response = await fetchImpl(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${key}`,
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: options.model ?? 'gpt-4o-mini',
        temperature: 0.2,
        max_tokens: options.maxOutputTokens,
        messages: [
          {
            role: 'system',
            content:
              'You explain application security findings for developers. Be concise. Never invent new vulnerabilities. Never ask for secrets. Output JSON array of {id, explanation, suggestions: string[]}.',
          },
          {
            role: 'user',
            content: redactSecrets(JSON.stringify(payload)),
          },
        ],
      }),
    });
    if (!response.ok) {
      notes.push(`AI provider returned HTTP ${response.status}.`);
      return { explanations: [], notes };
    }
    const body = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = body.choices?.[0]?.message?.content ?? '[]';
    const parsed = JSON.parse(extractJson(content)) as Array<{
      id?: string;
      explanation?: string;
      suggestions?: string[];
    }>;
    const explanations: SecurityAiExplanation[] = parsed
      .filter((entry) => entry.id && entry.explanation)
      .map((entry) => ({
        findingId: String(entry.id),
        explanation: redactSecrets(String(entry.explanation)),
        suggestions: (entry.suggestions ?? []).map((item) => redactSecrets(String(item))),
      }));
    notes.push(
      'AI explanations are suggestions only; they are not confirmed findings and must not be applied without review.',
    );
    return { explanations, notes };
  } catch (error) {
    notes.push(`AI explanation failed: ${redactSecrets((error as Error).message)}`);
    return { explanations: [], notes };
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onAbort);
  }
}

function extractJson(text: string): string {
  const trimmed = text.trim();
  if (trimmed.startsWith('[')) return trimmed;
  const start = trimmed.indexOf('[');
  const end = trimmed.lastIndexOf(']');
  if (start >= 0 && end > start) return trimmed.slice(start, end + 1);
  return '[]';
}
