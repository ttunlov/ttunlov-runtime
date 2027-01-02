/** Defines shared fetch contracts, byte helpers, error builders, and runtime bridge state.
 *
 * @module ttunlov:web/_fetch/types
 * @internal
 */

import { copyBytes } from "ttunlov:bytes/buffer";
import { drainChannelEvents, requireWebChannel } from "ttunlov:web/_internal/channels";

/** Native host bridge contract for Fetch and Cache Storage RPC calls. */
export interface WebFetchNativeBridge {
  __dispatch_web_fetch_event?: () => void;
  web_cache_binary_call?(
    operation: string,
    payloadJSON: string,
    inputBytes?: ArrayBuffer | ArrayBufferView,
  ): ArrayBuffer;
  web_cache_call?(operation: string, payloadJSON: string): string;
  web_fetch_binary_call(
    operation: string,
    payloadJSON: string,
    inputBytes?: ArrayBuffer | ArrayBufferView,
  ): ArrayBuffer;
  web_fetch_call(operation: string, payloadJSON: string): string;
}

/** Represents a single HTTP header name and value pair. */
export interface HTTPHeaderPair {
  readonly name: string;
  readonly value: string;
}

/** Represents an error payload returned by the native fetch bridge. */
export interface FetchErrorPayload {
  readonly message?: string;
  readonly name?: string;
}

/** Represents a single event record drained from the native fetch channel. */
export interface FetchEventRecord {
  readonly done?: boolean;
  readonly error?: FetchErrorPayload;
  readonly fetchId?: number;
  readonly headers?: readonly HTTPHeaderPair[];
  readonly hex?: string;
  readonly protocol?: string;
  readonly redirected?: boolean;
  readonly requestId?: number;
  readonly status?: number;
  readonly statusText?: string;
  readonly type: string;
  readonly url?: string;
}

/** Represents a cached response record returned by native cache matching. */
export interface MatchedCacheEntry {
  readonly bodyHex: string;
  readonly requestHeaders: readonly HTTPHeaderPair[];
  readonly requestMethod: string;
  readonly requestUrl: string;
  readonly responseHeaders: readonly HTTPHeaderPair[];
  readonly responseUrl: string;
  readonly status: number;
  readonly statusText: string;
}

/** Represents a cached request metadata record returned by native cache keys. */
export interface StoredCacheEntry {
  readonly requestHeaders: readonly HTTPHeaderPair[];
  readonly requestMethod: string;
  readonly requestUrl: string;
}

/** Global target surface populated by `installFetch`. */
export interface FetchGlobalTarget {
  caches: unknown;
  EventSource: unknown;
  fetch: unknown;
  Headers: unknown;
  Request: unknown;
  Response: unknown;
}

/** Pending request registry type for native fetch events. */
export type FetchPendingRequests = ReturnType<
  typeof $ttunlov_create_pending_requests<FetchEventRecord>
>;

/** Function signature for executing a fetch request without creating module cycles. */
export type FetchExecutor = (input: RequestInfo, init?: RequestInit) => Promise<Response>;

/** Mutable host bridge state shared across internal fetch submodules. */
export interface FetchRuntimeState {
  activeCacheChannel: __TtunlovHostChannel | null;
  activeFetchChannel: __TtunlovHostChannel | null;
  activeFetchPendingRequests: FetchPendingRequests | null;
  executeFetch: FetchExecutor | null;
}

/** Active host bridge state populated by `installFetch`. */
export const fetchRuntimeState: FetchRuntimeState = {
  activeCacheChannel: null,
  activeFetchChannel: null,
  activeFetchPendingRequests: null,
  executeFetch: null,
};

/** Copies a byte view into a fresh owned `Uint8Array<ArrayBuffer>`. */
// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Uint8Array input is copied without mutation
export function copyToOwnedBytes(bytes: Uint8Array): Uint8Array {
  return copyBytes(bytes);
}

/** Copies a byte view into a standalone `ArrayBuffer`. */
// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Uint8Array input is copied without mutation
export function bytesToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return copyToOwnedBytes(bytes).buffer;
}

/** Converts a native error payload into a matching JavaScript error instance. */
export function buildFetchError(errorPayload: FetchErrorPayload | undefined): Error {
  const errorName = errorPayload?.name ?? "TypeError";
  const message = errorPayload?.message ?? "Fetch failed";
  if (errorName === "AbortError") {
    return new DOMException(message, "AbortError");
  }
  if (errorName === "TypeError") {
    return new TypeError(message);
  }
  return new Error(message);
}

/** Drains queued native fetch events into the active pending request registry. */
export function drainFetchEvents(): void {
  const pendingRequests = fetchRuntimeState.activeFetchPendingRequests;
  if (pendingRequests === null) {
    throw new TypeError("Fetch native bridge is not initialized");
  }
  drainChannelEvents<FetchEventRecord>(
    requireWebChannel(fetchRuntimeState.activeFetchChannel, "Fetch"),
    (eventRecord) => {
      if (eventRecord.requestId === undefined) {
        return;
      }
      if (eventRecord.type === "fetch_error" || eventRecord.error !== undefined) {
        pendingRequests.reject(eventRecord.requestId, buildFetchError(eventRecord.error));
      } else {
        pendingRequests.resolve(eventRecord.requestId, eventRecord);
      }
    },
  );
}

/** Invokes the registered fetch executor for internal callers such as EventSource and Cache. */
export function executeActiveFetch(input: RequestInfo, init?: RequestInit): Promise<Response> {
  const executor = fetchRuntimeState.executeFetch;
  if (executor === null) {
    throw new TypeError("Fetch native bridge is not initialized");
  }
  return executor(input, init);
}
