/**
 * Internal browser link interception and speculative route-chunk preloading
 * helpers for `ttunlov:webapp/client`.
 *
 * @module ttunlov:webapp/_client/links
 * @internal
 */

import type { ComponentInput, ViewComponent, ViewRoute } from "ttunlov:webapp/svelte";
import { createDebouncer } from "ttunlov:async/debounce";
import { resolveComponentInput } from "ttunlov:webapp/svelte";

const HOVER_PRELOAD_DEBOUNCE_MILLISECONDS = 25;

/** Resolved client-side layout chain and leaf view cached per `ViewRoute`. */
export interface RenderedRouteEntry {
  readonly contextEntries: Readonly<ReadonlyMap<unknown, unknown>> | undefined;
  readonly layouts: readonly ViewComponent[];
  readonly props: Readonly<Record<string, unknown>>;
  readonly view: ViewComponent;
}

/** Caches resolved `RenderedRouteEntry` handles per `ViewRoute` with retry on failure. */
export function createRouteEntryCache(): {
  readonly resolve: (route: ViewRoute) => Promise<RenderedRouteEntry | null>;
} {
  const resolvedByRoute = new WeakMap<ViewRoute, RenderedRouteEntry | null>();
  const inflightByRoute = new WeakMap<ViewRoute, Promise<RenderedRouteEntry | null>>();

  const resolve = (route: ViewRoute): Promise<RenderedRouteEntry | null> => {
    if (resolvedByRoute.has(route)) {
      return Promise.resolve(resolvedByRoute.get(route) ?? null);
    }
    const existing = inflightByRoute.get(route);
    if (existing !== undefined) {
      return existing;
    }

    const pending = (async (): Promise<RenderedRouteEntry | null> => {
      try {
        const [resolvedView, resolvedLayouts] = await Promise.all([
          resolveComponentInput(route.view),
          Promise.all(route.layouts.map((layout) => resolveComponentInput(layout))),
        ]);
        const activeLayouts = resolvedLayouts.filter(
          (layout): layout is ViewComponent => layout !== null,
        );
        const entry =
          resolvedView === null
            ? null
            : {
                contextEntries: route.context,
                layouts: activeLayouts,
                props: {},
                view: resolvedView,
              };
        resolvedByRoute.set(route, entry);
        return entry;
      } catch (error: unknown) {
        inflightByRoute.delete(route);
        throw error;
      }
    })();
    inflightByRoute.set(route, pending);
    return pending;
  };

  return { resolve };
}

/** Controller hooks accepted by `renderMatchedView()`. */
export interface MountRenderController {
  readonly notFound: ComponentInput | undefined;
  readonly isCurrent: (token: number) => boolean;
  readonly mountEntry: (entry: RenderedRouteEntry | null) => Promise<void> | void;
  readonly resolveRouteEntry: (route: ViewRoute) => Promise<RenderedRouteEntry | null>;
}

/** Resolves a matched `ViewRoute` (or `notFound` / error `boundaries`) and mounts the resulting entry. */
export async function renderMatchedView(
  matched: MatchedViewRoute | null,
  destinationURL: URL,
  token: number,
  controller: MountRenderController,
): Promise<void> {
  if (matched === null) {
    if (controller.notFound === undefined) {
      await controller.mountEntry(null);
      return;
    }
    const resolvedNotFound = await resolveComponentInput(controller.notFound);
    if (!controller.isCurrent(token)) {
      return;
    }
    await controller.mountEntry(
      resolvedNotFound === null
        ? null
        : {
            contextEntries: undefined,
            layouts: [],
            props: { url: destinationURL },
            view: resolvedNotFound,
          },
    );
    return;
  }

  const { boundaries, context: routeContextEntries } = matched.route;
  try {
    const entry = await controller.resolveRouteEntry(matched.route);
    if (!controller.isCurrent(token)) {
      return;
    }
    await controller.mountEntry(entry);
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
    await controller.mountEntry({
      contextEntries: routeContextEntries,
      layouts: [],
      props: { error: thrownError },
      view: resolvedBoundary,
    });
  }
}

/**
 * Speculative route-chunk preloading strategy accepted by
 * `MountAppOptions.preload`, `HydrateAppOptions.preload`, and the
 * `data-ttunlov-preload` HTML attribute.
 *
 * @example
 * ```ts
 * import type { PreloadStrategy } from "ttunlov:webapp/client";
 *
 * const strategy: PreloadStrategy = "hover";
 * console.log(strategy);
 * ```
 */
export type PreloadStrategy = "hover" | "off" | "press" | "viewport";

/** Matched `ViewRoute` and its `URLPatternResult`. */
export interface MatchedViewRoute {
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
  };
  readonly route: ViewRoute;
}

/** Strips `basePath` from `url.pathname`, returning `null` if `url` is outside `basePath`. */
export function stripBasePath(url: URL, basePath: string): URL | null {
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

/** Matches `url` against `viewRoutes` relative to `basePath`. */
export function matchViewRoute(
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
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- tagName === "A" and hasAttribute("href") identify an anchor Element
      return current as Element;
    }
    current = element.parentElement ?? null;
  }
  return null;
}

function hasReloadDataAttribute(anchor: Element): boolean {
  if (!("dataset" in anchor) || typeof anchor.dataset !== "object" || anchor.dataset === null) {
    return false;
  }
  return Object.hasOwn(anchor.dataset, "ttunlovReload");
}

function resolveAnchorPreloadStrategy(
  anchor: Element,
  defaultStrategy: PreloadStrategy,
): PreloadStrategy {
  let current: unknown = anchor;
  while (current !== null && current !== undefined && typeof current === "object") {
    const element = current as {
      readonly dataset?: Readonly<Record<string, string | undefined>>;
      readonly parentElement?: unknown;
    };
    const rawValue = element.dataset?.["ttunlovPreload"];
    if (typeof rawValue === "string") {
      const normalized = rawValue.trim().toLowerCase();
      if (
        normalized === "hover" ||
        normalized === "off" ||
        normalized === "press" ||
        normalized === "viewport"
      ) {
        return normalized;
      }
    }
    current = element.parentElement ?? null;
  }
  return defaultStrategy;
}

function resolveInterceptableAnchorURL(
  anchor: Element,
  currentURL: URL,
  basePath: string,
): URL | null {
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

/** Returns the target `URL` if `event` is an unmodified left-click on an interceptable link. */
export function shouldInterceptAnchorClick(
  event: Readonly<MouseEvent>,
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

  return resolveInterceptableAnchorURL(anchor, currentURL, basePath);
}

/**
 * Creates a deduplicated, retry-on-error preloader for lazy `ViewRoute` layouts
 * and views. When `resolveRoute` is supplied, it owns caching and error
 * eviction and its result is forwarded to `onWarmMatch`.
 */
export function createRoutePreloader<Entry = void>(
  viewRoutes: readonly ViewRoute[],
  basePath: string,
  getActiveURL: () => URL,
  resolveRoute?: (route: ViewRoute) => Promise<Entry>,
  onWarmMatch?: (matched: MatchedViewRoute, destination: URL, entry: Entry) => void,
): (target: string | URL) => Promise<void> {
  const inflightByRoute = new WeakMap<ViewRoute, Promise<Entry>>();

  return async (target: string | URL): Promise<void> => {
    const activeURL = getActiveURL();
    let destination: URL;
    try {
      destination = target instanceof URL ? new URL(target.href) : new URL(target, activeURL);
    } catch {
      return;
    }
    if (destination.origin !== activeURL.origin) {
      return;
    }

    const matched = matchViewRoute(viewRoutes, destination, basePath);
    if (matched === null) {
      return;
    }

    let entry: Entry;
    if (resolveRoute === undefined) {
      let warmup = inflightByRoute.get(matched.route);
      if (warmup === undefined) {
        warmup = (async (): Promise<Entry> => {
          try {
            await Promise.all([
              resolveComponentInput(matched.route.view),
              ...matched.route.layouts.map((layout) => resolveComponentInput(layout)),
            ]);
            // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- warmup-only mode runs without resolveRoute so Entry is never read
            return undefined as Entry;
          } catch (error: unknown) {
            inflightByRoute.delete(matched.route);
            throw error;
          }
        })();
        inflightByRoute.set(matched.route, warmup);
      }
      entry = await warmup;
    } else {
      entry = await resolveRoute(matched.route);
    }

    onWarmMatch?.(matched, destination, entry);
  };
}

interface IntersectionObserverEntryLike {
  readonly isIntersecting: boolean;
  readonly target: Element;
}

interface IntersectionObserverLike {
  disconnect(): void;
  observe(target: Element): void;
  unobserve(target: Element): void;
}

type IntersectionObserverConstructorLike = new (
  callback: (entries: readonly IntersectionObserverEntryLike[]) => void,
) => IntersectionObserverLike;

/** Minimal browser window environment required by `mountApp()` and `hydrateApp()`. */
export interface BrowserWindowEnvironment {
  readonly document?: EventTarget;
  readonly history: {
    readonly pushState: (data: unknown, unused: string, url?: string | URL | null) => void;
    readonly replaceState: (data: unknown, unused: string, url?: string | URL | null) => void;
  };
  readonly location: {
    readonly href: string;
  };
  readonly addEventListener: (type: string, listener: (event: Readonly<Event>) => void) => void;
  readonly removeEventListener: (type: string, listener: (event: Readonly<Event>) => void) => void;
}

/** Resolves a same-origin navigation target or throws `RangeError` for cross-origin URLs. */
export function resolveNavigationDestination(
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

/** Updates browser History API state for a completed client-side navigation. */
export function updateHistoryEntry(
  browser: BrowserWindowEnvironment,
  destination: URL,
  navigationOptions: { readonly replace?: boolean; readonly state?: unknown },
): void {
  if (navigationOptions.replace === true) {
    browser.history.replaceState(navigationOptions.state ?? null, "", destination.href);
  } else {
    browser.history.pushState(navigationOptions.state ?? null, "", destination.href);
  }
}

/** Creates a History-API-backed `navigate()` handler delegating rendering to `renderLocation`. */
export function createNavigateHandler(
  browser: BrowserWindowEnvironment,
  isDisposed: () => boolean,
  getActiveOrigin: () => string,
  renderLocation: (destination: URL) => Promise<boolean>,
): (
  target: string | URL,
  navigationOptions?: { readonly replace?: boolean; readonly state?: unknown },
) => Promise<void> {
  return async (target, navigationOptions = {}) => {
    if (isDisposed()) {
      return;
    }
    const destination = resolveNavigationDestination(
      target,
      browser.location.href,
      getActiveOrigin(),
    );
    if (await renderLocation(destination)) {
      updateHistoryEntry(browser, destination, navigationOptions);
    }
  };
}

/** Attaches `popstate`, link click interception, and speculative preloading listeners. */
export function attachAppInteractions(state: {
  readonly basePath: string;
  readonly browser: BrowserWindowEnvironment;
  readonly defaultPreload: PreloadStrategy;
  readonly getActiveURL: () => URL;
  readonly onNavigateLink: (url: URL) => void;
  readonly onPopLocation: (url: URL) => void;
  readonly onPreload: (url: URL) => void;
  readonly shouldInterceptLinks: boolean;
  readonly target: Element;
}): { readonly detach: () => void; readonly scanViewport: () => void } {
  const interactionRoot = state.shouldInterceptLinks
    ? (state.browser.document ?? state.target)
    : null;
  const onPopState = (): void => {
    state.onPopLocation(new URL(state.browser.location.href));
  };
  const onDocumentClick = (event: Readonly<Event>): void => {
    if (!("button" in event)) {
      return;
    }
    const destination = shouldInterceptAnchorClick(
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- click event with button property satisfies Readonly<MouseEvent>
      event as Readonly<MouseEvent>,
      state.getActiveURL(),
      state.basePath,
    );
    if (destination === null) {
      return;
    }
    event.preventDefault();
    state.onNavigateLink(destination);
  };

  state.browser.addEventListener("popstate", onPopState);
  if (interactionRoot !== null) {
    interactionRoot.addEventListener("click", onDocumentClick);
  }
  const preloadListeners = attachPreloadListeners({
    basePath: state.basePath,
    defaultStrategy: state.defaultPreload,
    getActiveURL: state.getActiveURL,
    onPreload: state.onPreload,
    root: interactionRoot,
    target: state.target,
  });
  return {
    detach: () => {
      state.browser.removeEventListener("popstate", onPopState);
      if (interactionRoot !== null) {
        interactionRoot.removeEventListener("click", onDocumentClick);
      }
      preloadListeners.detach();
    },
    scanViewport: preloadListeners.scanViewport,
  };
}

function readPointerType(event: Readonly<Event>): string | undefined {
  if ("pointerType" in event && typeof event.pointerType === "string") {
    return event.pointerType;
  }
  return undefined;
}

/** Attaches `hover`, `press`, and `viewport` speculative preloading listeners and returns cleanup/scan hooks. */
export function attachPreloadListeners(state: {
  readonly basePath: string;
  readonly defaultStrategy: PreloadStrategy;
  readonly getActiveURL: () => URL;
  readonly onPreload: (url: URL) => void;
  readonly root: EventTarget | null;
  readonly target: Element;
}): { readonly detach: () => void; readonly scanViewport: () => void } {
  const { basePath, defaultStrategy, getActiveURL, onPreload, root, target } = state;
  if (root === null) {
    return { detach: () => {}, scanViewport: () => {} };
  }

  const warmAnchor = (anchor: Element): void => {
    const destination = resolveInterceptableAnchorURL(anchor, getActiveURL(), basePath);
    if (destination !== null) {
      onPreload(destination);
    }
  };
  const hoverDebouncer = createDebouncer((anchor: Element) => {
    warmAnchor(anchor);
  }, HOVER_PRELOAD_DEBOUNCE_MILLISECONDS);

  const onHoverOrFocus = (event: Readonly<Event>): void => {
    if (event.type === "pointerover" && readPointerType(event) === "touch") {
      return;
    }
    const anchor = findEnclosingAnchor(event.target);
    if (anchor === null || resolveAnchorPreloadStrategy(anchor, defaultStrategy) !== "hover") {
      return;
    }
    if (event.type === "pointerover") {
      hoverDebouncer.run(anchor);
    } else {
      hoverDebouncer.cancel();
      warmAnchor(anchor);
    }
  };

  const onPointerOut = (event: Readonly<Event>): void => {
    if (findEnclosingAnchor(event.target) !== null) {
      hoverDebouncer.cancel();
    }
  };

  const onPress = (event: Readonly<Event>): void => {
    const anchor = findEnclosingAnchor(event.target);
    if (anchor === null) {
      return;
    }
    const strategy = resolveAnchorPreloadStrategy(anchor, defaultStrategy);
    const isTouchPress = event.type === "touchstart" || readPointerType(event) === "touch";
    if (strategy === "press" || (strategy === "hover" && isTouchPress)) {
      hoverDebouncer.cancel();
      warmAnchor(anchor);
    }
  };

  root.addEventListener("pointerover", onHoverOrFocus);
  root.addEventListener("pointerout", onPointerOut);
  root.addEventListener("focusin", onHoverOrFocus);
  root.addEventListener("pointerdown", onPress);
  root.addEventListener("touchstart", onPress);

  const ObserverCtor =
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- optional browser global IntersectionObserver detection
    (globalThis as { readonly IntersectionObserver?: IntersectionObserverConstructorLike })
      .IntersectionObserver;
  let observer: IntersectionObserverLike | null = null;
  if (typeof ObserverCtor === "function") {
    observer = new ObserverCtor((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          observer?.unobserve(entry.target);
          warmAnchor(entry.target);
        }
      }
    });
  }

  const scanViewport = (): void => {
    if (observer === null || typeof target.querySelectorAll !== "function") {
      return;
    }
    for (const anchor of target.querySelectorAll("a[href]")) {
      if (resolveAnchorPreloadStrategy(anchor, defaultStrategy) === "viewport") {
        observer.observe(anchor);
      }
    }
  };

  return {
    detach: () => {
      hoverDebouncer[Symbol.dispose]();
      root.removeEventListener("pointerover", onHoverOrFocus);
      root.removeEventListener("pointerout", onPointerOut);
      root.removeEventListener("focusin", onHoverOrFocus);
      root.removeEventListener("pointerdown", onPress);
      root.removeEventListener("touchstart", onPress);
      observer?.disconnect();
    },
    scanViewport,
  };
}
