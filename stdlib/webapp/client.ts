/**
 * `ttunlov:webapp/client`: Browser-safe Svelte 5 SPA client router and reactive
 * route context (`mountSPA`, `getRouteContext`) consuming isomorphic
 * `ttunlov:webapp/svelte` routes.
 *
 * @module
 */

import { getContext, mount, unmount } from "svelte";
import { SvelteMap } from "svelte/reactivity";

import type { AsyncDisposable } from "ttunlov:shared/types";
import type { RouteItem } from "ttunlov:webapp/router";
import type { ComponentInput, ViewComponent, ViewRoute } from "ttunlov:webapp/svelte";
import type { MapRouteParameters } from "ttunlov:webapp/types";
import { UnsupportedPlatformError } from "ttunlov:shared/errors";
import { defineRouter } from "ttunlov:webapp/router";
import { isViewRoute, resolveComponentInput } from "ttunlov:webapp/svelte";

/**
 * Navigation options accepted by `BrowserRouteContext.navigate()` and
 * `MountedSPA.navigate()`.
 *
 * @example
 * ```ts
 * import type { BrowserNavigationOptions } from "ttunlov:webapp/client";
 *
 * const options: BrowserNavigationOptions = { replace: true };
 * console.log(options.replace);
 * ```
 */
export interface BrowserNavigationOptions {
  /**
   * Use `history.replaceState()` instead of `history.pushState()`.
   *
   * @default `false`
   */
  readonly replace?: boolean;
  /** Optional state value stored on the History entry. */
  readonly state?: unknown;
}

/**
 * Reactive browser route context exposed via `getRouteContext()` inside
 * Svelte 5 views and layouts mounted by `mountSPA()`.
 *
 * @example
 * ```ts
 * import type { BrowserRouteContext } from "ttunlov:webapp/client";
 *
 * function readUserID(route: BrowserRouteContext<"/users/:id">): string {
 *   return route.parameters.id;
 * }
 * console.log(typeof readUserID);
 * ```
 */
export interface BrowserRouteContext<Path extends string = string> {
  /** Raw `URLPatternResult` from matching the active URL, or `null` when rendering a `notFound` view. */
  readonly match: URLPatternResult | null;
  /** Matched `:parameter` pathname groups extracted from `match.pathname.groups`. */
  readonly parameters: MapRouteParameters<Path>;
  /** Reactive current `URL`. */
  readonly url: URL;
  /** Programmatically navigates to a same-origin URL using the History API. */
  navigate(target: string | URL, options?: BrowserNavigationOptions): Promise<void>;
}

/**
 * Live handle returned by `mountSPA()`. Dispose with `await using` or
 * `await handle[Symbol.asyncDispose]()` to unmount the active Svelte tree and
 * remove browser event listeners.
 *
 * @example
 * ```ts
 * import type { MountedSPA } from "ttunlov:webapp/client";
 *
 * async function navigateHome(spa: MountedSPA): Promise<void> {
 *   await spa.navigate("/");
 * }
 * console.log(typeof navigateHome);
 * ```
 */
export interface MountedSPA extends AsyncDisposable {
  /** Current active `URL`. */
  readonly currentURL: URL;
  /** `true` once disposal has started. */
  readonly disposed: boolean;
  /** Programmatically navigates to a same-origin URL using the History API. */
  navigate(target: string | URL, options?: BrowserNavigationOptions): Promise<void>;
}

/**
 * Configuration options accepted by `mountSPA()`.
 *
 * @example
 * ```ts
 * import type { MountSPAOptions } from "ttunlov:webapp/client";
 * import { defineView } from "ttunlov:webapp/svelte";
 *
 * function createOptions(target: Element): MountSPAOptions {
 *   return {
 *     routes: [defineView("/", () => import("./HomeView.svelte"))],
 *     target,
 *   };
 * }
 * console.log(typeof createOptions);
 * ```
 */
export interface MountSPAOptions {
  /**
   * Optional base pathname prefix where the SPA is mounted.
   *
   * @default `"/"`
   */
  readonly basePath?: string;
  /** Optional Svelte 5 component rendered when no `ViewRoute` matches the active URL. */
  readonly notFound?: ComponentInput;
  /** Isomorphic `ttunlov:webapp/svelte` routes (`defineView`, `defineLayout`, `defineBoundary`, `defineGroup`). */
  readonly routes: readonly RouteItem[];
  /**
   * Intercept same-origin `<a href>` clicks for client-side History API navigation.
   *
   * @default `true`
   */
  readonly shouldInterceptLinks?: boolean;
  /** DOM container element to mount the SPA into. */
  readonly target: Element;
}

interface BrowserHistoryLike {
  pushState(data: unknown, unused: string, url?: string | URL | null): void;
  replaceState(data: unknown, unused: string, url?: string | URL | null): void;
}

interface BrowserLocationLike {
  readonly href: string;
}

interface BrowserWindowEnvironment {
  readonly document?: EventTarget;
  readonly history: BrowserHistoryLike;
  readonly location: BrowserLocationLike;
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
}

interface RouteSnapshot {
  readonly match: URLPatternResult | null;
  readonly parameters: Readonly<Record<string, string>>;
  readonly url: URL;
}

type ClientComponentFunction = (anchor: unknown, props: Record<string, unknown>) => unknown;

const ROUTE_CONTEXT_KEY: unique symbol = Symbol.for(
  "ttunlov.webapp.client.routeContext",
) as unknown as typeof ROUTE_CONTEXT_KEY;

function resolveBrowserEnvironment(): BrowserWindowEnvironment {
  const candidate = globalThis as unknown as Partial<BrowserWindowEnvironment>;
  if (
    candidate.location === undefined ||
    typeof candidate.location.href !== "string" ||
    candidate.history === undefined ||
    typeof candidate.history.pushState !== "function" ||
    typeof candidate.history.replaceState !== "function" ||
    typeof candidate.addEventListener !== "function" ||
    typeof candidate.removeEventListener !== "function"
  ) {
    throw new UnsupportedPlatformError(
      "mountSPA() requires a browser environment with window.location and window.history",
    );
  }
  return candidate as BrowserWindowEnvironment;
}

function normalizeBasePath(basePath: string | undefined): string {
  if (basePath === undefined || basePath.length === 0 || basePath === "/") {
    return "/";
  }
  const withLeadingSlash = basePath.startsWith("/") ? basePath : `/${basePath}`;
  const trimmed = withLeadingSlash.replace(/\/+$/u, "");
  return trimmed.length === 0 ? "/" : trimmed;
}

function stripBasePath(url: URL, basePath: string): URL | null {
  if (basePath === "/") {
    return url;
  }
  if (url.pathname === basePath) {
    const stripped = new URL(url.href);
    stripped.pathname = "/";
    return stripped;
  }
  const prefix = `${basePath}/`;
  if (!url.pathname.startsWith(prefix)) {
    return null;
  }
  const stripped = new URL(url.href);
  stripped.pathname = url.pathname.slice(basePath.length);
  return stripped;
}

function extractRouteParameters(match: URLPatternResult | null): Readonly<Record<string, string>> {
  const parameters: Record<string, string> = {};
  if (match === null) {
    return parameters;
  }
  for (const [key, value] of Object.entries(match.pathname.groups)) {
    if (value !== undefined) {
      parameters[key] = value;
    }
  }
  return parameters;
}

function createClientChildrenSnippet(
  childFunction: ClientComponentFunction,
  childProps: Record<string, unknown>,
): (childAnchor: unknown) => void {
  return (childAnchor: unknown): void => {
    childFunction(childAnchor, childProps);
  };
}

function wrapWithClientLayout(
  layoutComponent: ViewComponent,
  childComponent: ViewComponent,
  childProps: Record<string, unknown>,
): ViewComponent {
  const layoutFunction = layoutComponent as unknown as ClientComponentFunction;
  const childFunction = childComponent as unknown as ClientComponentFunction;
  const children = createClientChildrenSnippet(childFunction, childProps);
  const composed: ClientComponentFunction = (anchor, props) => {
    return layoutFunction(anchor, { ...props, children });
  };
  return composed as unknown as ViewComponent;
}

function composeClientLayouts(
  leaf: ViewComponent,
  layouts: readonly (ViewComponent | null)[],
  leafProps: Record<string, unknown>,
): { readonly component: ViewComponent; readonly props: Record<string, unknown> } {
  let composed = leaf;
  let currentProps = leafProps;
  for (let index = layouts.length - 1; index >= 0; index -= 1) {
    const layout = layouts[index];
    if (layout !== undefined && layout !== null) {
      composed = wrapWithClientLayout(layout, composed, currentProps);
      currentProps = {};
    }
  }
  return { component: composed, props: currentProps };
}

function findEnclosingAnchor(target: EventTarget | null): Element | null {
  let current: unknown = target;
  while (current !== null && current !== undefined && typeof current === "object") {
    const element = current as {
      readonly parentElement?: unknown;
      readonly tagName?: unknown;
      hasAttribute?: (name: string) => boolean;
    };
    if (
      typeof element.tagName === "string" &&
      element.tagName.toUpperCase() === "A" &&
      typeof element.hasAttribute === "function" &&
      element.hasAttribute("href")
    ) {
      return current as Element;
    }
    current = element.parentElement ?? null;
  }
  return null;
}

function hasReloadDataAttribute(anchor: Element): boolean {
  const dataset = (anchor as { readonly dataset?: Readonly<Record<string, string | undefined>> })
    .dataset;
  return dataset !== undefined && Object.hasOwn(dataset, "ttunlovReload");
}

function shouldInterceptAnchorClick(
  event: MouseEvent,
  currentURL: URL,
  basePath: string,
): URL | null {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  ) {
    return null;
  }

  const anchor = findEnclosingAnchor(event.target);
  if (anchor === null) {
    return null;
  }

  if (anchor.hasAttribute("download") || hasReloadDataAttribute(anchor)) {
    return null;
  }
  const targetAttribute = anchor.getAttribute("target");
  if (targetAttribute !== null && targetAttribute.length > 0 && targetAttribute !== "_self") {
    return null;
  }
  const relAttribute = anchor.getAttribute("rel");
  if (relAttribute !== null && /\bexternal\b/iu.test(relAttribute)) {
    return null;
  }

  const href = anchor.getAttribute("href");
  if (href === null || href.length === 0) {
    return null;
  }

  let destination: URL;
  try {
    destination = new URL(href, currentURL);
  } catch {
    return null;
  }

  if (destination.origin !== currentURL.origin) {
    return null;
  }
  if (stripBasePath(destination, basePath) === null) {
    return null;
  }
  if (
    destination.pathname === currentURL.pathname &&
    destination.search === currentURL.search &&
    destination.hash !== currentURL.hash
  ) {
    return null;
  }

  return destination;
}

/**
 * Reads the active reactive `BrowserRouteContext` from Svelte context inside a
 * component mounted by `mountSPA()`.
 *
 * @returns Active `BrowserRouteContext` typed for `Path`.
 * @throws `Error` When called outside a component tree mounted by `mountSPA()`.
 *
 * @example
 * ```ts
 * import { getRouteContext } from "ttunlov:webapp/client";
 *
 * function readActivePathname(): string {
 *   return getRouteContext().url.pathname;
 * }
 * console.log(typeof readActivePathname);
 * ```
 */
export function getRouteContext<Path extends string = string>(): BrowserRouteContext<Path> {
  const context = getContext<BrowserRouteContext<Path> | undefined>(ROUTE_CONTEXT_KEY);
  if (context === undefined) {
    throw new Error("getRouteContext() must be called inside a component mounted by mountSPA()");
  }
  return context;
}

interface MatchedViewRoute {
  readonly match: URLPatternResult;
  readonly route: ViewRoute;
}

interface MountRenderController {
  readonly notFound: ComponentInput | undefined;
  isCurrent(token: number): boolean;
  mountComponent(
    component: ViewComponent,
    props: Record<string, unknown>,
    routeContextEntries?: ReadonlyMap<unknown, unknown>,
  ): void;
  unmountActive(): Promise<void>;
}

function matchViewRoute(
  viewRoutes: readonly ViewRoute[],
  url: URL,
  basePath: string,
): MatchedViewRoute | null {
  const relativeURL = stripBasePath(url, basePath);
  if (relativeURL === null) {
    return null;
  }
  for (const route of viewRoutes) {
    const match = route.urlPattern.exec(relativeURL);
    if (match !== null) {
      return { match, route };
    }
  }
  return null;
}

async function renderMatchedView(
  matched: MatchedViewRoute | null,
  destinationURL: URL,
  token: number,
  controller: MountRenderController,
): Promise<void> {
  if (matched === null) {
    await controller.unmountActive();
    if (!controller.isCurrent(token) || controller.notFound === undefined) {
      return;
    }
    const resolvedNotFound = await resolveComponentInput(controller.notFound);
    if (!controller.isCurrent(token) || resolvedNotFound === null) {
      return;
    }
    controller.mountComponent(resolvedNotFound, { url: destinationURL });
    return;
  }

  const { boundaries, context: routeContextEntries, layouts, view } = matched.route;
  try {
    const [resolvedView, resolvedLayouts] = await Promise.all([
      resolveComponentInput(view),
      Promise.all(layouts.map((layout) => resolveComponentInput(layout))),
    ]);
    if (!controller.isCurrent(token)) {
      return;
    }
    await controller.unmountActive();
    if (!controller.isCurrent(token) || resolvedView === null) {
      return;
    }
    const composed = composeClientLayouts(resolvedView, resolvedLayouts, {});
    controller.mountComponent(composed.component, composed.props, routeContextEntries);
  } catch (thrownError: unknown) {
    if (!controller.isCurrent(token)) {
      return;
    }
    const innermostBoundary = boundaries.at(-1);
    if (innermostBoundary === undefined) {
      throw thrownError;
    }
    const resolvedBoundary = await resolveComponentInput(innermostBoundary);
    if (!controller.isCurrent(token) || resolvedBoundary === null) {
      if (resolvedBoundary === null) {
        throw thrownError;
      }
      return;
    }
    await controller.unmountActive();
    if (!controller.isCurrent(token)) {
      return;
    }
    controller.mountComponent(resolvedBoundary, { error: thrownError }, routeContextEntries);
  }
}

function attachBrowserListeners(
  browser: BrowserWindowEnvironment,
  clickTarget: EventTarget | null,
  getActiveURL: () => URL,
  basePath: string,
  onPopLocation: (url: URL) => void,
  onNavigateLink: (url: URL) => void,
): () => void {
  const onPopState = (): void => {
    onPopLocation(new URL(browser.location.href));
  };
  const onDocumentClick = (event: Event): void => {
    const destination = shouldInterceptAnchorClick(event as MouseEvent, getActiveURL(), basePath);
    if (destination === null) {
      return;
    }
    event.preventDefault();
    onNavigateLink(destination);
  };

  browser.addEventListener("popstate", onPopState);
  if (clickTarget !== null) {
    clickTarget.addEventListener("click", onDocumentClick);
  }
  return () => {
    browser.removeEventListener("popstate", onPopState);
    if (clickTarget !== null) {
      clickTarget.removeEventListener("click", onDocumentClick);
    }
  };
}

function resolveNavigationDestination(
  target: string | URL,
  browserLocationHref: string,
  activeOrigin: string,
): URL {
  const destination =
    target instanceof URL ? new URL(target.href) : new URL(target, browserLocationHref);
  if (destination.origin !== activeOrigin) {
    throw new RangeError(
      `Cannot client-navigate to cross-origin URL "${destination.href}" from "${activeOrigin}"`,
    );
  }
  return destination;
}

function createBrowserRouteContext(
  readSnapshot: () => RouteSnapshot,
  navigate: (target: string | URL, options?: BrowserNavigationOptions) => Promise<void>,
): BrowserRouteContext {
  return {
    get match() {
      return readSnapshot().match;
    },
    navigate,
    get parameters() {
      return readSnapshot().parameters;
    },
    get url() {
      return readSnapshot().url;
    },
  };
}

function updateHistoryEntry(
  browser: BrowserWindowEnvironment,
  destination: URL,
  navigationOptions: BrowserNavigationOptions,
): void {
  if (navigationOptions.replace === true) {
    browser.history.replaceState(navigationOptions.state ?? null, "", destination.href);
  } else {
    browser.history.pushState(navigationOptions.state ?? null, "", destination.href);
  }
}

function createMountedSPAHandle(state: {
  readonly dispose: () => Promise<void>;
  readonly getActiveURL: () => URL;
  readonly isDisposed: () => boolean;
  readonly navigate: (target: string | URL, options?: BrowserNavigationOptions) => Promise<void>;
}): MountedSPA {
  return {
    [Symbol.asyncDispose]: state.dispose,
    get currentURL() {
      return state.getActiveURL();
    },
    get disposed() {
      return state.isDisposed();
    },
    navigate: state.navigate,
  };
}

function mountWithRouteContext(
  component: ViewComponent,
  props: Record<string, unknown>,
  target: Element,
  routeContext: BrowserRouteContext,
  routeContextEntries?: ReadonlyMap<unknown, unknown>,
): Record<string, unknown> {
  const entries: [unknown, unknown][] =
    routeContextEntries === undefined
      ? [[ROUTE_CONTEXT_KEY, routeContext]]
      : [...routeContextEntries, [ROUTE_CONTEXT_KEY, routeContext]];
  return mount(component as unknown as Parameters<typeof mount>[0], {
    context: new Map<unknown, unknown>(entries),
    props,
    target,
  });
}

/**
 * Mounts a Svelte 5 single-page application into `options.target` using
 * isomorphic `ttunlov:webapp/svelte` routes, History API navigation, and
 * reactive `getRouteContext()` state.
 *
 * @param options Target container element, routes, optional `basePath`, `notFound`, and link interception toggle.
 * @returns Live `MountedSPA` handle implementing `AsyncDisposable`.
 * @throws `UnsupportedPlatformError` When called outside a browser environment with `location` and `history`.
 *
 * @example
 * ```ts
 * import { mountSPA } from "ttunlov:webapp/client";
 * import { defineView } from "ttunlov:webapp/svelte";
 *
 * async function boot(target: Element): Promise<void> {
 *   await mountSPA({
 *     routes: [defineView("/", () => import("./HomeView.svelte"))],
 *     target,
 *   });
 * }
 * console.log(typeof boot);
 * ```
 */
export async function mountSPA(options: MountSPAOptions): Promise<MountedSPA> {
  const browser = resolveBrowserEnvironment();
  const basePath = normalizeBasePath(options.basePath);
  const viewRoutes: readonly ViewRoute[] = defineRouter(...options.routes).filter((route) =>
    isViewRoute(route),
  );

  let isDisposed = false;
  let navigationSequence = 0;
  let mountedInstance: Record<string, unknown> | null = null;
  let activeURL = new URL(browser.location.href);

  const reactiveSnapshot = new SvelteMap<"snapshot", RouteSnapshot>([
    ["snapshot", { match: null, parameters: {}, url: activeURL }],
  ]);

  const unmountActive = async (): Promise<void> => {
    if (mountedInstance === null) {
      return;
    }
    const previous = mountedInstance;
    mountedInstance = null;
    await unmount(previous);
  };

  const renderLocation = async (destinationURL: URL): Promise<void> => {
    if (isDisposed) {
      return;
    }
    const token = navigationSequence + 1;
    navigationSequence = token;
    activeURL = destinationURL;

    const matched = matchViewRoute(viewRoutes, destinationURL, basePath);
    reactiveSnapshot.set("snapshot", {
      match: matched?.match ?? null,
      parameters: extractRouteParameters(matched?.match ?? null),
      url: destinationURL,
    });
    await renderMatchedView(matched, destinationURL, token, {
      isCurrent: (currentToken) => !isDisposed && currentToken === navigationSequence,
      mountComponent: (component, props, contextEntries) => {
        mountedInstance = mountWithRouteContext(
          component,
          props,
          options.target,
          routeContext,
          contextEntries,
        );
      },
      notFound: options.notFound,
      unmountActive,
    });
  };

  const navigate = async (
    target: string | URL,
    navigationOptions: BrowserNavigationOptions = {},
  ): Promise<void> => {
    if (isDisposed) {
      return;
    }
    const destination = resolveNavigationDestination(
      target,
      browser.location.href,
      activeURL.origin,
    );
    updateHistoryEntry(browser, destination, navigationOptions);
    await renderLocation(destination);
  };

  const routeContext = createBrowserRouteContext(
    () => reactiveSnapshot.get("snapshot") ?? { match: null, parameters: {}, url: activeURL },
    navigate,
  );
  const detachListeners = attachBrowserListeners(
    browser,
    (options.shouldInterceptLinks ?? true) ? (browser.document ?? options.target) : null,
    () => activeURL,
    basePath,
    (url) => void renderLocation(url),
    (url) => void navigate(url),
  );

  try {
    await renderLocation(activeURL);
  } catch (thrownError: unknown) {
    detachListeners();
    throw thrownError;
  }

  return createMountedSPAHandle({
    dispose: async () => {
      if (isDisposed) {
        return;
      }
      isDisposed = true;
      navigationSequence += 1;
      detachListeners();
      await unmountActive();
    },
    getActiveURL: () => activeURL,
    isDisposed: () => isDisposed,
    navigate,
  });
}
