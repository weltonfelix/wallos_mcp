import type { Config } from './config.js';

export class WallosError extends Error {}

/** Field names holding credentials; boolean flags such as `password_login_disabled` are kept. */
function isSensitiveKey(key: string): boolean {
  return /api.?key|password|secret|token|authorization|sendkey|user_key/i.test(key)
    && !/(enabled|disabled|configured|_set|_url|_field|_style)$/i.test(key);
}

export function redact(value: unknown, secrets: string[]): unknown {
  if (typeof value === 'string') {
    for (const secret of secrets.filter(Boolean)) {
      value = (value as string).split(secret).join('[REDACTED]');
    }
    return value;
  }
  if (Array.isArray(value)) return value.map(item => redact(item, secrets));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [
    key, isSensitiveKey(key) ? '[REDACTED]' : redact(item, secrets),
  ]));
  return value;
}

export interface RequestOptions {
  /** Send a JSON body (Wallos 6 "bridge" endpoints) instead of a form body. */
  json?: boolean;
  /** Non-secret parameters that the endpoint only reads from the query string. */
  query?: Record<string, string | undefined>;
  /** Request timeout in milliseconds. */
  timeout?: number;
  /** Response size limit in bytes. */
  maxBytes?: number;
  /** Responses without a `success` field are accepted unless they carry an `error` field. */
  successOptional?: boolean;
}

type Scalar = string | number | boolean | null | undefined;

function formBody(parameters: Record<string, unknown>, apiKey: string): URLSearchParams {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(parameters)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      // Keys ending in [] are sent as repeated PHP array fields; others as comma-separated lists.
      if (key.endsWith('[]')) for (const item of value) body.append(key, String(item));
      else body.set(key, value.join(','));
    } else body.set(key, value === null ? '' : String(value as Scalar));
  }
  body.set('api_key', apiKey);
  return body;
}

/** Wallos messages are short, user-facing explanations; keep them after redaction and truncation. */
function upstreamReason(data: Record<string, unknown>, secrets: string[]): string {
  const parts = ['title', 'message', 'error']
    .map(key => data[key])
    .filter((value): value is string => typeof value === 'string' && value.trim() !== '')
    .map(value => String(redact(value.replace(/\s+/g, ' ').trim(), secrets)).slice(0, 300));
  return parts.length ? ` Wallos said: ${[...new Set(parts)].join(' — ')}` : '';
}

export class WallosClient {
  constructor(private config: Config, private fetcher: typeof fetch = fetch, private timeout = 15000) {}

  async request(endpoint: string, parameters: Record<string, unknown> = {}, options: RequestOptions = {}): Promise<Record<string, unknown>> {
    const secrets = [this.config.apiKey, this.config.token];
    const url = new URL(`api/${endpoint}.php`, this.config.baseUrl);
    for (const [key, value] of Object.entries(options.query ?? {})) if (value !== undefined) url.searchParams.set(key, value);
    const headers: Record<string, string> = { 'X-API-Key': this.config.apiKey, Accept: 'application/json' };
    let body: string | URLSearchParams;
    if (options.json) {
      const payload = Object.fromEntries(Object.entries(parameters).filter(([, value]) => value !== undefined));
      body = JSON.stringify(payload);
      headers['Content-Type'] = 'application/json';
    } else body = formBody(parameters, this.config.apiKey);
    const maxBytes = options.maxBytes ?? 2 * 1024 * 1024;
    let data: unknown;
    try {
      const response = await this.fetcher(url, {
        method: 'POST', body, headers, redirect: 'error', signal: AbortSignal.timeout(options.timeout ?? this.timeout),
      });
      if (!response.ok) throw new WallosError(`Wallos returned HTTP ${response.status}. Check its availability and API configuration.`);
      const reader = response.body?.getReader();
      if (!reader) throw new WallosError('Wallos returned an empty response.');
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > maxBytes) {
            await reader.cancel();
            throw new WallosError(`Wallos response exceeds ${Math.round(maxBytes / 1024 / 1024)} MiB. Narrow your filters.`);
          }
          chunks.push(value);
        }
      } finally { reader.releaseLock(); }
      data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch (error) {
      if (error instanceof WallosError) throw error;
      throw new WallosError('Wallos request failed or timed out. Check connectivity and API compatibility. Writes are not retried; read the record back before repeating a write.');
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new WallosError('Wallos returned an unexpected response.');
    const record = data as Record<string, unknown>;
    const failed = 'success' in record ? record.success !== true : !options.successOptional || 'error' in record;
    if (failed) {
      throw new WallosError(`Wallos rejected the request. Check the API key, permissions, resource ownership, and field values.${upstreamReason(record, secrets)}`);
    }
    return redact(record, secrets) as Record<string, unknown>;
  }
}
