/**
 * Storage config → `@triangulair/storage` adapter. The rest of the app (and the sync engine)
 * only sees `StorageAdapter`.
 */
import { HttpsReadOnlyAdapter, ProtocolError, S3Adapter, Unsupported, WebDavAdapter, type FetchLike, type StorageAdapter } from '@triangulair/storage';

import type { StorageConfig } from './config';
import { configTransportProblem, parseUrl } from './config';

/**
 * Web Fetch has a defined `redirect: "manual"` mode: redirects are returned
 * (including opaque redirects, which we reject) before the destination is
 * contacted. React Native's fetch is backed by platform URL loading and does
 * not provide a reliable no-follow guarantee. Refuse native requests until a
 * transport with that guarantee is available.
 */
export function secureFetch(fetchImpl: FetchLike, injectedForTest = false): FetchLike {
  return async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Secure transport requires an HTTPS URL without embedded credentials');
    const testInjection = injectedForTest && typeof process !== 'undefined' && process.env.NODE_ENV === 'test';
    if (typeof document === 'undefined' && !testInjection) throw new Unsupported('Secure redirect handling is unavailable on this native runtime; no request was sent');
    const response = await fetchImpl(input, { ...init, redirect: 'manual' });
    if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
      await response.body?.cancel().catch(() => undefined);
      throw new ProtocolError('Storage redirect refused; reconnect using the final HTTPS endpoint');
    }
    if (response.url) {
      const final = new URL(response.url);
      if (final.protocol !== 'https:' || final.origin !== url.origin) {
        await response.body?.cancel().catch(() => undefined);
        throw new ProtocolError('Storage response origin changed; request refused');
      }
    }
    return response;
  };
}

function assertRequestable(c: StorageConfig): void {
  const problem = configTransportProblem(c);
  if (problem === 'read') throw new Error('Saved public read URL is not secure; reconnect using HTTPS');
  if (problem === 'write') throw new Error('Saved storage endpoint is not secure; reconnect using HTTPS');
  const writeUrl = c.kind === 'webdav' ? c.url : c.kind === 's3' ? c.endpoint : null;
  if (writeUrl && (parseUrl(writeUrl)?.protocol !== 'https:' || parseUrl(writeUrl)?.username || parseUrl(writeUrl)?.password)) {
    throw new Error('Saved storage endpoint is not secure; reconnect using HTTPS');
  }
}

export interface AdapterOptions {
  fetch?: FetchLike;
  /** Override the probe result (the connection test asks the server to enforce conditions). */
  conditionalWrites?: boolean;
}

/** The owner's adapter: read and write with credentials (HTTPS mode: read-only). */
export function writeAdapter(c: StorageConfig, opts: AdapterOptions = {}): StorageAdapter {
  assertRequestable(c);
  const f = opts.fetch ? secureFetch(opts.fetch, true) : secureFetch((input, init) => globalThis.fetch(input, init));
  if (c.kind === 'webdav') {
    return new WebDavAdapter({
      baseUrl: c.url,
      auth: { username: c.username, password: c.password },
      publicBaseUrl: c.readUrl,
      conditionalWrites: opts.conditionalWrites ?? c.conditionalWrites,
      fetch: f,
    });
  }
  if (c.kind === 's3') {
    return new S3Adapter({
      endpoint: c.endpoint,
      bucket: c.bucket,
      region: c.region,
      accessKeyId: c.accessKeyId,
      secretAccessKey: c.secretAccessKey,
      prefix: c.prefix,
      pathStyle: c.pathStyle,
      publicBaseUrl: c.readUrl,
      conditionalWrites: opts.conditionalWrites ?? c.conditionalWrites,
      fetch: f,
    });
  }
  return readAdapter(c, opts);
}

/** What friends use: anonymous HTTPS GET/HEAD at the read address. */
export function readAdapter(c: StorageConfig, opts: AdapterOptions = {}): StorageAdapter {
  assertRequestable(c);
  const f = opts.fetch ? secureFetch(opts.fetch, true) : secureFetch((input, init) => globalThis.fetch(input, init));
  return new HttpsReadOnlyAdapter({ baseUrl: c.readUrl, fetch: f });
}
