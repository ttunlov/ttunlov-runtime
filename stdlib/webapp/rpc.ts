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
import { withRequestContext } from "ttunlov:webapp/request";
import { defineEndpoint } from "ttunlov:webapp/router";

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
export function defineRPCEndpoint<const Path extends string, Local>(
  path: Path,
  local: Local,
  options?: HTTPHandlerOptions,
): RPCRoute<Path, Local> {
  const handler = createHTTPHandler(local, options);
  return defineEndpoint<Path>(
    path,
    withRequestContext((context) => handler(context.request)),
  ) as RPCRoute<Path, Local>;
}

/**
 * Creates a reusable, auto-batching HTTP RPC client targeting an `RPCRoute`
 * mounted in `RouterType` at `path`, delegating to `createHTTPClient()` from
 * `ttunlov:rpc/http`.
 *
 * @param baseURL Base origin `URL` of the web application.
 * @param path Literal pathname of the mounted `RPCRoute` in `RouterType`.
 * @param options Optional codec, custom `fetch`, request/response hooks, signal, and limits.
 * @returns Reusable `Disposable` `RPCStub` typed to the mounted endpoint's `Local` target.
 *
 * @example
 * ```ts
 * import { defineRouter } from "ttunlov:webapp/router";
 * import { createRPCClient, defineRPCEndpoint } from "ttunlov:webapp/rpc";
 *
 * const router = defineRouter(defineRPCEndpoint("/rpc", { ping: () => "pong" }));
 * using client = createRPCClient<typeof router>(new URL("https://example.test"), "/rpc");
 * console.log(client.disposed);
 * ```
 */
export function createRPCClient<
  RouterType extends Router,
  Path extends ExtractRPCRoutePaths<RouterType> = ExtractRPCRoutePaths<RouterType>,
>(
  baseURL: URL,
  path: Path,
  options?: HTTPClientOptions,
): RPCStub<ExtractRPCRouteLocal<RouterType, Path>> {
  const endpointURL = new URL(path, baseURL);
  return createHTTPClient<ExtractRPCRouteLocal<RouterType, Path>>(endpointURL, options);
}
