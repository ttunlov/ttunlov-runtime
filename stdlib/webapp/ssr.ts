/**
 * `ttunlov:webapp/ssr`: Server-side Svelte 5 HTML rendering (`createSSRWebApp`,
 * `serveSSRWebApp`, `withSSR`, `renderView`) for `ttunlov:webapp/svelte`
 * routes, preserving `AsyncContext` across `experimental.async` SSR and
 * stamping active CSP nonces onto `<head>` `<style>` and `<script>` tags.
 *
 * @module
 */

import type { RenderOutput, SyncRenderOutput } from "svelte/server";
import "svelte/internal/flags/async";
import { render } from "svelte/server";

import type { Middleware } from "ttunlov:webapp/middleware";
import type { RequestContext } from "ttunlov:webapp/request";
import type { EndpointCallback, Route, RouteItem } from "ttunlov:webapp/router";
import type {
  WebApp,
  WebAppErrorHandler,
  WebAppNotFoundHandler,
  WebAppServeOptions,
  WebAppServer,
} from "ttunlov:webapp/server";
import type { ComponentInput, RouteContext, ViewComponent, ViewRoute } from "ttunlov:webapp/svelte";
import { encodeText } from "ttunlov:encoding/entities";
import { HTTP_METHOD, HTTPRedirect } from "ttunlov:net/_http/types";
import {
  bindWebAppServer,
  resolveNotFoundHandler,
  splitServeOptions,
  wrapWithLiveReloadRoutes,
} from "ttunlov:webapp/_internal/server";
import {
  createUTF8HTMLResponse,
  extractErrorStatus,
  ROUTE_CONTEXT_KEY,
} from "ttunlov:webapp/_internal/shared";
import { withRequestContext } from "ttunlov:webapp/request";
import { defineRouter } from "ttunlov:webapp/router";
import { getCSPNonce } from "ttunlov:webapp/security";
import { createWebApp } from "ttunlov:webapp/server";
import { isViewRoute, resolveComponentInput } from "ttunlov:webapp/svelte";

/**
 * Options accepted by `renderView()`.
 *
 * @example
 * ```ts
 * import type { RenderViewOptions } from "ttunlov:webapp/ssr";
 *
 * const options: RenderViewOptions<{ readonly pathname: string }> = {
 *   lang: "en",
 *   props: { pathname: "/missing" },
 *   status: 404,
 * };
 * console.log(options.status);
 * ```
 */
export interface RenderViewOptions<Props extends object = Record<string, unknown>> {
  /** Additional HTTP response headers merged onto the rendered HTML response. */
  readonly headers?: HeadersInit;
  /**
   * Document `lang` attribute used when wrapping component fragments.
   *
   * @default `"en"`
   */
  readonly lang?: string;
  /** Optional enclosing layout components (outermost -> innermost). */
  readonly layouts?: readonly ComponentInput<never>[];
  /** Props passed to the rendered view component. */
  readonly props?: Props;
  /**
   * HTTP status code for the rendered response.
   *
   * @default `200`
   */
  readonly status?: number;
}

/**
 * Configuration options accepted by `serveSSRWebApp()`.
 *
 * @example
 * ```ts
 * import type { ServeSSRWebAppOptions } from "ttunlov:webapp/ssr";
 * import { defineView } from "ttunlov:webapp/svelte";
 *
 * const options: ServeSSRWebAppOptions = {
 *   port: 3000,
 *   routes: [defineView("/", () => import("./HomeView.svelte"))],
 * };
 * console.log(options.port);
 * ```
 */
export interface ServeSSRWebAppOptions extends SSRWebAppOptions, WebAppServeOptions {}

/**
 * Configuration options accepted by `createSSRWebApp()`.
 *
 * @example
 * ```ts
 * import type { SSRWebAppOptions } from "ttunlov:webapp/ssr";
 * import { defineView } from "ttunlov:webapp/svelte";
 *
 * const options: SSRWebAppOptions = {
 *   hotReload: false,
 *   routes: [defineView("/", () => import("./HomeView.svelte"))],
 * };
 * console.log(options.routes.length);
 * ```
 */
export interface SSRWebAppOptions {
  /**
   * Mount the SSE live-reload channel and inject the live-reload script into HTML responses.
   *
   * @default `false`
   */
  readonly hotReload?: boolean;
  /** Optional global endpoint middlewares applied across every route. */
  readonly middleware?: readonly Middleware<EndpointCallback>[];
  /** Optional Svelte 5 component rendered with HTTP `404` when no route matches (ignored when `onNotFound` is provided). */
  readonly notFound?: ComponentInput;
  /** Optional custom error handler invoked when a route throws an unhandled error. */
  readonly onError?: WebAppErrorHandler;
  /** Optional custom fallback handler invoked when no route matches. */
  readonly onNotFound?: WebAppNotFoundHandler;
  /**
   * SSE endpoint pathname used when `hotReload` is `true`.
   *
   * @default `"/__ttunlov_reload"`
   */
  readonly reloadPath?: string;
  /** Routes, groups, layouts, boundaries, endpoints, and Svelte views to serve. */
  readonly routes: readonly RouteItem[];
}

type ServerComponentFunction = (renderer: unknown, props: Record<string, unknown>) => void;

interface ServerRendererLike {
  push(chunk: string): void;
}

function createChildrenRenderer(
  childFunction: ServerComponentFunction,
  childProps: Record<string, unknown>,
): (childRenderer: unknown) => void {
  return (childRenderer: unknown): void => {
    const renderer = childRenderer as ServerRendererLike;
    // Wrap each layout slot in a hydration comment pair so client-side
    // `svelteComponent` can swap child views without unmounting shared layouts.
    renderer.push("<!--[-->");
    childFunction(childRenderer, childProps);
    renderer.push("<!--]-->");
  };
}

function wrapWithLayout(
  layoutComponent: ViewComponent,
  childComponent: ViewComponent,
  childProps: Record<string, unknown>,
): ViewComponent {
  const layoutFunction = layoutComponent as unknown as ServerComponentFunction;
  const childFunction = childComponent as unknown as ServerComponentFunction;
  const children = createChildrenRenderer(childFunction, childProps);
  const composed: ServerComponentFunction = (renderer, props) => {
    layoutFunction(renderer, { ...props, children });
  };
  return composed as unknown as ViewComponent;
}

function composeResolvedLayouts(
  leaf: ViewComponent,
  layouts: readonly (ViewComponent | null)[],
  leafProps: Record<string, unknown>,
): { readonly component: ViewComponent; readonly props: Record<string, unknown> } {
  let composed = leaf;
  let currentProps = leafProps;
  for (let index = layouts.length - 1; index >= 0; index -= 1) {
    const layout = layouts[index];
    if (layout !== undefined && layout !== null) {
      composed = wrapWithLayout(layout, composed, currentProps);
      currentProps = {};
    }
  }
  return { component: composed, props: currentProps };
}

function buildHTMLDocument(head: string, body: string, lang = "en"): string {
  const trimmedBody = body.trimStart();
  const hasDocumentRoot =
    /^<!doctype\s+html/iu.test(trimmedBody) || /^<html[\s>]/iu.test(trimmedBody);

  if (hasDocumentRoot) {
    const withHead =
      head.length > 0 && /<\/head>/iu.test(body)
        ? body.replace(/<\/head>/iu, `${head}</head>`)
        : body;
    return /^<!doctype\s+html/iu.test(trimmedBody) ? withHead : `<!DOCTYPE html>\n${withHead}`;
  }

  const safeLang = encodeText(lang);
  return `<!DOCTYPE html>\n<html lang="${safeLang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${head}</head><body>${body}</body></html>`;
}

function injectCSPNonceIntoHead(head: string, nonce: string | undefined): string {
  if (nonce === undefined || head.length === 0) {
    return head;
  }
  return head.replaceAll(/<(style|script)(?=[\s>])(?![^>]*\bnonce=)/giu, `<$1 nonce="${nonce}"`);
}

function createHTMLResponse(
  head: string,
  body: string,
  status: number,
  options: {
    readonly headers?: HeadersInit;
    readonly isHead?: boolean;
    readonly lang?: string;
  } = {},
): Response {
  const { headers: extraHeaders, isHead = false, lang } = options;
  const html = buildHTMLDocument(injectCSPNonceIntoHead(head, getCSPNonce()), body, lang);
  return createUTF8HTMLResponse(html, {
    ...(extraHeaders === undefined ? {} : { headers: extraHeaders }),
    isHead,
    status,
  });
}

function awaitRender(output: RenderOutput): Promise<SyncRenderOutput> {
  // Invoke the non-Promise `RenderOutput` thenable synchronously inside the
  // active `AsyncContext` snapshot so `getRequestContext()`, `getCookies()`,
  // `getLogger()`, and `getCSPNonce()` survive across async Svelte 5 SSR.
  const snapshot = new AsyncContext.Snapshot();
  return new Promise<SyncRenderOutput>((resolve, reject) => {
    snapshot.run(() => {
      output.then(resolve, reject);
    });
  });
}

function createServerRouteContext(context: RequestContext): RouteContext {
  return {
    match: context.match,
    parameters: context.parameters,
    url: context.url,
  };
}

function createSSRViewCallback(route: ViewRoute): EndpointCallback {
  const { boundaries, context: routeContext, lang, layouts, view } = route;
  return withRequestContext(async (context) => {
    const method = context.request.method;
    if (method !== HTTP_METHOD.get && method !== HTTP_METHOD.head) {
      return;
    }
    const isHead = method === HTTP_METHOD.head;
    const svelteContext = new Map<unknown, unknown>([
      ...routeContext,
      [ROUTE_CONTEXT_KEY, createServerRouteContext(context)],
    ]);

    try {
      const [resolvedView, resolvedLayouts] = await Promise.all([
        resolveComponentInput(view),
        Promise.all(layouts.map((layout) => resolveComponentInput(layout))),
      ]);
      if (resolvedView === null) {
        return null;
      }

      const composed = composeResolvedLayouts(resolvedView, resolvedLayouts, {});
      const output = await awaitRender(
        render(composed.component, {
          context: svelteContext,
          props: composed.props,
        }),
      );
      return createHTMLResponse(output.head, output.body, 200, {
        isHead,
        ...(lang === undefined ? {} : { lang }),
      });
    } catch (thrownError) {
      if (thrownError instanceof HTTPRedirect) {
        return thrownError.toResponse();
      }
      if (boundaries.length === 0) {
        throw thrownError;
      }

      const innermostBoundary = boundaries.at(-1);
      if (innermostBoundary === undefined) {
        throw thrownError;
      }
      const resolvedBoundary = await resolveComponentInput(innermostBoundary);
      if (resolvedBoundary === null) {
        throw thrownError;
      }

      const output = await awaitRender(
        render(resolvedBoundary, {
          context: svelteContext,
          props: { error: thrownError },
        }),
      );
      return createHTMLResponse(output.head, output.body, extractErrorStatus(thrownError), {
        isHead,
        ...(lang === undefined ? {} : { lang }),
      });
    }
  });
}

function attachSSRCallback(route: Route): Route {
  if (!isViewRoute(route)) {
    return route;
  }
  const ssrRoute: ViewRoute = {
    ...route,
    callback: createSSRViewCallback(route),
  };
  return ssrRoute;
}

/**
 * Creates a server-side rendered `WebApp` from `options.routes`, automatically
 * attaching `withSSR()` to every `ViewRoute`, optional `middleware`, optional
 * Svelte `notFound` rendering, and optional browser live-reload (`hotReload`).
 *
 * @param options Routes, optional middleware, `notFound`, `onNotFound`, `onError`, and `hotReload` settings.
 * @returns Immutable `WebApp` handle ready for `serve({ onRequest: app.fetch })`.
 *
 * @example
 * ```ts
 * import { createSSRWebApp } from "ttunlov:webapp/ssr";
 * import { defineView } from "ttunlov:webapp/svelte";
 *
 * const app = createSSRWebApp({
 *   routes: [defineView("/", () => import("./HomeView.svelte"))],
 * });
 * console.log(typeof app.fetch);
 * ```
 */
export function createSSRWebApp(options: SSRWebAppOptions): WebApp {
  const {
    hotReload = false,
    middleware,
    notFound,
    onError,
    onNotFound,
    reloadPath,
    routes,
  } = options;

  const ssrRoutes = withSSR(...routes);
  const finalRoutes = hotReload ? wrapWithLiveReloadRoutes(ssrRoutes, reloadPath) : ssrRoutes;
  const resolvedOnNotFound = resolveNotFoundHandler(onNotFound, notFound, (component, pathname) =>
    renderView(component, { props: { pathname }, status: 404 }),
  );

  return createWebApp({
    ...(middleware === undefined ? {} : { middleware }),
    ...(onError === undefined ? {} : { onError }),
    ...(resolvedOnNotFound === undefined ? {} : { onNotFound: resolvedOnNotFound }),
    router: finalRoutes,
  });
}

/**
 * Creates a server-side rendered `WebApp` via `createSSRWebApp()` and binds it
 * to an HTTP server via `ttunlov:net/http`'s `serve()`.
 *
 * @param options SSR routes, optional middleware/notFound/error/hotReload settings, and HTTP binding options (`hostname`, `port`, `tls`).
 * @returns Active `WebAppServer` handle (`await using server = await serveSSRWebApp(...)`).
 *
 * @example
 * ```ts
 * import { serveSSRWebApp } from "ttunlov:webapp/ssr";
 * import { defineView } from "ttunlov:webapp/svelte";
 *
 * async function boot(): Promise<void> {
 *   await using server = await serveSSRWebApp({
 *     hostname: "127.0.0.1",
 *     port: 0,
 *     routes: [defineView("/", () => import("./HomeView.svelte"))],
 *   });
 *   console.log(`Listening on http://${server.hostname}:${server.port}`);
 * }
 * console.log(typeof boot);
 * ```
 */
export function serveSSRWebApp(options: ServeSSRWebAppOptions): Promise<WebAppServer> {
  const { appOptions, serveOptions } = splitServeOptions(options);
  const app = createSSRWebApp(appOptions);
  return bindWebAppServer(app, serveOptions);
}

/**
 * Renders a Svelte 5 component directly into an HTML `Response` using the
 * standard HTML5 document shell, optional `layouts`, and active CSP nonce
 * (when `createCSPMiddleware` is active).
 *
 * Ideal for `createWebApp({ onNotFound, onError })` handlers and re-rendering
 * forms with validation errors (such as HTTP `422`) on `POST` endpoints.
 *
 * @param component Direct Svelte 5 component, ESM module, or lazy loader callback.
 * @param options Optional `props`, `layouts`, `status`, `headers`, and `lang`.
 * @returns Rendered HTML `Response`.
 * @throws `TypeError` When `component` resolves to `null`.
 *
 * @example
 * ```ts
 * import { renderView } from "ttunlov:webapp/ssr";
 * import type { ViewComponent } from "ttunlov:webapp/svelte";
 *
 * async function renderNotFound(NotFoundPage: ViewComponent, pathname: string): Promise<Response> {
 *   return renderView(NotFoundPage, { props: { pathname }, status: 404 });
 * }
 * console.log(typeof renderNotFound);
 * ```
 */
export async function renderView<Props extends object = Record<string, unknown>>(
  component: ComponentInput<Props>,
  options: RenderViewOptions<Props> = {},
): Promise<Response> {
  const { headers, lang, layouts = [], props, status = 200 } = options;
  const resolved = await resolveComponentInput(component as unknown as ComponentInput);
  if (resolved === null) {
    throw new TypeError("renderView() component resolved to null");
  }

  const leafProps = (props ?? {}) as Record<string, unknown>;
  const resolvedLayouts = await Promise.all(
    layouts.map((layout) => resolveComponentInput(layout as unknown as ComponentInput)),
  );
  const composed = composeResolvedLayouts(resolved, resolvedLayouts, leafProps);
  const output = await awaitRender(render(composed.component, { props: composed.props }));
  return createHTMLResponse(output.head, output.body, status, {
    ...(headers === undefined ? {} : { headers }),
    ...(lang === undefined ? {} : { lang }),
  });
}

/**
 * Attaches Svelte 5 server-side rendering handlers (`svelte/server` `render()`)
 * to every `ViewRoute` in `routes`, leaving non-view routes unchanged.
 *
 * @param routes Routes, groups, layouts, or boundaries to enable for SSR.
 * @returns Flat read-only array of routes with SSR callbacks attached to every `ViewRoute`.
 *
 * @example
 * ```ts
 * import { createWebApp } from "ttunlov:webapp/server";
 * import { withSSR } from "ttunlov:webapp/ssr";
 * import { defineView } from "ttunlov:webapp/svelte";
 *
 * const router = withSSR(defineView("/", () => import("./HomeView.svelte")));
 * const app = createWebApp({ router });
 * console.log(typeof app.fetch);
 * ```
 */
export function withSSR(...routes: readonly RouteItem[]): readonly Route[] {
  return defineRouter(...routes).map((route) => attachSSRCallback(route));
}
