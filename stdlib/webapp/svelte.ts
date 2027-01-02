/**
 * `ttunlov:webapp/svelte`: Browser-safe, isomorphic Svelte 5 view, layout,
 * error boundary, and route context APIs (`createContext`, `defineView`,
 * `defineLayout`, `defineBoundary`, `defineContext`, `getRouteContext`,
 * `isViewRoute`, `resolveComponentInput`) shared between server-side rendering
 * (`ttunlov:webapp/ssr`) and browser SPA / hybrid-MPA clients.
 *
 * @module
 */

import type { Component } from "svelte";
import { getContext, hasContext, setContext } from "svelte";

import type { Route, RouteItem } from "ttunlov:webapp/router";
import type { MapRouteParameters } from "ttunlov:webapp/types";
import { HTTP_METHOD } from "ttunlov:net/_http/types";
import { ROUTE_CONTEXT_KEY } from "ttunlov:webapp/_internal/shared";
import { defineRouter } from "ttunlov:webapp/router";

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
 * Isomorphic route context exposed via `getRouteContext()` inside Svelte 5
 * views, layouts, and error boundaries rendered by `withSSR()` or mounted by
 * `mountApp()` / `hydrateApp()`.
 *
 * @example
 * ```ts
 * import type { RouteContext } from "ttunlov:webapp/svelte";
 *
 * function readUserID(route: RouteContext<"/users/:id">): string {
 *   return route.parameters.id;
 * }
 * console.log(typeof readUserID);
 * ```
 */
export interface RouteContext<Path extends string = string> {
  /** Raw `URLPatternResult` from matching the active URL, or `null` when rendering a `notFound` view. */
  readonly match: {
    readonly hash: {
      readonly groups: Readonly<Record<string, string | undefined>>;
      readonly input: string;
    };
    readonly hostname: {
      readonly groups: Readonly<Record<string, string | undefined>>;
      readonly input: string;
    };
    readonly inputs: readonly URLPatternInput[];
    readonly password: {
      readonly groups: Readonly<Record<string, string | undefined>>;
      readonly input: string;
    };
    readonly pathname: {
      readonly groups: Readonly<Record<string, string | undefined>>;
      readonly input: string;
    };
    readonly port: {
      readonly groups: Readonly<Record<string, string | undefined>>;
      readonly input: string;
    };
    readonly protocol: {
      readonly groups: Readonly<Record<string, string | undefined>>;
      readonly input: string;
    };
    readonly search: {
      readonly groups: Readonly<Record<string, string | undefined>>;
      readonly input: string;
    };
    readonly username: {
      readonly groups: Readonly<Record<string, string | undefined>>;
      readonly input: string;
    };
  } | null;
  /** Matched `:parameter` pathname groups extracted from `match.pathname.groups`. */
  readonly parameters: MapRouteParameters<Path>;
  /** Active `URL` (reactive in browser SPA / hybrid-MPA sessions). */
  readonly url: URL;
}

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
  /** Svelte context key/value entries seeded onto the route tree (innermost overrides outermost). */
  readonly context: Readonly<ReadonlyMap<unknown, unknown>>;
  /** Discriminant identifying a Svelte view route. */
  readonly kind: "view";
  /** Optional document `lang` attribute for wrapped component fragments. */
  readonly lang?: string;
  /** Enclosing layout components (outermost -> innermost). */
  readonly layouts: readonly ComponentInput[];
  /** Leaf Svelte view component or lazy loader callback. */
  readonly view: ComponentInput;
}

function eraseComponentInput<Props extends object>(input: ComponentInput<Props>): ComponentInput {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- erases component Props type for heterogeneous route storage
  return input as unknown as ComponentInput;
}

function unwrapComponentModule(candidate: unknown): ViewComponent | null {
  if (candidate === null || candidate === undefined) {
    return null;
  }
  if (typeof candidate === "function") {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- compiled Svelte 5 components are functions
    return candidate as ViewComponent;
  }
  if (typeof candidate === "object" && "default" in candidate) {
    const defaultExport = candidate.default;
    if (typeof defaultExport === "function") {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- ESM default export function is a Svelte 5 component
      return defaultExport as ViewComponent;
    }
  }
  throw new TypeError("View, layout, or boundary must resolve to a Svelte component");
}

function unmountedViewCallback(context: { readonly request: Request }): void {
  const method = context.request.method;
  if (method !== HTTP_METHOD.get && method !== HTTP_METHOD.head) {
    return;
  }
  throw new Error(
    "ViewRoute cannot be dispatched directly on the server; wrap view routes with withSSR() from ttunlov:webapp/ssr",
  );
}

function wrapRouteWithChain(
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
    layouts: nextLayouts,
  };
  return updatedRoute;
}

function prependViewChain(
  field: "boundaries" | "layouts",
  value: ComponentInput,
  routes: readonly RouteItem[],
): readonly Route[] {
  return defineRouter(...routes).map((route) => wrapRouteWithChain(route, field, value));
}

/**
 * Creates a type-safe Svelte 5 context helper tuple `[get, set, has, define]`
 * backed by a private `Symbol` key. Mirrors Svelte 5's `createContext()` while
 * adding a fourth `define(value, ...routes)` helper that wraps `defineContext()`
 * so route trees can seed the context directly without exposing the key.
 *
 * @returns Tuple `[get, set, has, define]` for reading, setting, checking, and route-seeding the context value.
 *
 * @example
 * ```ts
 * import { createContext, defineView } from "ttunlov:webapp/svelte";
 *
 * const [getTheme, setTheme, hasTheme, defineTheme] = createContext<{ readonly mode: string }>();
 * const routes = defineTheme(
 *   { mode: "dark" },
 *   defineView("/", () => import("./HomeView.svelte")),
 * );
 * console.log(typeof getTheme, typeof setTheme, typeof hasTheme, routes.length);
 * ```
 */
export function createContext<Value>(): readonly [
  get: () => Value,
  set: (value: Value) => Value,
  has: () => boolean,
  define: (value: Value, ...routes: readonly RouteItem[]) => readonly Route[],
] {
  const key = Symbol("ttunlov.webapp.svelte.context");

  function get(): Value {
    if (!hasContext(key)) {
      throw new Error("Context was not set in an ancestor component or via define()");
    }
    return getContext<Value>(key);
  }

  function set(value: Value): Value {
    setContext(key, value);
    return value;
  }

  function has(): boolean {
    return hasContext(key);
  }

  function define(value: Value, ...routes: readonly RouteItem[]): readonly Route[] {
    return defineContext(key, value, ...routes);
  }

  return [get, set, has, define] as const;
}

/**
 * Flattens `routes` and prepends `boundary` onto every descendant
 * `ViewRoute`'s error boundary chain (outermost -> innermost). Non-view routes
 * pass through unchanged.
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
 * console.log(guarded.length);
 * ```
 */
export function defineBoundary<Props extends object = Record<string, unknown>>(
  boundary: ComponentInput<Props>,
  ...routes: readonly RouteItem[]
): readonly Route[] {
  return prependViewChain("boundaries", eraseComponentInput(boundary), routes);
}

function attachContextToRoute(route: Route, key: unknown, value: unknown): Route {
  if (!isViewRoute(route)) {
    return route;
  }
  const merged = new Map<unknown, unknown>([[key, value]]);
  for (const [existingKey, existingValue] of route.context) {
    merged.set(existingKey, existingValue);
  }
  const updatedRoute: ViewRoute = {
    ...route,
    context: merged,
  };
  return updatedRoute;
}

/**
 * Flattens `routes` and seeds a Svelte context `(key, value)` entry onto every
 * descendant `ViewRoute`. Innermost `defineContext()` calls override outer
 * ones for the same `key`. Non-view routes pass through unchanged.
 *
 * @param key Context key passed to Svelte `getContext(key)`.
 * @param value Context value provided to descendant views, layouts, and boundaries.
 * @param routes Child routes receiving the context entry.
 * @returns Flat read-only array of routes.
 *
 * @example
 * ```ts
 * import { defineContext, defineView } from "ttunlov:webapp/svelte";
 *
 * const THEME_KEY = Symbol("theme");
 * const routes = defineContext(
 *   THEME_KEY,
 *   { mode: "dark" },
 *   defineView("/", () => import("./HomeView.svelte")),
 * );
 * console.log(routes.length);
 * ```
 */
export function defineContext(
  key: unknown,
  value: unknown,
  ...routes: readonly RouteItem[]
): readonly Route[] {
  return defineRouter(...routes).map((route) => attachContextToRoute(route, key, value));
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
 * console.log(section.length);
 * ```
 */
export function defineLayout<Props extends object = Record<string, unknown>>(
  layout: ComponentInput<Props>,
  ...routes: readonly RouteItem[]
): readonly Route[] {
  return prependViewChain("layouts", eraseComponentInput(layout), routes);
}

/**
 * Defines an isomorphic Svelte 5 view route backed by a precompiled
 * `URLPattern`. Wrap with `withSSR()` from `ttunlov:webapp/ssr` to render on
 * the server, or pass directly to a browser SPA / hybrid-MPA router.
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
 * console.log(homeRoute.path);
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
    callback: unmountedViewCallback,
    context: new Map<unknown, unknown>(),
    kind: "view",
    ...(lang === undefined ? {} : { lang }),
    layouts,
    path,
    urlPattern: new URLPattern({ pathname: path }),
    view: eraseComponentInput(view),
  };
}

/**
 * Reads the active `RouteContext` from Svelte context inside a component
 * rendered by `withSSR()` or mounted by `mountApp()` / `hydrateApp()`.
 *
 * @returns Active `RouteContext` typed for `Path`.
 * @throws `Error` When called outside a Svelte component tree rendered by `withSSR()`, `mountApp()`, or `hydrateApp()`.
 *
 * @example
 * ```ts
 * import { getRouteContext } from "ttunlov:webapp/svelte";
 *
 * function readActivePathname(): string {
 *   return getRouteContext().url.pathname;
 * }
 * console.log(typeof readActivePathname);
 * ```
 */
export function getRouteContext<Path extends string = string>(): RouteContext<Path> {
  const context = getContext<RouteContext<Path> | undefined>(ROUTE_CONTEXT_KEY);
  if (context === undefined) {
    throw new Error(
      "getRouteContext() must be called inside a component rendered by withSSR(), mountApp(), or hydrateApp()",
    );
  }
  return context;
}

/**
 * Type guard returning `true` when `route` is a Svelte `ViewRoute` produced by
 * `defineView()`.
 *
 * @param route Compiled `Route` entry to inspect.
 * @returns `true` if `route` is a `ViewRoute`.
 *
 * @example
 * ```ts
 * import { defineEndpoint } from "ttunlov:webapp/router";
 * import { isViewRoute } from "ttunlov:webapp/svelte";
 *
 * const endpoint = defineEndpoint("/health", () => new Response("ok"));
 * console.log(isViewRoute(endpoint));
 * ```
 */
export function isViewRoute(route: Route): route is ViewRoute {
  return "kind" in route && route.kind === "view";
}

/**
 * Resolves a direct `ViewComponent`, ESM `{ default }` module, or lazy
 * zero-argument loader callback into a `ViewComponent` or `null`.
 *
 * @param input Direct component, module, or lazy loader callback.
 * @returns Resolved `ViewComponent`, or `null` if the loader returned `null`/`undefined`.
 * @throws `TypeError` When the resolved value is not a Svelte component or `{ default }` module.
 *
 * @example
 * ```ts
 * import { resolveComponentInput } from "ttunlov:webapp/svelte";
 *
 * const resolved = await resolveComponentInput(() => null);
 * console.log(resolved);
 * ```
 */
export async function resolveComponentInput(input: ComponentInput): Promise<ViewComponent | null> {
  // Zero-argument functions are component loaders (e.g. `() => import("./View.svelte")`
  // or `() => HomeView`); compiled Svelte 5 components take `($$renderer, $$props)`
  // or `($$anchor, $$props)` and therefore always have `length >= 1`.
  if (typeof input === "function" && input.length === 0) {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- zero-arg function is a lazy component loader returning a module or component
    const loaded = await (input as () => unknown)();
    return unwrapComponentModule(loaded);
  }
  return unwrapComponentModule(input);
}
