/**
 * `ttunlov:webapp/server`: Composable, transport-agnostic request dispatcher
 * (`createWebApp`, `matchRoute`) for `ttunlov:webapp/*`. Produces a standard
 * `.fetch` handler that plugs into `ttunlov:net/http`'s `serve({ onRequest })`
 * or `createRPCClient(baseURL, path, { fetch })` without binding sockets itself.
 */

import type { Disposable } from "ttunlov:shared/types";
import type { Middleware } from "ttunlov:webapp/middleware";
import type { EndpointCallback, Router } from "ttunlov:webapp/router";
import { HTTPError, HTTPRedirect } from "ttunlov:net/_http/types";
import { toURL } from "ttunlov:platform/url";
import { extractErrorStatus } from "ttunlov:webapp/_internal";
import { useMiddleware } from "ttunlov:webapp/middleware";
import { withRequestContext } from "ttunlov:webapp/request";

/**
 * Composable, `Disposable` web application handle returned by resource-owning
 * factories such as `createSPAWebApp()` and `createMPAWebApp()`.
 *
 * @example
 * ```ts
 * import type { DisposableWebApp } from "ttunlov:webapp/server";
 *
 * function checkDisposed(app: DisposableWebApp): boolean {
 *   return app.disposed;
 * }
 * console.log(typeof checkDisposed);
 * ```
 */
export type DisposableWebApp<RouterType extends Router = Router> = WebApp<RouterType> & Disposable;

/**
 * Composable web application handle returned by `createWebApp()`.
 *
 * @example
 * ```ts
 * import { serve } from "ttunlov:net/http";
 * import { defineEndpoint, defineRouter } from "ttunlov:webapp/router";
 * import { createWebApp } from "ttunlov:webapp/server";
 *
 * const router = defineRouter(defineEndpoint("/health", () => new Response("ok")));
 * const app = createWebApp({ router });
 * await using server = await serve({ onRequest: app.fetch, port: 0 });
 * ```
 */
export interface WebApp<RouterType extends Router = Router> {
  /** Underlying flat `Router`. */
  readonly router: RouterType;
  /**
   * Dispatches a `Request` (or `RequestInfo | URL`) and always resolves to a `Response`.
   *
   * @param input Request object, URL string, or `URL` instance.
   * @param init Optional request initialization overrides.
   * @returns Resolved HTTP `Response`.
   */
  readonly fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  /**
   * Matches a `Request` against `router`, returning a `Response`, `null` (halt), or `undefined` (fallthrough).
   *
   * @param request Incoming Web Fetch `Request`.
   * @returns Matched `Response`, `null` (explicit halt), or `undefined` (no match).
   */
  readonly match: (request: Request) => Promise<Response | null | void>;
}

/**
 * Custom error handler invoked by `WebApp.fetch()` when a matched route throws
 * an unhandled exception.
 *
 * @example
 * ```ts
 * import type { WebAppErrorHandler } from "ttunlov:webapp/server";
 *
 * const onError: WebAppErrorHandler = (error) => {
 *   const message = error instanceof Error ? error.message : "Internal Server Error";
 *   return Response.json({ error: message }, { status: 500 });
 * };
 * ```
 */
export type WebAppErrorHandler = (error: unknown, request: Request) => Promise<Response> | Response;

/**
 * Custom fallback handler invoked by `WebApp.fetch()` when no route produces a
 * `Response` (either no `URLPattern` matched or a route halted with `null`).
 *
 * @example
 * ```ts
 * import type { WebAppNotFoundHandler } from "ttunlov:webapp/server";
 *
 * const onNotFound: WebAppNotFoundHandler = (request) => {
 *   return Response.json({ notFound: new URL(request.url).pathname }, { status: 404 });
 * };
 * ```
 */
export type WebAppNotFoundHandler = (request: Request) => Promise<Response> | Response;

/**
 * Configuration options accepted by `createWebApp()`.
 *
 * @example
 * ```ts
 * import { defineEndpoint, defineRouter } from "ttunlov:webapp/router";
 * import type { WebAppOptions } from "ttunlov:webapp/server";
 *
 * const router = defineRouter(defineEndpoint("/health", () => new Response("ok")));
 * const options: WebAppOptions<typeof router> = { router };
 * ```
 */
export interface WebAppOptions<RouterType extends Router = Router> {
  /** Optional endpoint middlewares applied outermost-to-innermost across every route in `router`. */
  readonly middleware?: readonly Middleware<EndpointCallback>[];
  /** Optional handler invoked when a route throws an unhandled error. */
  readonly onError?: WebAppErrorHandler;
  /** Optional handler invoked when no route returns a `Response`. */
  readonly onNotFound?: WebAppNotFoundHandler;
  /** Flat `Router` produced by `defineRouter()`. */
  readonly router: RouterType;
}

function createDefaultErrorResponse(error: unknown): Response {
  if (error instanceof HTTPError) {
    return error.toResponse();
  }
  const status = extractErrorStatus(error);
  const message =
    error instanceof Error && error.message.length > 0 ? error.message : "Internal Server Error";
  return new Response(message, { status });
}

function findMatchingRoute(
  router: Router,
  url: URL,
  startIndex: number,
):
  | { readonly index: number; readonly match: URLPatternResult; readonly route: Router[number] }
  | undefined {
  for (let index = startIndex; index < router.length; index += 1) {
    const route = router[index];
    if (route === undefined) {
      continue;
    }
    const match = route.urlPattern.exec(url);
    if (match !== null) {
      return { index, match, route };
    }
  }
  return undefined;
}

/**
 * Creates a composable, transport-agnostic `WebApp` handle around a flat
 * `Router`. Pass `app.fetch` directly to `ttunlov:net/http`'s
 * `serve({ onRequest: app.fetch })` or
 * `createRPCClient(baseURL, path, { fetch: app.fetch })`, or use
 * `app.match(request)` to compose multiple apps together.
 *
 * @param options Router and optional `onNotFound` / `onError` handlers.
 * @returns Immutable `WebApp` handle.
 *
 * @example
 * ```ts
 * import { defineEndpoint, defineRouter } from "ttunlov:webapp/router";
 * import { createWebApp } from "ttunlov:webapp/server";
 *
 * const router = defineRouter(defineEndpoint("/health", () => Response.json({ ok: true })));
 * const app = createWebApp({ router });
 * const response = await app.fetch(new Request("https://example.test/health"));
 * ```
 */
export function createWebApp<RouterType extends Router>(
  options: WebAppOptions<RouterType>,
): WebApp<RouterType> {
  const { middleware, onError, onNotFound, router } = options;
  const activeRouter =
    middleware !== undefined && middleware.length > 0
      ? (useMiddleware(middleware, router) as unknown as RouterType)
      : router;

  return {
    async fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
      const request = input instanceof Request ? input : new Request(input, init);
      try {
        const outcome = await matchRoute(activeRouter, request);
        if (outcome instanceof Response) {
          return outcome;
        }
        if (onNotFound !== undefined) {
          return await onNotFound(request);
        }
        return new Response("Not Found", { status: 404 });
      } catch (thrownError) {
        if (thrownError instanceof HTTPRedirect) {
          return thrownError.toResponse();
        }
        if (onError !== undefined) {
          return await onError(thrownError, request);
        }
        return createDefaultErrorResponse(thrownError);
      }
    },
    match(request: Request): Promise<Response | null | void> {
      return matchRoute(activeRouter, request);
    },
    router: activeRouter,
  };
}

/**
 * Linearly matches `request` against every compiled `Route` in `router`,
 * executing each matching callback inside `withRequestContext`.
 *
 * Returning `undefined` (or `void`) from a route callback falls through to the
 * next matching route. Returning `null` stops matching immediately without a
 * response. Returning a `Response` completes the match.
 *
 * @param router Flat `Router` to match against.
 * @param request Incoming Web Fetch `Request`.
 * @returns Matched `Response`, `null` (explicit halt), or `undefined` (no match).
 *
 * @example
 * ```ts
 * import { defineEndpoint, defineRouter } from "ttunlov:webapp/router";
 * import { matchRoute } from "ttunlov:webapp/server";
 *
 * const router = defineRouter(defineEndpoint("/health", () => new Response("ok")));
 * const response = await matchRoute(router, new Request("https://example.test/health"));
 * ```
 */
export function matchRoute(router: Router, request: Request): Promise<Response | null | void> {
  try {
    const url = toURL(request.url);

    const dispatchFrom = async (startIndex: number): Promise<Response | null | void> => {
      const found = findMatchingRoute(router, url, startIndex);
      if (found === undefined) {
        return undefined;
      }

      const wrapped = withRequestContext(found.route.callback);
      const outcome = await wrapped({
        match: found.match,
        parameters: (found.match.pathname.groups ?? {}) as Readonly<Record<string, string>>,
        request,
        url,
      });

      if (outcome !== undefined) {
        return outcome;
      }
      return dispatchFrom(found.index + 1);
    };

    return dispatchFrom(0);
  } catch (error: unknown) {
    return Promise.reject(error);
  }
}
