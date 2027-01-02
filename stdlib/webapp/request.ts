/**
 * Per-request context type and `AsyncContext`-backed
 * request middleware (`withRequestContext`, `getRequestContext`) built on
 * `createDependencyContext()`.
 *
 * @module ttunlov:webapp/request
 */

import type { Middleware } from "ttunlov:webapp/middleware";
import type { EndpointCallback } from "ttunlov:webapp/router";
import type { MapRouteParameters } from "ttunlov:webapp/types";
import { createDependencyContext } from "ttunlov:shared/dependency-injection";

interface ReadonlyURLPatternComponentResult {
  readonly groups: Readonly<Record<string, string | undefined>>;
  readonly input: string;
}

interface ReadonlyURLPatternResult {
  readonly hash: ReadonlyURLPatternComponentResult;
  readonly hostname: ReadonlyURLPatternComponentResult;
  readonly inputs: readonly URLPatternInput[];
  readonly password: ReadonlyURLPatternComponentResult;
  readonly pathname: ReadonlyURLPatternComponentResult;
  readonly port: ReadonlyURLPatternComponentResult;
  readonly protocol: ReadonlyURLPatternComponentResult;
  readonly search: ReadonlyURLPatternComponentResult;
  readonly username: ReadonlyURLPatternComponentResult;
}

/**
 * Per-request execution context passed to `EndpointCallback` and exposed via
 * `withRequestContext` / `getRequestContext()`.
 *
 * @example
 * ```ts
 * import type { RequestContext } from "ttunlov:webapp/request";
 *
 * function readUserID(context: RequestContext<"/users/:id">): string {
 *   return context.parameters.id;
 * }
 * ```
 */
export interface RequestContext<Path extends string = string> {
  /** Raw `URLPatternResult` produced by matching the request URL. */
  readonly match: ReadonlyURLPatternResult;
  /** Matched `:parameter` pathname groups extracted from `match.pathname.groups`. */
  readonly parameters: MapRouteParameters<Path>;
  /** Incoming Web Fetch `Request`. */
  readonly request: Request;
  /** Parsed `URL` instance for `request.url`. */
  readonly url: URL;
}

const REQUEST_CONTEXT = /* #__PURE__ */ createDependencyContext<RequestContext, EndpointCallback>(
  (context) => context,
  "requestContext",
);

/**
 * Endpoint middleware that binds the incoming `RequestContext` into
 * `AsyncContext` for the duration of the handler and its async continuations.
 *
 * @example
 * ```ts
 * import { withMiddleware } from "ttunlov:webapp/middleware";
 * import { getRequestContext, withRequestContext } from "ttunlov:webapp/request";
 *
 * const handler = withMiddleware([withRequestContext], () => {
 *   return new Response(getRequestContext().url.pathname);
 * });
 * ```
 */
export const withRequestContext: Middleware = (next) => REQUEST_CONTEXT[0](next);

/**
 * Returns the active `RequestContext` bound by `withRequestContext`, throwing
 * an `Error` if called outside a request scope.
 *
 * @returns Active `RequestContext` typed for `Path`.
 * @throws `Error` If called outside a `withRequestContext` scope.
 *
 * @example
 * ```ts
 * import { getRequestContext } from "ttunlov:webapp/request";
 *
 * function readAuthorizationHeader(): string | null {
 *   return getRequestContext().request.headers.get("authorization");
 * }
 * ```
 */
export function getRequestContext<Path extends string = string>(): RequestContext<Path> {
  return REQUEST_CONTEXT[1]();
}
