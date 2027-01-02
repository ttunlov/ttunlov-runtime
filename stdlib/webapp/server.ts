/**
 * Composable request dispatcher (`createWebApp`,
 * `matchRoute`) and HTTP server helper (`serveWebApp`) for `ttunlov:webapp/*`.
 * Produces a standard `.fetch` handler that plugs into `ttunlov:net/http`'s
 * `serve({ onRequest })` or `createRPCClient(path, { baseURL, fetch })`, or
 * binds directly with `serveWebApp()`.
 *
 * @module ttunlov:webapp/server
 */

import type { HTTPServeOptions, HTTPServer } from "ttunlov:net/http";
import type { Disposable } from "ttunlov:shared/types";
import type { Middleware } from "ttunlov:webapp/middleware";
import type { Router } from "ttunlov:webapp/router";
import { HTTPError, HTTPRedirect } from "ttunlov:net/_http/types";
import { toURL } from "ttunlov:platform/url";
import { runWithAppFetch } from "ttunlov:webapp/_internal/scopes";
import { bindWebAppServer, splitServeOptions } from "ttunlov:webapp/_internal/server";
import { createHeadersFromInput, extractErrorStatus } from "ttunlov:webapp/_internal/shared";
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
  readonly fetch: (
    input: RequestInfo | URL,
    init?: Readonly<Omit<RequestInit, "headers">> & {
      readonly headers?:
        | Headers
        | Readonly<Record<string, string>>
        | readonly (readonly [string, string])[];
    },
  ) => Promise<Response>;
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
 * HTTP binding options accepted by `serveWebApp()`, `serveSSRWebApp()`,
 * `serveSSGWebApp()`, `serveSPAWebApp()`, and `serveMPAWebApp()`.
 *
 * @example
 * ```ts
 * import type { WebAppServeOptions } from "ttunlov:webapp/server";
 *
 * const options: WebAppServeOptions = {
 *   hostname: "127.0.0.1",
 *   port: 3000,
 * };
 * console.log(options.port);
 * ```
 */
export type WebAppServeOptions = Omit<HTTPServeOptions, "onRequest">;

/**
 * Active HTTP server handle returned by `serveWebApp()`, `serveSSRWebApp()`,
 * `serveSSGWebApp()`, `serveSPAWebApp()`, and `serveMPAWebApp()`.
 *
 * Extends `HTTPServer` with the underlying `app` handle, and disposes both the
 * HTTP listener and `app` (when `Disposable`) on `[Symbol.asyncDispose]()`.
 *
 * @example
 * ```ts
 * import { defineEndpoint, defineRouter } from "ttunlov:webapp/router";
 * import { serveWebApp } from "ttunlov:webapp/server";
 * import type { WebAppServer } from "ttunlov:webapp/server";
 *
 * async function boot(): Promise<void> {
 *   await using server: WebAppServer = await serveWebApp({
 *     port: 0,
 *     router: defineRouter(defineEndpoint("/health", () => new Response("ok"))),
 *   });
 *   console.log(server.port, typeof server.app.fetch);
 * }
 * console.log(typeof boot);
 * ```
 */
export interface WebAppServer<AppType extends WebApp = WebApp> extends HTTPServer {
  /** Underlying `WebApp` (or `DisposableWebApp`) bound to this server. */
  readonly app: AppType;
}

/**
 * Configuration options accepted by `serveWebApp()`.
 *
 * @example
 * ```ts
 * import { defineEndpoint, defineRouter } from "ttunlov:webapp/router";
 * import type { ServeWebAppOptions } from "ttunlov:webapp/server";
 *
 * const router = defineRouter(defineEndpoint("/health", () => new Response("ok")));
 * const options: ServeWebAppOptions<typeof router> = { port: 3000, router };
 * console.log(options.port);
 * ```
 */
export interface ServeWebAppOptions<RouterType extends Router = Router>
  extends WebAppOptions<RouterType>, WebAppServeOptions {}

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
  readonly middleware?: readonly Middleware[];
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
 * `createRPCClient(path, { baseURL, fetch: app.fetch })`, or use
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
function toRequestInit(
  init: Readonly<Omit<RequestInit, "headers">> & {
    readonly headers?:
      | Headers
      | Readonly<Record<string, string>>
      | readonly (readonly [string, string])[];
  },
): RequestInit {
  const { headers, ...rest } = init;
  return headers === undefined ? rest : { ...rest, headers: createHeadersFromInput(headers) };
}

export function createWebApp<RouterType extends Router>(
  options: WebAppOptions<RouterType>,
): WebApp<RouterType> {
  const { middleware, onError, onNotFound, router } = options;
  const activeRouter =
    middleware !== undefined && middleware.length > 0
      ? // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- useMiddleware preserves RouterType route shapes
        (useMiddleware(middleware, router) as unknown as RouterType)
      : router;

  const handleFetch = (
    input: RequestInfo | URL,
    init?: Readonly<Omit<RequestInit, "headers">> & {
      readonly headers?:
        | Headers
        | Readonly<Record<string, string>>
        | readonly (readonly [string, string])[];
    },
  ): Promise<Response> =>
    runWithAppFetch(handleFetch, async () => {
      const request =
        input instanceof Request
          ? input
          : new Request(input, init === undefined ? undefined : toRequestInit(init));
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
          return onError(thrownError, request);
        }
        return createDefaultErrorResponse(thrownError);
      }
    });

  return {
    fetch: handleFetch,
    match(request: Request): Promise<Response | null | void> {
      return matchRoute(activeRouter, request);
    },
    router: activeRouter,
  };
}

/**
 * Creates a `WebApp` via `createWebApp()` and binds it to an HTTP server via
 * `ttunlov:net/http`'s `serve()`.
 *
 * @param options Router, optional `middleware` / `onNotFound` / `onError` handlers, and HTTP binding options (`hostname`, `port`, `tls`).
 * @returns Active `WebAppServer` handle (`await using server = await serveWebApp(...)`).
 *
 * @example
 * ```ts
 * import { defineEndpoint, defineRouter } from "ttunlov:webapp/router";
 * import { serveWebApp } from "ttunlov:webapp/server";
 *
 * async function boot(): Promise<void> {
 *   await using server = await serveWebApp({
 *     hostname: "127.0.0.1",
 *     port: 0,
 *     router: defineRouter(defineEndpoint("/health", () => Response.json({ ok: true }))),
 *   });
 *   console.log(`Listening on http://${server.hostname}:${server.port}`);
 * }
 * console.log(typeof boot);
 * ```
 */
export function serveWebApp<RouterType extends Router>(
  options: ServeWebAppOptions<RouterType>,
): Promise<WebAppServer<WebApp<RouterType>>> {
  const { appOptions, serveOptions } = splitServeOptions(options);
  const app = createWebApp(appOptions);
  return bindWebAppServer(app, serveOptions);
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
        parameters: found.match.pathname.groups ?? {},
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
    const { promise, reject } = Promise.withResolvers<Response>();
    reject(error);
    return promise;
  }
}
