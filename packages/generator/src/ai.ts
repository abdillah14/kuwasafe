import type { KuwasafeConfig } from '@kuwasafe/config';
import { GenerationError, UsageError } from '@kuwasafe/core';

export interface AiRequest {
  sourcePath: string;
  source: string;
  /** The deterministic scaffold the model should improve on. */
  scaffold: string;
  runner: string;
  framework: string;
  language: 'ts' | 'js';
  importPath: string;
}

/** Provider contract. Implementations must never log or persist credentials. */
export interface AiProvider {
  readonly name: string;
  complete(request: AiRequest, signal?: AbortSignal): Promise<string>;
}

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
}>;

export interface OpenAiCompatibleOptions {
  baseUrl: string;
  model: string;
  apiKey: string;
  maxOutputTokens: number;
  timeoutMs: number;
  fetch?: FetchLike;
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/** API keys may only be sent over TLS (or to a local server such as Ollama). */
export function assertSafeEndpoint(baseUrl: string): URL {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new UsageError(`Invalid AI endpoint URL: ${baseUrl}`);
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname))) {
    throw new UsageError(
      `Refusing to send an API key over an insecure connection to ${url.origin}.`,
      {
        hint: 'Use an https:// endpoint, or http://localhost for a local model server.',
      },
    );
  }
  if (url.username || url.password) {
    throw new UsageError(
      'AI endpoint URLs must not contain credentials. Use the API key environment variable.',
    );
  }
  return url;
}

function redact(text: string, secret: string): string {
  return secret.length > 0 ? text.split(secret).join('***') : text;
}

const SYSTEM_PROMPT = [
  'You write precise, maintainable unit tests for JavaScript and TypeScript projects.',
  'Return ONLY the complete test file source code, with no markdown fences and no explanations.',
  'Rules: keep the existing imports and import paths; do not add network calls; do not read or write real files;',
  'mock external dependencies; assert concrete behaviour inferred from the source; never write assertions that are always true;',
  'keep `it.todo` for behaviour you cannot determine from the source.',
].join(' ');

export function buildPrompt(request: AiRequest): string {
  return [
    `Framework: ${request.framework}. Test runner: ${request.runner}. Language: ${request.language}.`,
    `Source file: ${request.sourcePath} (import it from '${request.importPath}').`,
    '',
    '--- SOURCE ---',
    request.source,
    '--- EXISTING SCAFFOLD (improve it; keep what is correct) ---',
    request.scaffold,
  ].join('\n');
}

/** Removes markdown fences models often add around code. */
export function extractCode(text: string): string {
  const fenced = /```(?:[a-zA-Z]+)?\r?\n([\s\S]*?)```/.exec(text);
  return (fenced?.[1] ?? text).trim();
}

/**
 * Aborts when any of the given signals aborts. `AbortSignal.any` needs Node 20.3, and kuwasafe supports
 * Node 18.19+, so the combination is done by hand. The listeners are `once` and the combined controller
 * is short lived (one request), so nothing accumulates.
 */
export function anySignal(signals: AbortSignal[]): AbortSignal {
  const controller = new AbortController();
  for (const signal of signals) {
    if (signal.aborted) {
      controller.abort(signal.reason);
      break;
    }
    signal.addEventListener('abort', () => controller.abort(signal.reason), { once: true });
  }
  return controller.signal;
}

export function createOpenAiCompatibleProvider(options: OpenAiCompatibleOptions): AiProvider {
  const endpoint = assertSafeEndpoint(options.baseUrl);
  const url = `${endpoint.toString().replace(/\/+$/, '')}/chat/completions`;
  const doFetch: FetchLike = options.fetch ?? ((target, init) => fetch(target, init));
  return {
    name: 'openai-compatible',
    async complete(request, signal) {
      const timeout = AbortSignal.timeout(options.timeoutMs);
      const combined = signal ? anySignal([signal, timeout]) : timeout;
      let response;
      try {
        response = await doFetch(url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${options.apiKey}`,
          },
          body: JSON.stringify({
            model: options.model,
            max_tokens: options.maxOutputTokens,
            temperature: 0.2,
            messages: [
              { role: 'system', content: SYSTEM_PROMPT },
              { role: 'user', content: buildPrompt(request) },
            ],
          }),
          signal: combined,
        });
      } catch (error) {
        throw new GenerationError(
          `AI request failed: ${redact((error as Error).message, options.apiKey)}`,
        );
      }
      const text = await response.text();
      if (!response.ok) {
        throw new GenerationError(
          `AI provider returned HTTP ${response.status}: ${redact(text, options.apiKey).slice(0, 300)}`,
        );
      }
      let content: unknown;
      try {
        content = (JSON.parse(text) as { choices?: Array<{ message?: { content?: unknown } }> })
          .choices?.[0]?.message?.content;
      } catch {
        throw new GenerationError('AI provider returned a response that is not valid JSON.');
      }
      if (typeof content !== 'string' || content.trim() === '') {
        throw new GenerationError('AI provider returned an empty completion.');
      }
      const code = extractCode(content);
      if (code.length > 200_000)
        throw new GenerationError('AI provider returned an unreasonably large completion.');
      if (!/\b(describe|it|test)\s*(\.\w+)?\s*\(/.test(code)) {
        throw new GenerationError(
          'AI output does not look like a test file (no describe/it/test calls).',
        );
      }
      return code;
    },
  };
}

/**
 * Creates the configured provider. AI generation is opt-in: it requires `generator.ai.enabled`,
 * a model name, and an API key supplied through an environment variable (never a config file).
 */
export function resolveAiProvider(
  config: KuwasafeConfig,
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl?: FetchLike,
): AiProvider {
  const ai = config.generator.ai;
  if (!ai.enabled) {
    throw new UsageError('AI-assisted generation is disabled.', {
      hint: 'Set generator.ai.enabled to true in kuwasafe.config to opt in.',
    });
  }
  if (!ai.model) {
    throw new UsageError('generator.ai.model is required for AI-assisted generation.');
  }
  const apiKey = env[ai.apiKeyEnv];
  if (!apiKey) {
    throw new UsageError(`The environment variable ${ai.apiKeyEnv} is not set.`, {
      hint: 'Export your provider API key in that variable. kuwasafe never reads keys from config files.',
    });
  }
  return createOpenAiCompatibleProvider({
    baseUrl: ai.baseUrl,
    model: ai.model,
    apiKey,
    maxOutputTokens: ai.maxOutputTokens,
    timeoutMs: ai.timeoutMs,
    ...(fetchImpl ? { fetch: fetchImpl } : {}),
  });
}
