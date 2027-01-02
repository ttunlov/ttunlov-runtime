/**
 * Composable higher-order route middleware, HTTP
 * method guards, and response header decorators for `ttunlov:webapp/*`.
 *
 * @module ttunlov:webapp/middleware
 */

import type { HTTPMethod } from "ttunlov:net/_http/types";
import type { EndpointCallback, FlattenRouteItem, Route, RouteItem } from "ttunlov:webapp/router";
import { HTTP_METHOD } from "ttunlov:net/_http/types";
import { defineRouter } from "ttunlov:webapp/router";

/**
 * Predicate evaluated by `withGuard()` before invoking a wrapped callback.
 *
 * @example
 * ```ts
 * import type { GuardPredicate } from "ttunlov:webapp/middleware";
 * import type { EndpointCallback } from "ttunlov:webapp/router";
 *
 * const hasAuthorization: GuardPredicate<EndpointCallback> = (context) => {
 *   return context.request.headers.has("authorization");
 * };
 * ```
 */
export type GuardPredicate<Callback extends MiddlewareCallback = EndpointCallback> = (
  ...argumentsList: Parameters<Callback>
) => Promise<boolean> | boolean;

/**
 * Higher-order wrapper transforming a route or endpoint callback without
 * mutating or chaining builder state.
 *
 * @example
 * ```ts
 * import type { Middleware } from "ttunlov:webapp/middleware";
 * import type { EndpointCallback } from "ttunlov:webapp/router";
 *
 * const passthrough: Middleware = (callback) => callback;
 * ```
 */
export type Middleware<Callback extends MiddlewareCallback = EndpointCallback> = (
  callback: Callback,
) => Callback;

/**
 * Generic callback constraint for higher-order `Middleware` composition.
 *
 * @example
 * ```ts
 * import type { MiddlewareCallback } from "ttunlov:webapp/middleware";
 *
 * const identity: MiddlewareCallback = (value: unknown) => value;
 * ```
 */
// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- generic callback variance requires mutable never[] rest tuple
export type MiddlewareCallback = (...argumentsList: never[]) => unknown;

function wrapRouteWithMiddleware(route: Route, middlewares: readonly Middleware[]): Route {
  return {
    ...route,
    callback: withMiddleware(middlewares, route.callback),
  };
}

/**
 * Returns middleware that sets every header in `headers` on any `Response`
 * returned by the wrapped endpoint callback.
 *
 * @param headers Header name/value map applied to non-null `Response` results.
 * @returns Endpoint middleware decorating returned `Response` headers.
 *
 * @example
 * ```ts
 * import { applyHeaders } from "ttunlov:webapp/middleware";
 *
 * const noStore = applyHeaders({ "Cache-Control": "no-store" });
 * ```
 */
export function applyHeaders(headers: Readonly<Record<string, string>>): Middleware {
  const entries = Object.entries(headers);
  return (callback) => {
    return async (context) => {
      const response = await callback(context);
      if (response instanceof Response) {
        for (const [headerName, headerValue] of entries) {
          response.headers.set(headerName, headerValue);
        }
      }
      return response;
    };
  };
}

/**
 * Returns middleware that runs the wrapped endpoint only when
 * `context.request.method === method`, falling through (`undefined`) otherwise.
 *
 * @param method Expected HTTP method name.
 * @returns Method-filtering endpoint middleware.
 *
 * @example
 * ```ts
 * import { HTTP_METHOD } from "ttunlov:net/http";
 * import { isMethod } from "ttunlov:webapp/middleware";
 *
 * const onlyDelete = isMethod(HTTP_METHOD.delete);
 * ```
 */
export function isMethod(method: HTTPMethod): Middleware {
  return (callback) => {
    return (context) => {
      if (context.request.method !== method) {
        return;
      }
      return callback(context);
    };
  };
}

/**
 * Applies `middlewares` to every `Route` inside `routes`, returning a flat,
 * read-only list of wrapped `Route` entries.
 *
 * @param middlewares Ordered list of endpoint middleware wrappers.
 * @param routes One or more `Route` or nested `RouteItem` values to wrap.
 * @returns Flat read-only array of wrapped `Route` entries.
 *
 * @example
 * ```ts
 * import { applyHeaders, isGET, useMiddleware } from "ttunlov:webapp/middleware";
 *
 * const wrapped = useMiddleware([isGET, applyHeaders({ "Cache-Control": "no-store" })], []);
 * ```
 */
export function useMiddleware<const Routes extends readonly RouteItem[]>(
  middlewares: readonly Middleware[],
  ...routes: Routes
): readonly FlattenRouteItem<Routes[number]>[] {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- wrapRouteWithMiddleware preserves the route path and shape of each input route
  return defineRouter(...routes).map((route) =>
    wrapRouteWithMiddleware(route, middlewares),
  ) as unknown as readonly FlattenRouteItem<Routes[number]>[];
}

/**
 * Wraps a callback with an asynchronous or synchronous guard predicate,
 * returning `fallback` immediately whenever `predicate` evaluates to `false`.
 *
 * @param predicate Guard check run before invoking the wrapped callback.
 * @param fallback Value returned when `predicate` returns `false`.
 * @returns Middleware enforcing `predicate`.
 *
 * @example
 * ```ts
 * import { withGuard } from "ttunlov:webapp/middleware";
 * import type { EndpointCallback } from "ttunlov:webapp/router";
 *
 * const requireAuth = withGuard<EndpointCallback>(
 *   (context) => context.request.headers.has("authorization"),
 *   new Response("Unauthorized", { status: 401 }),
 * );
 * ```
 */
export function withGuard<Callback extends MiddlewareCallback = EndpointCallback>(
  predicate: GuardPredicate<Callback>,
  fallback: Awaited<ReturnType<Callback>>,
): Middleware<Callback> {
  return (callback) => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- wrapper accepts Parameters<Callback> and returns fallback or Awaited<ReturnType<Callback>>
    return (async (...argumentsList: Parameters<Callback>) => {
      if (!(await predicate(...argumentsList))) {
        return fallback;
      }
      return await callback(...argumentsList);
    }) as Callback;
  };
}

/**
 * Composes `middlewares` right-to-left around `callback`, so the first
 * middleware in `middlewares` executes outermost.
 *
 * @param middlewares Ordered list of middleware wrappers.
 * @param callback Inner callback to wrap.
 * @returns Composed callback applying every middleware in order.
 *
 * @example
 * ```ts
 * import { isGET, withMiddleware } from "ttunlov:webapp/middleware";
 *
 * const guarded = withMiddleware([isGET], () => new Response("ok"));
 * ```
 */
export function withMiddleware<Callback extends MiddlewareCallback>(
  middlewares: readonly Middleware<Callback>[],
  callback: Callback,
): Callback {
  let wrapped = callback;
  for (let index = middlewares.length - 1; index >= 0; index -= 1) {
    const middleware = middlewares[index];
    if (middleware !== undefined) {
      wrapped = middleware(wrapped);
    }
  }
  return wrapped;
}

/**
 * Endpoint middleware allowing only HTTP `CONNECT` requests.
 *
 * @example
 * ```ts
 * import { isCONNECT, useMiddleware } from "ttunlov:webapp/middleware";
 * import { defineEndpoint } from "ttunlov:webapp/router";
 *
 * const routes = useMiddleware([isCONNECT], defineEndpoint("/tunnel", () => new Response("ok")));
 * ```
 */
export const isCONNECT: Middleware = isMethod(HTTP_METHOD.connect);

/**
 * Endpoint middleware allowing only HTTP `DELETE` requests.
 *
 * @example
 * ```ts
 * import { isDELETE, useMiddleware } from "ttunlov:webapp/middleware";
 * import { defineEndpoint } from "ttunlov:webapp/router";
 *
 * const routes = useMiddleware([isDELETE], defineEndpoint("/items/:id", () => new Response(null, { status: 204 })));
 * ```
 */
export const isDELETE: Middleware = isMethod(HTTP_METHOD.delete);

/**
 * Endpoint middleware allowing only HTTP `GET` requests.
 *
 * @example
 * ```ts
 * import { isGET, useMiddleware } from "ttunlov:webapp/middleware";
 * import { defineEndpoint } from "ttunlov:webapp/router";
 *
 * const routes = useMiddleware([isGET], defineEndpoint("/items", () => Response.json([])));
 * ```
 */
export const isGET: Middleware = isMethod(HTTP_METHOD.get);

/**
 * Endpoint middleware allowing only HTTP `HEAD` requests.
 *
 * @example
 * ```ts
 * import { isHEAD, useMiddleware } from "ttunlov:webapp/middleware";
 * import { defineEndpoint } from "ttunlov:webapp/router";
 *
 * const routes = useMiddleware([isHEAD], defineEndpoint("/health", () => new Response(null)));
 * ```
 */
export const isHEAD: Middleware = isMethod(HTTP_METHOD.head);

/**
 * Endpoint middleware allowing only HTTP `OPTIONS` requests.
 *
 * @example
 * ```ts
 * import { isOPTIONS, useMiddleware } from "ttunlov:webapp/middleware";
 * import { defineEndpoint } from "ttunlov:webapp/router";
 *
 * const routes = useMiddleware([isOPTIONS], defineEndpoint("/items", () => new Response(null, { status: 204 })));
 * ```
 */
export const isOPTIONS: Middleware = isMethod(HTTP_METHOD.options);

/**
 * Endpoint middleware allowing only HTTP `PATCH` requests.
 *
 * @example
 * ```ts
 * import { isPATCH, useMiddleware } from "ttunlov:webapp/middleware";
 * import { defineEndpoint } from "ttunlov:webapp/router";
 *
 * const routes = useMiddleware([isPATCH], defineEndpoint("/items/:id", () => new Response("updated")));
 * ```
 */
export const isPATCH: Middleware = isMethod(HTTP_METHOD.patch);

/**
 * Endpoint middleware allowing only HTTP `POST` requests.
 *
 * @example
 * ```ts
 * import { isPOST, useMiddleware } from "ttunlov:webapp/middleware";
 * import { defineEndpoint } from "ttunlov:webapp/router";
 *
 * const routes = useMiddleware([isPOST], defineEndpoint("/items", () => new Response("created", { status: 201 })));
 * ```
 */
export const isPOST: Middleware = isMethod(HTTP_METHOD.post);

/**
 * Endpoint middleware allowing only HTTP `PUT` requests.
 *
 * @example
 * ```ts
 * import { isPUT, useMiddleware } from "ttunlov:webapp/middleware";
 * import { defineEndpoint } from "ttunlov:webapp/router";
 *
 * const routes = useMiddleware([isPUT], defineEndpoint("/items/:id", () => new Response("replaced")));
 * ```
 */
export const isPUT: Middleware = isMethod(HTTP_METHOD.put);

/**
 * Endpoint middleware allowing only HTTP `TRACE` requests.
 *
 * @example
 * ```ts
 * import { isTRACE, useMiddleware } from "ttunlov:webapp/middleware";
 * import { defineEndpoint } from "ttunlov:webapp/router";
 *
 * const routes = useMiddleware([isTRACE], defineEndpoint("/debug", () => new Response("ok")));
 * ```
 */
export const isTRACE: Middleware = isMethod(HTTP_METHOD.trace);
