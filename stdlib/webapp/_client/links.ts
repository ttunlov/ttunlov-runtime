/**
 * Internal browser link interception and speculative route-chunk preloading
 * helpers for `ttunlov:webapp/client`.
 *
 * @module
 * @internal
 */

import type { ViewRoute } from "ttunlov:webapp/svelte";
import { resolveComponentInput } from "ttunlov:webapp/svelte";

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
  readonly match: URLPatternResult;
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

  return resolveInterceptableAnchorURL(anchor, currentURL, basePath);
}

/** Creates a deduplicated, retry-on-error preloader for lazy `ViewRoute` layouts and views. */
export function createRoutePreloader(
  viewRoutes: readonly ViewRoute[],
  basePath: string,
  getActiveURL: () => URL,
): (target: string | URL) => Promise<void> {
  const inflightByRoute = new WeakMap<ViewRoute, Promise<void>>();

  return (target: string | URL): Promise<void> => {
    const activeURL = getActiveURL();
    let destination: URL;
    try {
      destination = target instanceof URL ? new URL(target.href) : new URL(target, activeURL);
    } catch {
      return Promise.resolve();
    }
    if (destination.origin !== activeURL.origin) {
      return Promise.resolve();
    }

    const matched = matchViewRoute(viewRoutes, destination, basePath);
    if (matched === null) {
      return Promise.resolve();
    }

    const existing = inflightByRoute.get(matched.route);
    if (existing !== undefined) {
      return existing;
    }

    const warmup = (async (): Promise<void> => {
      try {
        await Promise.all([
          resolveComponentInput(matched.route.view),
          ...matched.route.layouts.map((layout) => resolveComponentInput(layout)),
        ]);
      } catch (error: unknown) {
        inflightByRoute.delete(matched.route);
        throw error;
      }
    })();
    inflightByRoute.set(matched.route, warmup);
    return warmup;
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

  const onHoverOrFocus = (event: Event): void => {
    if (
      event.type === "pointerover" &&
      (event as { readonly pointerType?: string }).pointerType === "touch"
    ) {
      return;
    }
    const anchor = findEnclosingAnchor(event.target);
    if (anchor !== null && resolveAnchorPreloadStrategy(anchor, defaultStrategy) === "hover") {
      warmAnchor(anchor);
    }
  };

  const onPress = (event: Event): void => {
    const anchor = findEnclosingAnchor(event.target);
    if (anchor === null) {
      return;
    }
    const strategy = resolveAnchorPreloadStrategy(anchor, defaultStrategy);
    const isTouchPress =
      event.type === "touchstart" ||
      (event as { readonly pointerType?: string }).pointerType === "touch";
    if (strategy === "press" || (strategy === "hover" && isTouchPress)) {
      warmAnchor(anchor);
    }
  };

  root.addEventListener("pointerover", onHoverOrFocus);
  root.addEventListener("focusin", onHoverOrFocus);
  root.addEventListener("pointerdown", onPress);
  root.addEventListener("touchstart", onPress);

  const ObserverCtor = (
    globalThis as { readonly IntersectionObserver?: IntersectionObserverConstructorLike }
  ).IntersectionObserver;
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
      root.removeEventListener("pointerover", onHoverOrFocus);
      root.removeEventListener("focusin", onHoverOrFocus);
      root.removeEventListener("pointerdown", onPress);
      root.removeEventListener("touchstart", onPress);
      observer?.disconnect();
    },
    scanViewport,
  };
}
