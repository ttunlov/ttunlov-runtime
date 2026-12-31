/**
 * `ttunlov:webapp/svelte`: Svelte 5 view, layout, and error boundary route
 * definitions (`defineView`, `defineLayout`, `defineBoundary`, `renderView`)
 * for `ttunlov:webapp/*`.
 */

import type { Component } from "svelte";
import type { RenderOutput, SyncRenderOutput } from "svelte/server";
import "svelte/internal/flags/async";
import { render } from "svelte/server";

import type { EndpointCallback, Route, RouteItem } from "ttunlov:webapp/router";
import { encodeText } from "ttunlov:encoding/entities";
import { encodeText as encodeUTF8Text } from "ttunlov:encoding/utf8";
import { HTTP_METHOD, HTTPRedirect } from "ttunlov:net/_http/types";
import { extractErrorStatus } from "ttunlov:webapp/_internal";
import { withRequestContext } from "ttunlov:webapp/request";
import { defineRouter } from "ttunlov:webapp/router";
import { getCSPNonce } from "ttunlov:webapp/security";

/**
 * Any compiled Svelte 5 component accepted by `defineView()`, `defineLayout()`,
 * or `defineBoundary()`.
 *
 * @example
 * ```ts
 * import type { ViewComponent } from "ttunlov:webapp/svelte";
 *
 * type AnyView = ViewComponent;
 * ```
 */
export type ViewComponent<Props extends object = Record<string, unknown>> = Component<
  Props,
  Record<string, unknown>,
  string
>;

/**
 * Direct Svelte 5 component or an ESM module whose `default` export is a
 * Svelte 5 component.
 *
 * @example
 * ```ts
 * import type { ViewComponentModule } from "ttunlov:webapp/svelte";
 *
 * type LazyModule = Promise<ViewComponentModule>;
 * ```
 */
export type ViewComponentModule<Props extends object = Record<string, unknown>> =
  | ViewComponent<Props>
  | { readonly default: ViewComponent<Props> };

/**
 * Component input accepted by `defineView()`, `defineLayout()`, and
 * `defineBoundary()`: either a direct Svelte component / ESM module, or a
 * zero-argument callback (sync or async, such as `() => import("./View.svelte")`)
 * returning one.
 *
 * @example
 * ```ts
 * import type { ComponentInput } from "ttunlov:webapp/svelte";
 *
 * const lazyView: ComponentInput = () => import("./HomeView.svelte");
 * ```
 */
export type ComponentInput<Props extends object = Record<string, unknown>> =
  | ViewComponentModule<Props>
  | (() =>
      | Promise<ViewComponentModule<Props> | null | void>
      | ViewComponentModule<Props>
      | null
      | void);

/**
 * Optional configuration accepted by `defineView()`.
 *
 * @example
 * ```ts
 * import type { ViewOptions } from "ttunlov:webapp/svelte";
 *
 * const options: ViewOptions = {
 *   lang: "en",
 * };
 * ```
 */
export interface ViewOptions {
  /**
   * Document `lang` attribute used when wrapping component fragments.
   *
   * @default `"en"`
   */
  readonly lang?: string;
}

/**
 * Compiled, flat Svelte view route produced by `defineView()` and enriched with
 * enclosing `defineLayout()` and `defineBoundary()` chains.
 *
 * @example
 * ```ts
 * import type { ViewRoute } from "ttunlov:webapp/svelte";
 *
 * type HomeViewRoute = ViewRoute<"/">;
 * ```
 */
export interface ViewRoute<Path extends string = string> extends Route<Path> {
  /** Enclosing error boundary components (outermost -> innermost). */
  readonly boundaries: readonly ComponentInput[];
  /** Discriminant identifying a Svelte view route. */
  readonly kind: "view";
  /** Optional document `lang` attribute for wrapped component fragments. */
  readonly lang?: string;
  /** Enclosing layout components (outermost -> innermost). */
  readonly layouts: readonly ComponentInput[];
  /** Leaf Svelte view component or lazy loader callback. */
  readonly view: ComponentInput;
}

/**
 * Options accepted by `renderView()`.
 *
 * @example
 * ```ts
 * import type { RenderViewOptions } from "ttunlov:webapp/svelte";
 *
 * const options: RenderViewOptions<{ readonly pathname: string }> = {
 *   lang: "en",
 *   props: { pathname: "/missing" },
 *   status: 404,
 * };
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

type ServerComponentFunction = (renderer: unknown, props: Record<string, unknown>) => void;

function isViewRoute(route: Route): route is ViewRoute {
  return "kind" in route && (route as ViewRoute).kind === "view";
}

function unwrapComponentModule(candidate: unknown): ViewComponent | null {
  if (candidate === null || candidate === undefined) {
    return null;
  }
  if (typeof candidate === "function") {
    return candidate as ViewComponent;
  }
  if (
    typeof candidate === "object" &&
    "default" in candidate &&
    typeof (candidate as { readonly default: unknown }).default === "function"
  ) {
    return (candidate as { readonly default: ViewComponent }).default;
  }
  throw new TypeError("View, layout, or boundary must resolve to a Svelte component");
}

async function resolveComponentInput(input: ComponentInput): Promise<ViewComponent | null> {
  // Zero-argument functions are component loaders (e.g. `() => import("./View.svelte")`
  // or `() => HomeView`); compiled Svelte 5 components take `($$renderer, $$props)`
  // or `($$anchor, $$props)` and therefore always have `length >= 1`.
  if (typeof input === "function" && input.length === 0) {
    const loaded = await (input as () => unknown)();
    return unwrapComponentModule(loaded);
  }
  return unwrapComponentModule(input);
}

function createChildrenRenderer(
  childFunction: ServerComponentFunction,
  childProps: Record<string, unknown>,
): (childRenderer: unknown) => void {
  return (childRenderer: unknown): void => {
    childFunction(childRenderer, childProps);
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
  const bytes = encodeUTF8Text(html);
  const headers = new Headers(extraHeaders);
  headers.set("Content-Length", bytes.byteLength.toString());
  if (!headers.has("Content-Type")) {
    headers.set("Content-Type", "text/html; charset=utf-8");
  }
  return new Response(isHead ? null : bytes, { headers, status });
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

function createViewCallback(
  view: ComponentInput,
  layouts: readonly ComponentInput[],
  boundaries: readonly ComponentInput[],
  lang?: string,
): EndpointCallback {
  return withRequestContext(async (context) => {
    const method = context.request.method;
    if (method !== HTTP_METHOD.get && method !== HTTP_METHOD.head) {
      return;
    }
    const isHead = method === HTTP_METHOD.head;

    try {
      const [resolvedView, resolvedLayouts] = await Promise.all([
        resolveComponentInput(view),
        Promise.all(layouts.map((layout) => resolveComponentInput(layout))),
      ]);
      if (resolvedView === null) {
        return null;
      }

      const composed = composeResolvedLayouts(resolvedView, resolvedLayouts, {});
      const output = await awaitRender(render(composed.component, { props: composed.props }));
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

/**
 * Renders a Svelte 5 component directly into an HTML `Response` using the
 * standard HTML5 document shell, optional `layouts`, active `RequestContext`
 * (when called inside a request), and active CSP nonce (when `createCSPMiddleware`
 * is active).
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
 * import { renderView, type ViewComponent } from "ttunlov:webapp/svelte";
 *
 * async function renderNotFound(NotFoundPage: ViewComponent, pathname: string): Promise<Response> {
 *   return renderView(NotFoundPage, { props: { pathname }, status: 404 });
 * }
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

function wrapRouteWithLayout(
  route: Route,
  field: "boundaries" | "layouts",
  value: ComponentInput,
): Route {
  if (!isViewRoute(route)) {
    return route;
  }
  const nextLayouts = field === "layouts" ? [value, ...route.layouts] : route.layouts;
  const nextBoundaries = field === "boundaries" ? [value, ...route.boundaries] : route.boundaries;
  const updatedRoute: ViewRoute = {
    ...route,
    boundaries: nextBoundaries,
    callback: createViewCallback(route.view, nextLayouts, nextBoundaries, route.lang),
    layouts: nextLayouts,
  };
  return updatedRoute;
}

function prependViewChain(
  field: "boundaries" | "layouts",
  value: ComponentInput,
  routes: readonly RouteItem[],
): readonly Route[] {
  return defineRouter(...routes).map((route) => wrapRouteWithLayout(route, field, value));
}

/**
 * Defines a Svelte 5 view route backed by a precompiled `URLPattern`.
 * Accepts either a direct Svelte component or a zero-argument callback (such
 * as `() => import("./HomeView.svelte")`) returning one, and renders it with
 * `RequestContext` available via `getRequestContext()`.
 *
 * @param path Pathname pattern (for example `"/users/:id"`).
 * @param view Direct Svelte component or lazy loader callback.
 * @param options Optional document language (`lang`).
 * @returns Compiled `ViewRoute` entry.
 *
 * @example
 * ```ts
 * import { defineView } from "ttunlov:webapp/svelte";
 *
 * const homeRoute = defineView("/", () => import("./HomeView.svelte"));
 * ```
 */
export function defineView<
  const Path extends string,
  Props extends object = Record<string, unknown>,
>(path: Path, view: ComponentInput<Props>, options?: ViewOptions): ViewRoute<Path> {
  const layouts: readonly ComponentInput[] = [];
  const boundaries: readonly ComponentInput[] = [];
  const lang = options?.lang;
  return {
    boundaries,
    callback: createViewCallback(view as unknown as ComponentInput, layouts, boundaries, lang),
    kind: "view",
    ...(lang === undefined ? {} : { lang }),
    layouts,
    path,
    urlPattern: new URLPattern({ pathname: path }),
    view: view as unknown as ComponentInput,
  };
}

/**
 * Flattens `routes` and prepends `layout` onto every descendant `ViewRoute`'s
 * layout chain (outermost -> innermost). Non-view routes pass through
 * unchanged.
 *
 * @param layout Direct Svelte layout component or lazy loader callback.
 * @param routes Child routes wrapped by `layout`.
 * @returns Flat read-only array of routes.
 *
 * @example
 * ```ts
 * import { defineLayout, defineView } from "ttunlov:webapp/svelte";
 *
 * const section = defineLayout(
 *   () => import("./AppLayout.svelte"),
 *   defineView("/", () => import("./HomeView.svelte")),
 * );
 * ```
 */
export function defineLayout<Props extends object = Record<string, unknown>>(
  layout: ComponentInput<Props>,
  ...routes: readonly RouteItem[]
): readonly Route[] {
  return prependViewChain("layouts", layout as unknown as ComponentInput, routes);
}

/**
 * Flattens `routes` and prepends `boundary` onto every descendant
 * `ViewRoute`'s error boundary chain (outermost -> innermost). When rendering
 * a view or layout throws, the innermost boundary renders with
 * `{ error: thrownError }`. Non-view routes pass through unchanged.
 *
 * @param boundary Direct Svelte error boundary component or lazy loader callback.
 * @param routes Child routes guarded by `boundary`.
 * @returns Flat read-only array of routes.
 *
 * @example
 * ```ts
 * import { defineBoundary, defineView } from "ttunlov:webapp/svelte";
 *
 * const guarded = defineBoundary(
 *   () => import("./ErrorView.svelte"),
 *   defineView("/", () => import("./HomeView.svelte")),
 * );
 * ```
 */
export function defineBoundary<Props extends object = Record<string, unknown>>(
  boundary: ComponentInput<Props>,
  ...routes: readonly RouteItem[]
): readonly Route[] {
  return prependViewChain("boundaries", boundary as unknown as ComponentInput, routes);
}
