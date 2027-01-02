/**
 * HTTP client (`fetch()`, `Headers`, `Request`, `Response`), Server-Sent Events (`EventSource`), and the Cache API (`caches`, `CacheStorage`, `Cache`).
 *
 * @module globalThis/fetch
 * @category Globals
 */

/** Accepted body types for `Request` and `Response`. */
type BodyInit =
  | ReadableStream<Uint8Array>
  | Blob
  | BufferSource
  | FormData
  | URLSearchParams
  | string;

/** Accepted input forms for `new Headers()`. */
type HeadersInit = [string, string][] | Record<string, string> | Headers;
/** Referrer policy string values. */
type ReferrerPolicy =
  | ""
  | "no-referrer"
  | "no-referrer-when-downgrade"
  | "origin"
  | "origin-when-cross-origin"
  | "same-origin"
  | "strict-origin"
  | "strict-origin-when-cross-origin"
  | "unsafe-url";
/** Cache mode string values. */
type RequestCache =
  | "default"
  | "force-cache"
  | "no-cache"
  | "no-store"
  | "only-if-cached"
  | "reload";
/** Credentials mode string values. */
type RequestCredentials = "include" | "omit" | "same-origin";
/** Request destination string values. */
type RequestDestination =
  | ""
  | "audio"
  | "document"
  | "embed"
  | "font"
  | "frame"
  | "iframe"
  | "image"
  | "manifest"
  | "object"
  | "paintworklet"
  | "report"
  | "script"
  | "sharedworker"
  | "style"
  | "track"
  | "video"
  | "worker"
  | "xslt";
/** Accepted first argument to `fetch()` and `new Request()`. */
type RequestInfo = Request | string | URL;
/** CORS/request mode string values. */
type RequestMode = "cors" | "navigate" | "no-cors" | "same-origin";
/** Redirect handling mode string values. */
type RequestRedirect = "error" | "follow" | "manual";
/** Response type string values. */
type ResponseType = "basic" | "cors" | "default" | "error" | "opaque" | "opaqueredirect";

/** Options dictionary for `new Request()` and `fetch()`. */
interface RequestInit {
  /** Request body payload. */
  body?: BodyInit | null;
  /** Cache mode for the request. */
  cache?: RequestCache;
  /** Credentials mode for the request. */
  credentials?: RequestCredentials;
  /** Request headers. */
  headers?: HeadersInit;
  /** Subresource integrity metadata string. */
  integrity?: string;
  /** Whether the request may outlive the page/context. */
  keepalive?: boolean;
  /** HTTP request method (e.g., `"GET"`, `"POST"`). */
  method?: string;
  /** CORS/request mode. */
  mode?: RequestMode;
  /** Redirect handling mode (`"follow"`, `"error"`, or `"manual"`). */
  redirect?: RequestRedirect;
  /** Referrer URL string. */
  referrer?: string;
  /** Referrer policy. */
  referrerPolicy?: ReferrerPolicy;
  /** `AbortSignal` used to cancel the request. */
  signal?: AbortSignal | null;
}

/** Options dictionary for `new Response()`. */
interface ResponseInit {
  /** Response headers. */
  headers?: HeadersInit;
  /** HTTP status code (defaults to `200`). */
  status?: number;
  /** HTTP status message. */
  statusText?: string;
}

/**
 * Collection of HTTP headers with case-insensitive header name lookup.
 *
 * @example
 * ```ts
 * const headers = new Headers({ "Content-Type": "application/json" });
 * headers.append("X-Trace-Id", "abc-123");
 *
 * console.log(headers.get("content-type")); // "application/json"
 * console.log(headers.has("x-trace-id")); // true
 * ```
 */
declare class Headers {
  /**
   * Initializes headers from another `Headers`, a `Record<string, string>`, or an array of `[name, value]` tuples.
   *
   * @param init Optional initial header entries.
   * @throws `TypeError` When any header name or value is invalid.
   */
  constructor(init?: HeadersInit);
  /**
   * Appends a value onto an existing header, or adds the header if absent.
   *
   * @param name Header name.
   * @param value Header value to append.
   */
  append(name: string, value: string): void;
  /**
   * Deletes all values for `name`.
   *
   * @param name Header name to remove.
   */
  delete(name: string): void;
  /**
   * Iterates over `[name, value]` header pairs.
   *
   * @returns Iterator of `[name, value]` pairs.
   */
  entries(): IterableIterator<[string, string]>;
  /**
   * Invokes `callbackfn` for each header pair.
   *
   * @param callbackfn Function called with `(value, key, parent)`.
   * @param thisArg Value to use as `this` when executing `callbackfn`.
   */
  forEach(
    callbackfn: (value: string, key: string, parent: Headers) => void,
    thisArg?: unknown,
  ): void;
  /**
   * Returns a comma-separated string of values for `name`, or `null` if absent.
   *
   * @param name Header name to look up.
   * @returns Combined header value, or `null`.
   */
  get(name: string): string | null;
  /**
   * Returns an array of all `Set-Cookie` header values.
   *
   * @returns Array of `Set-Cookie` header strings.
   */
  getSetCookie(): string[];
  /**
   * Returns `true` if `name` is present.
   *
   * @param name Header name to check.
   * @returns `true` if the header exists.
   */
  has(name: string): boolean;
  /**
   * Iterates over lowercased header names.
   *
   * @returns Iterator of header names.
   */
  keys(): IterableIterator<string>;
  /**
   * Sets `name` to `value`, replacing any existing values.
   *
   * @param name Header name.
   * @param value Replacement header value.
   */
  set(name: string, value: string): void;
  /**
   * Iterates over header values.
   *
   * @returns Iterator of header values.
   */
  values(): IterableIterator<string>;
  /**
   * Iterates over `[name, value]` header pairs.
   *
   * @returns Iterator of `[name, value]` pairs.
   */
  [Symbol.iterator](): IterableIterator<[string, string]>;
}

/**
 * HTTP request with method, URL, headers, signal, and optional body.
 *
 * @example
 * ```ts
 * const req = new Request("https://example.com/api/items", {
 *   method: "POST",
 *   headers: { "content-type": "application/json" },
 *   body: JSON.stringify({ name: "widget" }),
 * });
 *
 * console.log(`${req.method} ${req.url}`);
 * console.log("Body text:", await req.text());
 * ```
 */
declare class Request {
  /** Stream of the request body, or `null`. */
  readonly body: ReadableStream<Uint8Array> | null;
  /** `true` once the body has been read or disturbed. */
  readonly bodyUsed: boolean;
  /** Cache mode for the request. */
  readonly cache: RequestCache;
  /** Credentials mode for the request. */
  readonly credentials: RequestCredentials;
  /** Request destination. */
  readonly destination: RequestDestination;
  /** Request headers. */
  readonly headers: Headers;
  /** Subresource integrity metadata string. */
  readonly integrity: string;
  /** Whether the request may outlive the page/context. */
  readonly keepalive: boolean;
  /** HTTP request method. */
  readonly method: string;
  /** CORS/request mode. */
  readonly mode: RequestMode;
  /** Redirect handling mode. */
  readonly redirect: RequestRedirect;
  /** Referrer URL string. */
  readonly referrer: string;
  /** Referrer policy. */
  readonly referrerPolicy: ReferrerPolicy;
  /** `AbortSignal` associated with the request. */
  readonly signal: AbortSignal;
  /** Request URL string. */
  readonly url: string;

  /**
   * Creates a `Request` from a URL string, `URL`, or existing `Request`, optionally overriding fields via `init`.
   *
   * @param input URL string, `URL` instance, or existing `Request`.
   * @param init Optional request overrides.
   * @throws `TypeError` When `input` is invalid or a `GET`/`HEAD` request specifies a non-null `body`.
   */
  constructor(input: RequestInfo, init?: RequestInit);
  /**
   * Consumes the request body as an `ArrayBuffer`.
   *
   * @returns Promise resolving to the body bytes.
   */
  arrayBuffer(): Promise<ArrayBuffer>;
  /**
   * Consumes the request body as a `Blob`.
   *
   * @returns Promise resolving to a `Blob`.
   */
  blob(): Promise<Blob>;
  /**
   * Creates a duplicate `Request`.
   *
   * @returns Cloned `Request` instance.
   * @throws `TypeError` When `bodyUsed` is `true`.
   */
  clone(): Request;
  /**
   * Consumes the request body as `FormData`.
   *
   * @returns Promise resolving to a `FormData` instance.
   */
  formData(): Promise<FormData>;
  /**
   * Consumes and parses the request body as JSON.
   *
   * @returns Promise resolving to the parsed JSON value.
   */
  json(): Promise<unknown>;
  /**
   * Consumes the request body as a UTF-8 string.
   *
   * @returns Promise resolving to the body text.
   */
  text(): Promise<string>;
}

/**
 * HTTP response returned by `fetch()` or constructed directly in handlers.
 *
 * @example
 * ```ts
 * const res = Response.json({ ok: true, count: 3 }, { status: 201 });
 * console.log(`Status: ${res.status}, ok=${res.ok}`);
 * console.log("Parsed:", await res.json());
 * ```
 */
declare class Response {
  /** Stream of the response body, or `null`. */
  readonly body: ReadableStream<Uint8Array> | null;
  /** `true` once the body has been read. */
  readonly bodyUsed: boolean;
  /** Response headers. */
  readonly headers: Headers;
  /** `true` when `status` is in the range `200`–`299`. */
  readonly ok: boolean;
  /** `true` if the response is the result of a redirect. */
  readonly redirected: boolean;
  /** HTTP status code. */
  readonly status: number;
  /** HTTP status message. */
  readonly statusText: string;
  /** Response type (`"default"`, `"basic"`, `"cors"`, `"error"`, etc.). */
  readonly type: ResponseType;
  /** Final response URL. */
  readonly url: string;

  /**
   * Creates a `Response` with optional body, status (defaults to `200`), status text, and headers.
   *
   * @param body Optional response body.
   * @param init Optional response status, status text, and headers.
   */
  constructor(body?: BodyInit | null, init?: ResponseInit);
  /**
   * Consumes the response body as an `ArrayBuffer`.
   *
   * @returns Promise resolving to the body bytes.
   */
  arrayBuffer(): Promise<ArrayBuffer>;
  /**
   * Consumes the response body as a `Blob`.
   *
   * @returns Promise resolving to a `Blob`.
   */
  blob(): Promise<Blob>;
  /**
   * Clones the response if its body has not been used.
   *
   * @returns Cloned `Response` instance.
   */
  clone(): Response;
  /**
   * Returns a network-error `Response` (`type === "error"`, `status === 0`).
   *
   * @returns Network-error `Response`.
   */
  static error(): Response;
  /**
   * Consumes the response body as `FormData`.
   *
   * @returns Promise resolving to a `FormData` instance.
   */
  formData(): Promise<FormData>;
  /**
   * Serializes `data` with `JSON.stringify()` and sets `content-type: application/json`.
   *
   * @param data JSON-serializable payload.
   * @param init Optional response status and headers.
   * @returns JSON `Response`.
   */
  static json(data: unknown, init?: ResponseInit): Response;
  /**
   * Consumes and parses the response body as JSON.
   *
   * @returns Promise resolving to the parsed JSON value.
   */
  json(): Promise<unknown>;
  /**
   * Creates a redirect `Response`.
   *
   * @param url Target redirect URL.
   * @param status Redirect status code (defaults to `302`, must be `301`, `302`, `303`, `307`, or `308`).
   * @returns Redirect `Response`.
   * @throws `RangeError` When `status` is not a valid redirect status code.
   */
  static redirect(url: string | URL, status?: number): Response;
  /**
   * Consumes the response body as a UTF-8 string.
   *
   * @returns Promise resolving to the body text.
   */
  text(): Promise<string>;
}

/**
 * Starts an asynchronous HTTP request and resolves with a `Response` once response headers arrive.
 *
 * @param input A URL string, `URL` instance, or `Request` object.
 * @param init Optional request configuration including `method`, `headers`, `body`, `redirect`, and `signal`.
 * @returns Promise resolving to the `Response`.
 * @throws `TypeError` When the request fails due to a network/TLS error or invalid URL, or `AbortError` (`DOMException` or custom `signal.reason`) when aborted via `signal`.
 *
 * @example
 * ```ts
 * import { serve } from "ttunlov:net/http";
 *
 * await using server = await serve({
 *   hostname: "127.0.0.1",
 *   onRequest(request: Request): Response {
 *     return Response.json({ method: request.method, url: request.url });
 *   },
 * });
 *
 * const controller = new AbortController();
 * const response = await fetch(`http://${server.hostname}:${server.port}/hello`, {
 *   signal: controller.signal,
 * });
 *
 * if (!response.ok) {
 *   throw new Error(`HTTP ${response.status}`);
 * }
 *
 * const data = await response.json();
 * console.log("Fetched payload:", data);
 * ```
 */
declare function fetch(input: RequestInfo, init?: RequestInit): Promise<Response>;

/** Options for `new EventSource()`. */
interface EventSourceInit {
  /** Indicates if cross-origin requests should include credentials (defaults to `false`). */
  withCredentials?: boolean;
}

/** Event map for `EventSource`. */
interface EventSourceEventMap {
  /** Fired on connection errors. */
  error: Event;
  /** Fired on unnamed SSE messages (`event: message` or omitted `event:`). */
  message: MessageEvent<string>;
  /** Fired when the event stream opens. */
  open: Event;
}

/**
 * Persistent HTTP client for `text/event-stream` Server-Sent Events (SSE) over HTTP/1.1,
 * HTTP/2, and HTTP/3 with automatic reconnection and `Last-Event-ID` tracking.
 *
 * Dispatches `"open"`, `"message"`, `"error"`, and named SSE events.
 *
 * @example
 * ```ts
 * import { serve } from "ttunlov:net/http";
 *
 * await using server = await serve({
 *   hostname: "127.0.0.1",
 *   onRequest(): Response {
 *     const stream = new ReadableStream<Uint8Array>({
 *       start(controller) {
 *         const encoder = new TextEncoder();
 *         controller.enqueue(encoder.encode("event: status\ndata: ready\n\n"));
 *         controller.enqueue(encoder.encode("data: hello sse\n\n"));
 *         controller.close();
 *       },
 *     });
 *     return new Response(stream, {
 *       headers: { "content-type": "text/event-stream" },
 *     });
 *   },
 * });
 *
 * const source = new EventSource(`http://${server.hostname}:${server.port}/events`);
 * const { promise: done, resolve } = Promise.withResolvers<void>();
 *
 * source.addEventListener("status", (event: Event) => {
 *   if (event instanceof MessageEvent) {
 *     console.log("Status event:", event.data);
 *   }
 * });
 *
 * source.onmessage = (event: MessageEvent<string>) => {
 *   console.log("Default message:", event.data);
 *   source.close();
 *   resolve();
 * };
 *
 * await done;
 * ```
 */
declare class EventSource extends EventTarget {
  /** Connection is closed and will not reconnect (`2`). */
  static readonly CLOSED: 2;
  /** Connection is being established or reconnecting (`0`). */
  static readonly CONNECTING: 0;
  /** Connection is open and receiving events (`1`). */
  static readonly OPEN: 1;

  /** Connection is closed and will not reconnect (`2`). */
  readonly CLOSED: 2;
  /** Connection is being established or reconnecting (`0`). */
  readonly CONNECTING: 0;
  /** Event handler for connection errors. */
  onerror: ((this: EventSource, ev: Event) => unknown) | null;
  /** Event handler for unnamed SSE messages (`event: message` or omitted `event:`). */
  onmessage: ((this: EventSource, ev: MessageEvent<string>) => unknown) | null;
  /** Event handler invoked when the stream opens. */
  onopen: ((this: EventSource, ev: Event) => unknown) | null;
  /** Connection is open and receiving events (`1`). */
  readonly OPEN: 1;
  /** Current connection state (`CONNECTING`, `OPEN`, or `CLOSED`). */
  readonly readyState: 0 | 1 | 2;
  /** Resolved URL string of the event source. */
  readonly url: string;
  /** Whether credentials mode was requested. */
  readonly withCredentials: boolean;

  /**
   * Opens a persistent SSE connection to `url`.
   *
   * @param url Endpoint URL serving `text/event-stream`.
   * @param eventSourceInitDict Optional `EventSourceInit` options.
   * @throws `DOMException` When `url` is invalid (`"SyntaxError"`).
   */
  constructor(url: string | URL, eventSourceInitDict?: EventSourceInit);
  /**
   * Registers a listener for `"open"`, `"message"`, or `"error"` events.
   *
   * @param type Event type (`"open"`, `"message"`, or `"error"`).
   * @param listener Event listener callback.
   * @param options Listener options or capture flag.
   */
  addEventListener<K extends keyof EventSourceEventMap>(
    type: K,
    listener: (this: EventSource, ev: EventSourceEventMap[K]) => unknown,
    options?: boolean | AddEventListenerOptions,
  ): void;
  /**
   * Registers a listener for `"open"`, `"message"`, `"error"`, or custom named SSE event types.
   *
   * @param type Event type name.
   * @param listener Event listener callback or object.
   * @param options Listener options or capture flag.
   */
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ): void;
  /** Closes the connection and sets `readyState` to `CLOSED` (`2`). */
  close(): void;
  /**
   * Removes a previously registered listener for `"open"`, `"message"`, or `"error"` events.
   *
   * @param type Event type (`"open"`, `"message"`, or `"error"`).
   * @param listener Event listener callback.
   * @param options Listener options or capture flag.
   */
  removeEventListener<K extends keyof EventSourceEventMap>(
    type: K,
    listener: (this: EventSource, ev: EventSourceEventMap[K]) => unknown,
    options?: boolean | EventListenerOptions,
  ): void;
  /**
   * Removes a previously registered listener.
   *
   * @param type Event type name.
   * @param listener Event listener callback or object.
   * @param options Listener options or capture flag.
   */
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | EventListenerOptions,
  ): void;
}

/** Named persistent collection of HTTP `Request`/`Response` pairs. */
interface Cache {
  /**
   * Fetches `request` using `fetch()` and stores the resulting `Response` in the cache.
   *
   * @param request URL string, `URL`, or `Request` to fetch and store.
   * @returns Promise resolving once stored.
   * @throws `TypeError` When the fetch fails, method is not `GET`, scheme is unsupported, or status is outside `200`–`299` or equals `206`.
   *
   * @example
   * ```ts
   * const assetsCache = await caches.open("assets-v1");
   * await assetsCache.add("https://example.com/config.json");
   * ```
   */
  add(request: RequestInfo): Promise<void>;
  /**
   * Fetches all `requests` concurrently and atomically stores their responses in the cache.
   *
   * @param requests Iterable of URL strings, `URL`s, or `Request`s.
   * @returns Promise resolving when all responses are stored.
   * @throws `TypeError` When any fetch fails, is non-ok, or duplicates a cache key.
   *
   * @example
   * ```ts
   * const staticCache = await caches.open("static-v1");
   * await staticCache.addAll([
   *   "https://example.com/manifest.json",
   *   new URL("https://example.com/theme.json"),
   * ]);
   * ```
   */
  addAll(requests: Iterable<RequestInfo>): Promise<void>;
  /**
   * Removes matching entries from the cache.
   *
   * @param request The request or URL to match for removal.
   * @param options Optional `CacheQueryOptions` controlling URL search, HTTP method, and `Vary` header matching.
   * @returns Promise resolving to `true` if at least one entry was deleted, or `false` otherwise.
   *
   * @example
   * ```ts
   * const cache = await caches.open("api-v1");
   * const removed = await cache.delete("https://example.com/users?page=1", {
   *   ignoreSearch: true,
   * });
   * console.log(`Deleted stale entry: ${removed}`);
   * ```
   */
  delete(request: RequestInfo, options?: CacheQueryOptions): Promise<boolean>;
  /**
   * Returns the `Request` keys stored in the cache, optionally filtered by `request` and `options`.
   *
   * @param request Optional request or URL filter. When omitted, returns all stored keys.
   * @param options Optional `CacheQueryOptions` controlling matching behavior.
   * @returns Promise resolving to stored `Request` keys in insertion order.
   *
   * @example
   * ```ts
   * const cache = await caches.open("api-v1");
   * const storedRequests = await cache.keys();
   * for (const req of storedRequests) {
   *   console.log(`Cached URL: ${req.url}`);
   * }
   * ```
   */
  keys(request?: RequestInfo, options?: CacheQueryOptions): Promise<readonly Request[]>;
  /**
   * Finds the first stored `Response` matching `request` and `options`.
   *
   * @param request The request or URL to look up.
   * @param options Optional `CacheQueryOptions`.
   * @returns Promise resolving to the matched `Response`, or `undefined` if no entry matches.
   *
   * @example
   * ```ts
   * const cache = await caches.open("api-v1");
   * const cached = await cache.match("https://example.com/profile.json");
   * if (cached !== undefined) {
   *   console.log(await cached.text());
   * }
   * ```
   */
  match(request: RequestInfo, options?: CacheQueryOptions): Promise<Response | undefined>;
  /**
   * Finds all stored `Response` objects matching `request` and `options`, or all responses in
   * the cache when `request` is omitted.
   *
   * @param request Optional request or URL filter.
   * @param options Optional `CacheQueryOptions`.
   * @returns Promise resolving to all matching `Response` objects.
   *
   * @example
   * ```ts
   * const cache = await caches.open("api-v1");
   * const responses = await cache.matchAll("https://example.com/items", {
   *   ignoreSearch: true,
   * });
   * console.log(`Matched ${responses.length} cached responses`);
   * ```
   */
  matchAll(request?: RequestInfo, options?: CacheQueryOptions): Promise<readonly Response[]>;
  /**
   * Stores a `Request`/`Response` pair directly in the cache, overwriting any existing matching entry.
   *
   * @param request The request or URL key.
   * @param response The `Response` to store (its body must not already be consumed).
   * @returns Promise resolving once written.
   * @throws `TypeError` When `request.method` is not `"GET"`, the URL scheme is not `http:` or `https:`, `response.status` is `206`, `response.bodyUsed` is `true`, or `Vary: *` is present.
   *
   * @example
   * ```ts
   * const cache = await caches.open("local-v1");
   * const key = new Request("https://example.com/greeting.json");
   * const value = Response.json({ message: "hello" });
   *
   * await cache.put(key, value);
   * ```
   */
  put(request: RequestInfo, response: Response): Promise<void>;
}

/**
 * Controls how `Cache` and `CacheStorage` match incoming requests against stored entries.
 *
 * @example
 * ```ts
 * const options: CacheQueryOptions = {
 *   ignoreSearch: true,
 *   ignoreVary: false,
 * };
 *
 * const cache = await caches.open("v1");
 * const hit = await cache.match("https://example.com/data?ts=123", options);
 * console.log(`Cache hit: ${hit !== undefined}`);
 * ```
 */
interface CacheQueryOptions {
  /**
   * When `true`, matches requests regardless of HTTP method
   * (for example, matching `HEAD` against a stored `GET`). Defaults to `false`.
   */
  ignoreMethod?: boolean;
  /** When `true`, ignores the URL query string during matching. Defaults to `false`. */
  ignoreSearch?: boolean;
  /** When `true`, ignores `Vary` response headers during matching. Defaults to `false`. */
  ignoreVary?: boolean;
}

/** Manages the collection of named `Cache` instances for the application. */
interface CacheStorage {
  /**
   * Deletes the named `Cache` and all entries inside it from persistent storage.
   *
   * @param cacheName Name of the cache to delete.
   * @returns Promise resolving to `true` if deleted, or `false` if absent.
   *
   * @example
   * ```ts
   * const deleted = await caches.delete("assets-v0");
   * console.log(`Old cache deleted: ${deleted}`);
   * ```
   */
  delete(cacheName: string): Promise<boolean>;
  /**
   * Checks whether a `Cache` with the given name exists.
   *
   * @param cacheName Name of the cache to check.
   * @returns Promise resolving to `true` if present, otherwise `false`.
   *
   * @example
   * ```ts
   * if (await caches.has("assets-v1")) {
   *   console.log("assets-v1 is present");
   * }
   * ```
   */
  has(cacheName: string): Promise<boolean>;
  /**
   * Lists the names of all `Cache` instances managed by `caches`.
   *
   * @returns Promise resolving to cache names in creation order.
   *
   * @example
   * ```ts
   * const names = await caches.keys();
   * console.log("Available caches:", names);
   * ```
   */
  keys(): Promise<readonly string[]>;
  /**
   * Searches across all named caches (or only `options.cacheName` if specified) and returns
   * the first matching `Response`.
   *
   * @param request The request or URL to match.
   * @param options Optional `MultiCacheQueryOptions`.
   * @returns Promise resolving to the matched `Response`, or `undefined`.
   *
   * @example
   * ```ts
   * const response = await caches.match("https://example.com/config.json", {
   *   cacheName: "assets-v1",
   * });
   * if (response !== undefined) {
   *   console.log(`Status: ${response.status}`);
   * }
   * ```
   */
  match(request: RequestInfo, options?: MultiCacheQueryOptions): Promise<Response | undefined>;
  /**
   * Opens `cacheName`, creating it if absent.
   *
   * @param cacheName Name of the cache to open or create.
   * @returns Promise resolving to the opened `Cache`.
   *
   * @example
   * ```ts
   * const cache = await caches.open("runtime-v1");
   * await cache.put("https://example.com/health", new Response("ok", { status: 200 }));
   * ```
   */
  open(cacheName: string): Promise<Cache>;
}

/**
 * Extends `CacheQueryOptions` for `CacheStorage.match()` queries.
 *
 * @example
 * ```ts
 * const query: MultiCacheQueryOptions = {
 *   cacheName: "runtime-v1",
 *   ignoreSearch: true,
 * };
 *
 * const hit = await caches.match("https://example.com/health?check=1", query);
 * console.log(`Found in runtime-v1: ${hit !== undefined}`);
 * ```
 */
interface MultiCacheQueryOptions extends CacheQueryOptions {
  /** Restricts the search to the single `Cache` with this name instead of searching all caches. */
  cacheName?: string;
}

/**
 * Global `CacheStorage` singleton exposed on `globalThis`.
 *
 * @example
 * ```ts
 * const cache = await caches.open("example-v1");
 * await cache.put("https://example.com/item", new Response("cached"));
 *
 * const entry = await caches.match("https://example.com/item");
 * console.log(entry !== undefined ? await entry.text() : "miss");
 * ```
 */
declare const caches: CacheStorage;
