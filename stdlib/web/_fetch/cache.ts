/** Implements persistent `Cache` and `CacheStorage` backed by the native cache channel.
 *
 * @module
 * @internal
 */
/* oxlint-disable max-classes-per-file */

import { decodeBytes } from "ttunlov:encoding/hex";
import { requireWebChannel } from "ttunlov:web/_internal";

import type { MatchedCacheEntry, StoredCacheEntry } from "./types.ts";
import { RequestImplementation, ResponseImplementation } from "./body.ts";
import { appendHeaderPairs, HeadersImplementation, headersToPairs } from "./headers.ts";
import { executeActiveFetch, fetchRuntimeState } from "./types.ts";

function hydrateMatchedResponse(entry: MatchedCacheEntry): Response {
  const headers = appendHeaderPairs(new HeadersImplementation(), entry.responseHeaders);
  const bytes = decodeBytes(entry.bodyHex);
  const response = new ResponseImplementation(bytes, {
    status: entry.status,
    statusText: entry.statusText,
    headers: headers as unknown as Headers,
  });
  (response as { url: string }).url = entry.responseUrl;
  return response as unknown as Response;
}

function normalizeCacheRequest(input: RequestInfo | URL): RequestImplementation {
  return input instanceof RequestImplementation ? input : new RequestImplementation(String(input));
}

function buildCacheQueryPayload(
  cacheName: string,
  request: RequestInfo | URL | undefined,
  options?: CacheQueryOptions,
): Record<string, unknown> {
  const normalized = request === undefined ? undefined : normalizeCacheRequest(request);
  return {
    cacheName,
    requestUrl: normalized?.url,
    requestMethod: normalized?.method,
    requestHeaders: normalized === undefined ? undefined : headersToPairs(normalized.headers),
    options,
  };
}

/** Internal implementation of the global `Cache` interface. */
export class CacheImplementation implements Cache {
  readonly cacheName: string;

  constructor(cacheName: string) {
    this.cacheName = cacheName;
  }

  async add(request: RequestInfo | URL): Promise<void> {
    const normalized = normalizeCacheRequest(request);
    const response = await executeActiveFetch(normalized as unknown as Request);
    if (!response.ok || response.status === 206) {
      throw new TypeError("Cache.add failed with non-ok status");
    }
    await this.put(normalized as unknown as Request, response);
  }

  async addAll(requests: Iterable<RequestInfo | URL>): Promise<void> {
    await Promise.all(Array.from(requests, (request) => this.add(request)));
  }

  delete(request: RequestInfo | URL, options?: CacheQueryOptions): Promise<boolean> {
    return $ttunlov_run_async(
      () =>
        requireWebChannel(fetchRuntimeState.activeCacheChannel, "Cache").call<{
          readonly deleted: boolean;
        }>("cache_delete", buildCacheQueryPayload(this.cacheName, request, options)).deleted,
    );
  }

  keys(request?: RequestInfo | URL, options?: CacheQueryOptions): Promise<readonly Request[]> {
    return $ttunlov_run_async(() => {
      const result = requireWebChannel(fetchRuntimeState.activeCacheChannel, "Cache").call<{
        readonly entries: readonly StoredCacheEntry[];
      }>("cache_keys", buildCacheQueryPayload(this.cacheName, request, options));
      return result.entries.map(
        (entry) =>
          new RequestImplementation(entry.requestUrl, {
            method: entry.requestMethod,
            headers: appendHeaderPairs(
              new HeadersImplementation(),
              entry.requestHeaders,
            ) as unknown as Headers,
          }) as unknown as Request,
      );
    });
  }

  match(request: RequestInfo | URL, options?: CacheQueryOptions): Promise<Response | undefined> {
    return $ttunlov_run_async(() => {
      const matched = requireWebChannel(fetchRuntimeState.activeCacheChannel, "Cache").call<{
        readonly entry: MatchedCacheEntry | null;
      }>("cache_match", buildCacheQueryPayload(this.cacheName, request, options));
      return matched.entry === null ? undefined : hydrateMatchedResponse(matched.entry);
    });
  }

  matchAll(request?: RequestInfo | URL, options?: CacheQueryOptions): Promise<readonly Response[]> {
    return $ttunlov_run_async(() => {
      const matched = requireWebChannel(fetchRuntimeState.activeCacheChannel, "Cache").call<{
        readonly entries: readonly MatchedCacheEntry[];
      }>("cache_match_all", buildCacheQueryPayload(this.cacheName, request, options));
      return matched.entries.map(hydrateMatchedResponse);
    });
  }

  async put(request: RequestInfo | URL, response: Response): Promise<void> {
    const normalized = normalizeCacheRequest(request);
    const responseImpl = response as unknown as ResponseImplementation;
    const bodyBytes = new Uint8Array(await responseImpl.arrayBuffer());
    requireWebChannel(fetchRuntimeState.activeCacheChannel, "Cache").callBinary(
      "cache_put",
      {
        cacheName: this.cacheName,
        requestUrl: normalized.url,
        requestMethod: normalized.method,
        requestHeaders: headersToPairs(normalized.headers),
        status: responseImpl.status,
        statusText: responseImpl.statusText,
        responseHeaders: headersToPairs(responseImpl.headers),
        responseUrl: responseImpl.url,
      },
      bodyBytes,
    );
  }
}

interface CacheMatchQuery {
  readonly names: readonly string[];
  readonly options: MultiCacheQueryOptions | undefined;
  readonly request: RequestInfo | URL;
  readonly storage: CacheStorage;
}

async function matchCacheAtIndex(
  query: CacheMatchQuery,
  index: number,
): Promise<Response | undefined> {
  if (index >= query.names.length) {
    return undefined;
  }
  const name = query.names[index];
  if (name !== undefined) {
    const cache = await query.storage.open(name);
    const matched = await cache.match(query.request, query.options);
    if (matched !== undefined) {
      return matched;
    }
  }
  return matchCacheAtIndex(query, index + 1);
}

async function matchFirstCache(
  storage: CacheStorage,
  names: readonly string[],
  request: RequestInfo | URL,
  options?: MultiCacheQueryOptions,
): Promise<Response | undefined> {
  return matchCacheAtIndex({ names, options, request, storage }, 0);
}

/** Internal implementation of the global `CacheStorage` interface. */
export class CacheStorageImplementation implements CacheStorage {
  delete(cacheName: string): Promise<boolean> {
    return $ttunlov_run_async(
      () =>
        requireWebChannel(fetchRuntimeState.activeCacheChannel, "Cache").call<{
          readonly deleted: boolean;
        }>("caches_delete", {
          cacheName: String(cacheName),
        }).deleted,
    );
  }

  has(cacheName: string): Promise<boolean> {
    return $ttunlov_run_async(
      () =>
        requireWebChannel(fetchRuntimeState.activeCacheChannel, "Cache").call<{
          readonly has: boolean;
        }>("caches_has", {
          cacheName: String(cacheName),
        }).has,
    );
  }

  keys(): Promise<readonly string[]> {
    return $ttunlov_run_async(
      () =>
        requireWebChannel(fetchRuntimeState.activeCacheChannel, "Cache").call<{
          readonly keys: readonly string[];
        }>("caches_keys", {}).keys,
    );
  }

  async match(
    request: RequestInfo | URL,
    options?: MultiCacheQueryOptions,
  ): Promise<Response | undefined> {
    if (options?.cacheName !== undefined) {
      const cache = await this.open(options.cacheName);
      return await cache.match(request, options);
    }
    const names = await this.keys();
    return matchFirstCache(this, names, request, options);
  }

  open(cacheName: string): Promise<Cache> {
    return $ttunlov_run_async(() => {
      const resolvedName = String(cacheName);
      requireWebChannel(fetchRuntimeState.activeCacheChannel, "Cache").call<unknown>(
        "caches_open",
        {
          cacheName: resolvedName,
        },
      );
      return new CacheImplementation(resolvedName);
    });
  }
}
