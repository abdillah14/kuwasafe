import { redactHeaders, redactSecrets } from '@kuwasafe/security-core';

export interface DastResponse {
  url: string;
  status: number;
  headers: Record<string, string>;
  body: string;
  truncated: boolean;
}

export interface FetchOnceOptions {
  url: string;
  method: 'GET' | 'HEAD';
  headers?: Record<string, string>;
  timeoutMs: number;
  maxResponseKb: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

/** One bounded HTTP request. Bodies are truncated; sensitive headers are redacted in the returned object. */
export async function fetchOnce(options: FetchOnceOptions): Promise<DastResponse> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);
  const onAbort = (): void => controller.abort();
  options.signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const response = await fetchImpl(options.url, {
      method: options.method,
      headers: options.headers,
      redirect: 'manual',
      signal: controller.signal,
    });
    const rawHeaders: Record<string, string | string[]> = {};
    response.headers.forEach((value, key) => {
      rawHeaders[key] = value;
    });
    const getSetCookie = (response.headers as Headers & { getSetCookie?: () => string[] })
      .getSetCookie;
    if (typeof getSetCookie === 'function') {
      const cookies = getSetCookie.call(response.headers);
      if (cookies.length > 0) rawHeaders['set-cookie'] = cookies;
    }
    let body = '';
    let truncated = false;
    if (options.method !== 'HEAD') {
      const buffer = new Uint8Array(await response.arrayBuffer());
      const max = options.maxResponseKb * 1024;
      const slice = buffer.byteLength > max ? buffer.subarray(0, max) : buffer;
      truncated = buffer.byteLength > max;
      body = redactSecrets(new TextDecoder('utf-8', { fatal: false }).decode(slice));
    }
    return {
      url: options.url,
      status: response.status,
      headers: redactHeaders(rawHeaders),
      body,
      truncated,
    };
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onAbort);
  }
}
