/**
 * `ttunlov:webapp/rpc`: Router-integrated HTTP RPC endpoint mounting
 * (`defineRPCEndpoint`) and type-driven client creation (`createRPCClient`)
 * built on `ttunlov:rpc/http`, `ttunlov:webapp/router`, and
 * `ttunlov:webapp/request`.
 *
 * @module
 */
import type { HTTPClientOptions, HTTPHandlerOptions } from "ttunlov:rpc/http";
import type { RPCStub } from "ttunlov:rpc/types";
import type { CapturedRPCPayload, RPCHydrationEnvelope } from "ttunlov:webapp/_internal/shared";
import type { Route, Router } from "ttunlov:webapp/router";
import { createHTTPClient, createHTTPHandler } from "ttunlov:rpc/http";
import { getActiveAppFetch, getActiveRPCCapture } from "ttunlov:webapp/_internal/scopes";
import { computeRPCCacheKey, RPC_HYDRATION_SCRIPT_ID } from "ttunlov:webapp/_internal/shared";
import { IS_BROWSER } from "ttunlov:webapp/environment";
import { withRequestContext } from "ttunlov:webapp/request";
import { defineEndpoint } from "ttunlov:webapp/router";

/**
 * Extracts the mounted RPC target type for the `RPCRoute` at `Path` within
 * `RouterType`.
 *
 * @example
 * ```ts
 * import type { ExtractRPCRouteLocal, RPCRoute } from "ttunlov:webapp/rpc";
 *
 * type API = ExtractRPCRouteLocal<
 *   readonly [RPCRoute<"/api/rpc", { ping(): string }>],
 *   "/api/rpc"
 * >;
 * const method: keyof API = "ping";
 * console.log(method);
 * ```
 */
export type ExtractRPCRouteLocal<
  RouterType extends Router,
  Path extends ExtractRPCRoutePaths<RouterType>,
> = Extract<RouterType[number], RPCRoute<Path>> extends RPCRoute<Path, infer Local> ? Local : never;

/**
 * Extracts the union of literal pathname strings for all `RPCRoute` entries
 * in `RouterType`.
 *
 * @example
 * ```ts
 * import type { ExtractRPCRoutePaths, RPCRoute } from "ttunlov:webapp/rpc";
 *
 * type Paths = ExtractRPCRoutePaths<readonly [RPCRoute<"/api/rpc", { ping(): string }>]>;
 * const path: Paths = "/api/rpc";
 * console.log(path);
 * ```
 */
export type ExtractRPCRoutePaths<RouterType extends Router> = RouterType[number] extends infer Entry
  ? Entry extends RPCRoute<infer Path>
    ? Path
    : never
  : never;

/**
 * Infers the isomorphic RPC client type (`Local | RPCStub<Local>`) from either
 * a single `RPCRoute` or a `Router` containing one or more `RPCRoute` entries.
 *
 * @example
 * ```ts
 * import type { InferRPCClient, RPCRoute } from "ttunlov:webapp/rpc";
 *
 * type Client = InferRPCClient<RPCRoute<"/rpc", { ping(): string }>>;
 * const check = (client: Client): Promise<string> | string => client.ping();
 * console.log(typeof check);
 * ```
 */
export type InferRPCClient<
  Entry,
  Path extends string = Entry extends Router ? ExtractRPCRoutePaths<Entry> : string,
> =
  Entry extends RPCRoute<string, infer Local>
    ? Local | RPCStub<Local>
    : Entry extends Router
      ? Path extends ExtractRPCRoutePaths<Entry>
        ? ExtractRPCRouteLocal<Entry, Path> | RPCStub<ExtractRPCRouteLocal<Entry, Path>>
        : never
      : never;

/**
 * Extracts the mounted RPC target type from an `RPCRoute`.
 *
 * @example
 * ```ts
 * import type { InferRPCLocal, RPCRoute } from "ttunlov:webapp/rpc";
 *
 * type API = InferRPCLocal<RPCRoute<"/rpc", { ping(): string }>>;
 * const method: keyof API = "ping";
 * console.log(method);
 * ```
 */
export type InferRPCLocal<Entry> = Entry extends RPCRoute<string, infer Local> ? Local : never;

/**
 * Configuration options accepted by `createRPCClient()`.
 *
 * @example
 * ```ts
 * import type { RPCClientOptions } from "ttunlov:webapp/rpc";
 *
 * const options: RPCClientOptions = {
 *   baseURL: new URL("https://example.test"),
 * };
 * console.log(options.baseURL);
 * ```
 */
export interface RPCClientOptions extends HTTPClientOptions {
  /**
   * Optional base origin `URL` for cross-origin or standalone RPC calls.
   * Defaults to `globalThis.location.origin` in the browser and in-process
   * `WebApp` dispatch on the server.
   */
  readonly baseURL?: URL | string;
}

/**
 * Compiled `Route` entry produced by `defineRPCEndpoint()`, preserving the
 * mounted RPC target type `Local` for zero-import client inference.
 *
 * @example
 * ```ts
 * import type { RPCRoute } from "ttunlov:webapp/rpc";
 * import { defineRPCEndpoint } from "ttunlov:webapp/rpc";
 *
 * const route: RPCRoute<"/rpc", { ping(): string }> = defineRPCEndpoint("/rpc", {
 *   ping: () => "pong",
 * });
 * console.log(route.path);
 * ```
 */
export interface RPCRoute<Path extends string = string, Local = unknown> extends Route<Path> {
  /** Phantom type carrier preserving the mounted RPC target type. */
  readonly __rpcLocal?: Local;
}

/**
 * RPC target input accepted by `defineRPCEndpoint()`: either a direct local
 * target object or a zero-argument lazy loader callback (such as
 * `() => import("./rpc/posts.ts")`).
 *
 * @example
 * ```ts
 * import type { RPCTargetInput } from "ttunlov:webapp/rpc";
 *
 * const target: RPCTargetInput<{ ping(): string }> = () => ({ ping: () => "pong" });
 * console.log(typeof target);
 * ```
 */
export type RPCTargetInput<Local = unknown> = Local | (() => Promise<Local> | Local);

type UnwrapRPCTarget<Target> = Target extends () => Promise<infer Loaded>
  ? Loaded extends { readonly default: infer DefaultExport }
    ? DefaultExport
    : Loaded
  : Target extends () => infer SyncLoaded
    ? SyncLoaded extends { readonly default: infer DefaultExport }
      ? DefaultExport
      : SyncLoaded
    : Target;

/**
 * Creates a reusable, auto-batching RPC client targeting an `RPCRoute`
 * mounted in `RouterType` at `path`.
 *
 * - In the browser: sends batched HTTP `POST` requests to
 *   `new URL(path, options?.baseURL ?? globalThis.location.origin)`.
 * - On the server (when `options?.baseURL` is omitted): dispatches in-process
 *   through the active `WebApp` or SSG prerender router with zero TCP loopback.
 *
 * @param path Literal pathname of the mounted `RPCRoute` in `RouterType`.
 * @param options Optional `baseURL`, codec, custom `fetch`, request/response hooks, signal, and limits.
 * @returns Reusable `Disposable` `RPCStub` typed to the mounted endpoint's `Local` target.
 *
 * @example
 * ```ts
 * import { defineRouter } from "ttunlov:webapp/router";
 * import { createRPCClient, defineRPCEndpoint } from "ttunlov:webapp/rpc";
 *
 * const router = defineRouter(defineRPCEndpoint("/rpc", { ping: () => "pong" }));
 * using client = createRPCClient<typeof router>("/rpc", {
 *   baseURL: new URL("https://example.test"),
 * });
 * console.log(client.disposed);
 * ```
 */
interface BrowserRPCHydrationState {
  readonly hydratedEntries: Map<string, CapturedRPCPayload>;
  readonly staticBaseURL: string | undefined;
}

function resolveStaticRPCBaseURL(staticBasePath: string | undefined): string | undefined {
  if (staticBasePath === undefined || staticBasePath.length === 0) {
    return undefined;
  }
  const browserLocation =
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- optional browser location global for resolving relative static RPC base URL
    (globalThis as { readonly location?: { readonly href?: string; readonly origin?: string } })
      .location;
  const baseHref = browserLocation?.href ?? `${browserLocation?.origin ?? "http://localhost"}/`;
  const normalizedBasePath = `${staticBasePath.replace(/\/+$/u, "")}/`;
  return new URL(normalizedBasePath, baseHref).href;
}

function readBrowserRPCHydrationState(): BrowserRPCHydrationState {
  const hydratedEntries = new Map<string, CapturedRPCPayload>();
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- optional browser document global for hydration script lookup
  const globalScope = globalThis as {
    readonly document?: {
      querySelector(selector: string): { readonly textContent: string | null } | null;
    };
  };
  const globalDocument = globalScope.document;
  if (globalDocument === undefined || typeof globalDocument.querySelector !== "function") {
    return { hydratedEntries, staticBaseURL: undefined };
  }
  const element = globalDocument.querySelector(
    `script[id=${JSON.stringify(RPC_HYDRATION_SCRIPT_ID)}]`,
  );
  const rawText = element?.textContent;
  if (rawText === null || rawText === undefined || rawText.trim().length === 0) {
    return { hydratedEntries, staticBaseURL: undefined };
  }
  try {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- RPC hydration envelope JSON is emitted by the server renderer
    const envelope = JSON.parse(rawText) as RPCHydrationEnvelope;
    if (envelope.entries !== undefined) {
      for (const [key, payload] of Object.entries(envelope.entries)) {
        hydratedEntries.set(key, payload);
      }
    }
    return { hydratedEntries, staticBaseURL: resolveStaticRPCBaseURL(envelope.staticBasePath) };
  } catch {
    return { hydratedEntries, staticBaseURL: undefined };
  }
}

function readRequestBodyText(
  input: RequestInfo | URL,
  init?: Readonly<Omit<RequestInit, "headers">> & {
    readonly headers?:
      | Headers
      | Readonly<Record<string, string>>
      | readonly (readonly [string, string])[];
  },
): Promise<string | undefined> {
  if (typeof init?.body === "string") {
    return Promise.resolve(init.body);
  }
  if (input instanceof Request) {
    return input.clone().text();
  }
  return Promise.resolve(undefined);
}

function isPassThroughRPCProperty(property: string | symbol): boolean {
  return (
    typeof property === "symbol" ||
    property === "disposed" ||
    property === "then" ||
    property === "catch" ||
    property === "finally"
  );
}

function createBrowserRPCClient<Local>(
  path: string,
  httpOptions: Omit<RPCClientOptions, "baseURL">,
): RPCStub<Local> {
  const browserOrigin =
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- optional browser location global for resolving same-origin RPC endpoint
    (globalThis as { readonly location?: { readonly origin: string } }).location?.origin ??
    "http://localhost";
  const endpointURL = new URL(path, browserOrigin);
  let cachedState: BrowserRPCHydrationState | undefined;
  const readState = (): BrowserRPCHydrationState => {
    cachedState ??= readBrowserRPCHydrationState();
    return cachedState;
  };
  const browserFetch: typeof globalThis.fetch = async (input, init) => {
    const state = readState();
    const requestBody = await readRequestBodyText(input, init);
    if (requestBody !== undefined) {
      const key = computeRPCCacheKey(path, requestBody);
      const hydrated = state.hydratedEntries.get(key);
      if (hydrated !== undefined) {
        state.hydratedEntries.delete(key);
        return new Response(hydrated.body, {
          headers: { "Content-Type": hydrated.contentType },
          status: 200,
        });
      }
      if (state.staticBaseURL !== undefined) {
        const staticURL = new URL(`${key}.json`, state.staticBaseURL);
        const fetchImplementation = httpOptions.fetch ?? globalThis.fetch;
        const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
        return fetchImplementation(staticURL, {
          method: "GET",
          ...(signal === undefined ? {} : { signal }),
        });
      }
    }
    const fetchImplementation = httpOptions.fetch ?? globalThis.fetch;
    return fetchImplementation(input, init);
  };
  const liveClient = createHTTPClient<Local>(endpointURL, {
    ...httpOptions,
    fetch: browserFetch,
  });
  return new Proxy(liveClient, {
    get(target, property, receiver) {
      if (isPassThroughRPCProperty(property)) {
        return Reflect.get(target, property, receiver);
      }
      const state = readState();
      // Isolate each call while replaying hydrated or static RPC payloads so
      // concurrent layout/view mounts match the exact per-call SSR cache keys.
      if (state.hydratedEntries.size > 0 || state.staticBaseURL !== undefined) {
        const isolatedClient = createHTTPClient<Local>(endpointURL, {
          ...httpOptions,
          fetch: browserFetch,
        });
        const isolatedProperty: unknown = Reflect.get(isolatedClient as object, property);
        return isolatedProperty;
      }
      return Reflect.get(target, property, receiver);
    },
  });
}

export function createRPCClient<
  RouterType extends Router,
  Path extends ExtractRPCRoutePaths<RouterType> = ExtractRPCRoutePaths<RouterType>,
>(path: Path, options?: RPCClientOptions): RPCStub<ExtractRPCRouteLocal<RouterType, Path>> {
  const { baseURL, ...httpOptions } = options ?? {};
  if (baseURL !== undefined) {
    return createHTTPClient<ExtractRPCRouteLocal<RouterType, Path>>(
      new URL(path, baseURL),
      httpOptions,
    );
  }
  if (IS_BROWSER) {
    return createBrowserRPCClient<ExtractRPCRouteLocal<RouterType, Path>>(path, httpOptions);
  }
  const createScopedServerClient = (
    capture: ReturnType<typeof getActiveRPCCapture>,
  ): RPCStub<ExtractRPCRouteLocal<RouterType, Path>> => {
    const serverFetch: typeof globalThis.fetch = async (input, init) => {
      const activeFetch = httpOptions.fetch ?? getActiveAppFetch();
      if (activeFetch === undefined) {
        throw new Error(
          `createRPCClient("${String(path)}") requires options.baseURL or options.fetch when called outside an active WebApp or SSG render`,
        );
      }
      const requestBody =
        capture === undefined ? undefined : await readRequestBodyText(input, init);
      const response = await activeFetch(input, init);
      if (capture !== undefined && response.status === 200 && requestBody !== undefined) {
        const cloned = response.clone();
        const body = await cloned.text();
        const contentType = cloned.headers.get("content-type") ?? "application/json; charset=utf-8";
        capture({
          body,
          contentType,
          key: computeRPCCacheKey(path, requestBody),
        });
      }
      return response;
    };
    return createHTTPClient<ExtractRPCRouteLocal<RouterType, Path>>(
      new URL(path, "http://localhost"),
      {
        ...httpOptions,
        fetch: serverFetch,
      },
    );
  };

  const fallbackClient = createScopedServerClient(undefined);
  return new Proxy(fallbackClient, {
    get(target, property, receiver) {
      if (isPassThroughRPCProperty(property)) {
        return Reflect.get(target, property, receiver);
      }
      const capture = getActiveRPCCapture();
      if (capture === undefined) {
        return Reflect.get(target, property, receiver);
      }
      // Isolate each captured SSR call into its own single-call batch so cache
      // keys remain deterministic regardless of concurrent layout/view timing.
      const scopedProperty: unknown = Reflect.get(
        createScopedServerClient(capture) as object,
        property,
      );
      return scopedProperty;
    },
  });
}

/**
 * Mounts an RPC target object or function onto a `ttunlov:webapp/router` path
 * using `createHTTPHandler()` from `ttunlov:rpc/http`. Wraps the endpoint in
 * `withRequestContext` so RPC methods can access both `getRequestContext()`
 * and `getRPCCallContext()`.
 *
 * @param path Pathname segment or pattern (for example `"/rpc"`).
 * @param local Local object or function exposed to HTTP RPC callers.
 * @param options Optional codec, body-size limit, session limits, and `onSendError`.
 * @returns Compiled `RPCRoute` entry compatible with `defineGroup`, `useMiddleware`, and `defineRouter`.
 *
 * @example
 * ```ts
 * import { defineRouter } from "ttunlov:webapp/router";
 * import { defineRPCEndpoint } from "ttunlov:webapp/rpc";
 *
 * const router = defineRouter(
 *   defineRPCEndpoint("/rpc", {
 *     add(left: number, right: number) {
 *       return left + right;
 *     },
 *   }),
 * );
 * console.log(router[0]?.path);
 * ```
 */
const PRERENDER_RULE_SYMBOL = Symbol.for("ttunlov.webapp.prerenderRule");

function unwrapRPCTargetModule(resolved: unknown): unknown {
  if (
    typeof resolved === "object" &&
    resolved !== null &&
    "default" in resolved &&
    (resolved as { readonly default?: unknown }).default !== undefined
  ) {
    return (resolved as { readonly default: unknown }).default;
  }
  return resolved;
}

export function defineRPCEndpoint<const Path extends string, Target>(
  path: Path,
  local: Target,
  options?: HTTPHandlerOptions,
): RPCRoute<Path, UnwrapRPCTarget<Target>> {
  if (IS_BROWSER || local === undefined) {
    const stubRoute = defineEndpoint<Path>(path, () => {});
    return {
      ...stubRoute,
      [PRERENDER_RULE_SYMBOL]: false,
    } as RPCRoute<Path, UnwrapRPCTarget<Target>>;
  }

  let cachedHandler: ((request: Request) => Promise<Response>) | undefined =
    typeof local === "function" ? undefined : createHTTPHandler(local, options);
  let pendingHandler: Promise<(request: Request) => Promise<Response>> | undefined;

  const resolveHandler = (): Promise<(request: Request) => Promise<Response>> => {
    if (cachedHandler !== undefined) {
      return Promise.resolve(cachedHandler);
    }
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- typeof local === "function" confirmed above; lazy loader takes no arguments
    pendingHandler ??= Promise.resolve((local as () => unknown)()).then((resolved) => {
      const handler = createHTTPHandler(unwrapRPCTargetModule(resolved), options);
      cachedHandler = handler;
      return handler;
    });
    return pendingHandler;
  };

  const route = defineEndpoint<Path>(
    path,
    withRequestContext(async (context) => {
      const handler = cachedHandler ?? (await resolveHandler());
      return handler(context.request);
    }),
  );
  return {
    ...route,
    [PRERENDER_RULE_SYMBOL]: false,
  } as RPCRoute<Path, UnwrapRPCTarget<Target>>;
}
