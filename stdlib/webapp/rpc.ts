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
import type { Route, Router } from "ttunlov:webapp/router";
import { createHTTPClient, createHTTPHandler } from "ttunlov:rpc/http";
import { getActiveAppFetch } from "ttunlov:webapp/_internal/scopes";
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
> =
  Extract<RouterType[number], RPCRoute<Path, unknown>> extends RPCRoute<Path, infer Local>
    ? Local
    : never;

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
  ? Entry extends RPCRoute<infer Path, unknown>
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
    const browserOrigin =
      (globalThis as { readonly location?: { readonly origin: string } }).location?.origin ??
      "http://localhost";
    return createHTTPClient<ExtractRPCRouteLocal<RouterType, Path>>(
      new URL(path, browserOrigin),
      httpOptions,
    );
  }
  const serverFetch: typeof globalThis.fetch = (input, init) => {
    const activeFetch = httpOptions.fetch ?? getActiveAppFetch();
    if (activeFetch === undefined) {
      return Promise.reject(
        new Error(
          `createRPCClient("${path}") requires options.baseURL or options.fetch when called outside an active WebApp or SSG render`,
        ),
      );
    }
    return activeFetch(input, init);
  };
  return createHTTPClient<ExtractRPCRouteLocal<RouterType, Path>>(
    new URL(path, "http://localhost"),
    {
      ...httpOptions,
      fetch: serverFetch,
    },
  );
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
    pendingHandler ??= Promise.resolve((local as () => Promise<unknown> | unknown)()).then(
      (resolved) => {
        const handler = createHTTPHandler(unwrapRPCTargetModule(resolved), options);
        cachedHandler = handler;
        return handler;
      },
    );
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
