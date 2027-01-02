/** Implements persistent `Cache` and `CacheStorage` backed by the native cache channel.
 *
 * @module ttunlov:web/_fetch/cache
 * @internal
 */

import { decodeBytes } from "ttunlov:encoding/hex";
import { requireWebChannel } from "ttunlov:web/_internal/channels";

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
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- bridges HeadersImplementation to ambient Headers
    headers: headers as unknown as Headers,
  });
  (response as { url: string }).url = entry.responseUrl;
  // oxlint-disable-next-line typescript/no-unsafe-class-instance-assignment -- ResponseImplementation backs ambient Response
  return response;
}

function normalizeCacheRequest(input: RequestInfo | URL): RequestImplementation {
  if (input instanceof RequestImplementation) {
    return input;
  }
  const urlString =
    typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  return new RequestImplementation(urlString);
}

function buildCacheQueryPayload(
  cacheName: string,
  request: RequestInfo | URL | undefined,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Web IDL CacheQueryOptions parameter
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
    // oxlint-disable-next-line typescript/no-unsafe-class-instance-assignment -- RequestImplementation backs ambient Request
    const response = await executeActiveFetch(normalized);
    if (!response.ok || response.status === 206) {
      throw new TypeError("Cache.add failed with non-ok status");
    }
    // oxlint-disable-next-line typescript/no-unsafe-class-instance-assignment -- RequestImplementation backs ambient Request
    await this.put(normalized, response);
  }

  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Web IDL Cache.addAll accepts Iterable
  async addAll(requests: Iterable<RequestInfo | URL>): Promise<void> {
    await Promise.all(Array.from(requests, (request) => this.add(request)));
  }

  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Web IDL CacheQueryOptions parameter
  delete(request: RequestInfo | URL, options?: CacheQueryOptions): Promise<boolean> {
    return $ttunlov_run_async(
      () =>
        requireWebChannel(fetchRuntimeState.activeCacheChannel, "Cache").call<{
          readonly deleted: boolean;
        }>("cache_delete", buildCacheQueryPayload(this.cacheName, request, options)).deleted,
    );
  }

  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Web IDL CacheQueryOptions parameter
  keys(request?: RequestInfo | URL, options?: CacheQueryOptions): Promise<readonly Request[]> {
    return $ttunlov_run_async(() => {
      const result = requireWebChannel(fetchRuntimeState.activeCacheChannel, "Cache").call<{
        readonly entries: readonly StoredCacheEntry[];
      }>("cache_keys", buildCacheQueryPayload(this.cacheName, request, options));
      return result.entries.map(
        (entry) =>
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- RequestImplementation backs ambient Request
          new RequestImplementation(entry.requestUrl, {
            method: entry.requestMethod,
            // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- bridges HeadersImplementation to ambient Headers
            headers: appendHeaderPairs(
              new HeadersImplementation(),
              entry.requestHeaders,
            ) as unknown as Headers,
          }) as unknown as Request,
      );
    });
  }

  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Web IDL CacheQueryOptions parameter
  match(request: RequestInfo | URL, options?: CacheQueryOptions): Promise<Response | undefined> {
    return $ttunlov_run_async(() => {
      const matched = requireWebChannel(fetchRuntimeState.activeCacheChannel, "Cache").call<{
        readonly entry: MatchedCacheEntry | null;
      }>("cache_match", buildCacheQueryPayload(this.cacheName, request, options));
      return matched.entry === null ? undefined : hydrateMatchedResponse(matched.entry);
    });
  }

  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Web IDL CacheQueryOptions parameter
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
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- ambient Response instances are ResponseImplementation at runtime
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
  readonly options: Readonly<MultiCacheQueryOptions> | undefined;
  readonly request: RequestInfo | URL;
  readonly storage: CacheStorage;
}

async function matchCacheAtIndex(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- CacheStorage is a Web IDL interface with async methods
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

function matchFirstCache(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- CacheStorage is a Web IDL interface with async methods
  storage: CacheStorage,
  names: readonly string[],
  request: RequestInfo | URL,
  options?: Readonly<MultiCacheQueryOptions>,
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
          cacheName,
        }).deleted,
    );
  }

  has(cacheName: string): Promise<boolean> {
    return $ttunlov_run_async(
      () =>
        requireWebChannel(fetchRuntimeState.activeCacheChannel, "Cache").call<{
          readonly has: boolean;
        }>("caches_has", {
          cacheName,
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
    options?: Readonly<MultiCacheQueryOptions>,
  ): Promise<Response | undefined> {
    if (options?.cacheName !== undefined) {
      const cache = await this.open(options.cacheName);
      return cache.match(request, options);
    }
    const names = await this.keys();
    return matchFirstCache(this, names, request, options);
  }

  open(cacheName: string): Promise<Cache> {
    return $ttunlov_run_async(() => {
      const resolvedName = cacheName;
      requireWebChannel(fetchRuntimeState.activeCacheChannel, "Cache").call("caches_open", {
        cacheName: resolvedName,
      });
      return new CacheImplementation(resolvedName);
    });
  }
}
